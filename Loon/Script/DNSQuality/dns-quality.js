// 版本：2026.12.26.2
// 修改时间：2026-12-26 13:16 +08:00
// Loon Build 988+。只查询固定公开域名，不更改解析或路由。
(function () {
  'use strict';
  const HISTORY = 'loon.dnsquality.history.v1';
  const ACTIVE = 'loon.dnsquality.active.v1';
  const DAY = 86400000;
  const TARGETS = [
    ['当前配置', 'auto'],
    ['系统', 'udp', 'system'],
    ['阿里 UDP', 'udp', '223.5.5.5'],
    ['腾讯 UDP', 'udp', '119.29.29.29'],
    ['阿里 DoH', 'doh', 'https://dns.alidns.com/dns-query'],
    ['腾讯 DoH', 'doh', 'https://doh.pub/dns-query'],
    ['阿里 DoH3', 'doh3', 'h3://223.6.6.6/dns-query'],
    ['阿里 DoQ', 'quic', 'quic://dns.alidns.com:853']
  ];
  const DOMAINS = [
    ['www.qq.com', 'www.apple.com.cn', 'www.taobao.com'],
    ['www.baidu.com', 'www.bilibili.com', 'www.jd.com']
  ];
  const INTERNATIONAL = [
    ['github.com', 'www.wikipedia.org', 'www.microsoft.com'],
    ['www.mozilla.org', 'www.apple.com', 'www.amazon.com']
  ];
  const EXTRA = [
    ['Cloudflare DoH', 'doh', 'https://cloudflare-dns.com/dns-query'],
    ['Google DoH', 'doh', 'https://dns.google/dns-query']
  ];
  const PROTOCOLS = { udp: 'UDP', doh: 'DoH', doh3: 'DoH3', quic: 'DoQ' };
  const arg = typeof $argument === 'undefined' ? null : $argument;
  const automatic = !!arg && typeof arg === 'object' && 'auto_enabled' in arg;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  // 仅接受解析端点，不抓取订阅列表。原地址只传给本次 DNS 查询。
  function parseEndpoint(server) {
    if (server.length > 2048 || /[\s\\#"<>\x00-\x1f\x7f]/.test(server)) return;
    const parts = /^(?:(https|h3|quic):\/\/)?(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::(\d{1,5}))?(\/.*)?$/.exec(server);
    if (!parts) return;
    const [, scheme, host, port, path] = parts;
    if (port && (+port < 1 || +port > 65535)) return;
    if ((!scheme || scheme === 'quic') && path) return;
    if (host[0] === '[') {
      const halves = host.slice(1, -1).split('::');
      const words = halves.flatMap(h => h ? h.split(':') : []);
      if (halves.length > 2 || (halves.length === 2 ? words.length >= 8 : words.length !== 8) ||
          words.some(w => !/^[a-f0-9]{1,4}$/i.test(w))) return;
    } else if (/^[\d.]+$/.test(host)) {
      const octets = host.split('.');
      if (octets.length !== 4 || octets.some(n => !/^(0|[1-9]\d{0,2})$/.test(n) || +n > 255)) return;
    } else if (!scheme || host.length > 253 ||
               host.split('.').some(n => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(n))) return;
    return scheme ? { https: 'doh', h3: 'doh3', quic: 'quic' }[scheme] : 'udp';
  }

  function plan() {
    const targets = TARGETS.slice();
    if (automatic) {
      if (arg.auto_extra_public === true) targets.push(...EXTRA);
      return { targets, domains: DOMAINS };
    }
    if (arg.extra_public === true) targets.push(...EXTRA);
    for (const slot of [1, 2]) {
      const raw = arg['custom_' + slot];
      if (raw == null || raw === '') continue;
      const server = typeof raw === 'string' ? raw.trim() : '';
      const protocol = parseEndpoint(server);
      if (!protocol) return { error: '自定义 DNS ' + slot + ' 格式无效，请填写解析端点或留空' };
      if (targets.some(t => t[2] === server)) return { error: '自定义 DNS ' + slot + ' 与其他测速地址重复' };
      targets.push(['自定义 ' + slot + ' ' + PROTOCOLS[protocol], protocol, server]);
    }
    return { targets, domains: arg.sample_set === '国际' ? INTERNATIONAL : DOMAINS };
  }

  // Loon 的执行记录展示 console 输出，通知和 $done 返回值不能替代日志。
  function show(title, content, options = {}) {
    const { headline = 'DNS 质量检测', message = content } = options;
    try { console.log('[DNS 质量检测] ' + title + '\n' + content); } catch { /* 仍可发通知 */ }
    if (automatic && !arg.notify_auto) return;
    try {
      $notification.post(headline, title, message);
    } catch { /* 仍可查看执行日志 */ }
    if (!automatic) return { title, content };
  }

  function read(key, fallback) {
    const raw = $persistentStore.read(key);
    return raw ? JSON.parse(raw) : fallback;
  }

  function write(key, value) {
    if (!$persistentStore.write(JSON.stringify(value), key)) throw Error('storage');
  }

  function ssid() {
    try {
      const name = JSON.parse($config.getConfig()).ssid;
      if (typeof name === 'string' && name.length <= 64 && name.trim() &&
          !/^(unknown|none|wifi|wi-fi|cellular|mobile|wwan|lte|[2345]g|\(null\)|蜂窝数据|蜂窝网络|未知)$/i.test(name.trim())) return name;
    } catch { /* 可选字段不可用时不推断运营商 */ }
    return '';
  }

  // 仅作本机分组。非安全散列，不将此值或名称放入导出。
  function networkKey(name, seed) {
    if (!name) return 0;
    let n = seed;
    for (let i = 0; i < name.length; i++) n = Math.imul(n ^ name.charCodeAt(i), 16777619);
    return (n >>> 0) || 1;
  }

  function history() {
    const db = read(HISTORY, { seed: Math.floor(Math.random() * 4294967296), next: 1, runs: [] });
    // 避免损坏的旧记录被覆盖或把未知字符串带入导出。
    const integer = n => Number.isSafeInteger(n) && n >= 0;
    const validRow = (row, rounds) => Array.isArray(row) && row.length === rounds * 3 &&
      row.every(n => integer(n) || [-1, -2, -3].includes(n));
    const validExtra = r => Array.isArray(r.extra) && r.extra.length <= 4 &&
      r.extra.every(x => x && typeof x.name === 'string' &&
        (EXTRA.some(t => t[0] === x.name) || /^自定义 [12] (UDP|DoH|DoH3|DoQ)$/.test(x.name)) &&
        validRow(x.samples, r.rounds)) && new Set(r.extra.map(x => x.name)).size === r.extra.length;
    const validRun = r => r && integer(r.at) && integer(r.key) && integer(r.id) &&
      typeof r.auto === 'boolean' && [1, 2].includes(r.rounds) &&
      Array.isArray(r.rows) && r.rows.length === TARGETS.length && r.rows.every(row => validRow(row, r.rounds)) &&
      (r.extra === undefined || validExtra(r)) && (r.international === undefined || typeof r.international === 'boolean');
    if (!integer(db.seed) || !integer(db.next) || !Array.isArray(db.runs) || !db.runs.every(validRun)) throw Error('history');
    // 兼容 v1 历史。编号映射独立于样本，清理后仍能复用。
    if (db.networks === undefined) db.networks = [];
    if (!Array.isArray(db.networks) || !db.networks.every(n => n && integer(n.key) &&
        integer(n.id) && n.id && typeof n.name === 'string' && n.name.length <= 64)) throw Error('networks');
    for (const r of db.runs) {
      if (r.id && !db.networks.some(n => n.id === r.id)) db.networks.push({ id: r.id, key: r.key, name: '' });
    }
    db.networks = db.networks.slice(-60);
    const previousLength = db.runs.length;
    db.runs = db.runs.filter(r => r.at >= Date.now() - 30 * DAY).slice(-60);
    if (previousLength !== db.runs.length) {
      delete db.confirmAt;
      write(HISTORY, db);
    }
    return db;
  }

  function identify(db, name, create) {
    if (!name) return 0;
    const key = networkKey(name, db.seed);
    const known = db.networks.find(n => n.key === key && n.name === name) ||
      db.networks.find(n => n.key === key && !n.name);
    if (!known && !create) return 0;
    const entry = known || { key, id: db.next++ };
    if (create || !entry.name) {
      entry.name = name;
      db.networks = db.networks.filter(n => n.id !== entry.id).slice(-59).concat(entry);
      if (!create) write(HISTORY, db);
    }
    return entry.id;
  }

  function networkName(db, id) {
    const entry = id && db.networks.find(n => n.id === id);
    if (!entry) return '';
    // 让每个名称保持在同一行，避免控制字符改变日志结构。
    return entry.name.replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, ' ');
  }

  function namedLabel(db, run) {
    const name = networkName(db, run.id);
    return label(run) + (name ? '（' + name + '）' : '');
  }

  function csvName(db, run) {
    const name = networkName(db, run.id);
    if (!name) return '';
    // 复制到表格时将可能被解释为公式的名称作为文本。
    const text = /^\s*[=+@-]/.test(name) ? "'" + name : name;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function clearRuns(db) {
    const total = db.runs.length;
    if (!total) return show('暂无记录', '没有需要清理的测速记录');
    const now = Date.now();
    if (Number.isSafeInteger(db.confirmAt) && now >= db.confirmAt && now - db.confirmAt < 30000) {
      // 让等待中或正在查询的旧任务失效，防止其用清理前的快照回写。
      if (!$persistentStore.write('cleared-' + now, ACTIVE)) throw Error('storage');
      delete db.confirmAt;
      db.runs = [];
      write(HISTORY, db);
      return show('已清理 ' + total + ' 条测速记录', '已保留网络编号和 Wi-Fi 名称，DNS 配置未变');
    }
    db.confirmAt = now;
    write(HISTORY, db);
    const counts = new Map();
    for (const r of db.runs) counts.set(r.id, (counts.get(r.id) || 0) + 1);
    const notice = '请在 30 秒内再次运行「清理 DNS 测速记录」确认，超时自动取消';
    const content = [notice, ...Array.from(counts, ([id, n]) => namedLabel(db, { id }) + ' · ' + n + ' 条')].join('\n');
    return show('待清理 ' + total + ' 条测速记录', content, { message: notice });
  }

  // 每个样本只保留毫秒数，或 -1 缓存、-2 超时、-3 失败。
  function query(target, domain) {
    const [, protocol, server] = target;
    const options = { domain, protocol, timeout: 2500 };
    if (server) options.server = server;
    return new Promise(resolve => {
      const start = Date.now();
      try {
        $dns.query(options, (error, result) => {
          if (error) return resolve(error.code === 'TIMEOUT' ? -2 : -3);
          if (!result || (protocol !== 'auto' && result.protocol !== protocol) ||
              !Array.isArray(result.answers) || !result.answers.some(a =>
                a && (a.type === 'A' || a.type === 'AAAA') && typeof a.value === 'string' && a.value)) return resolve(-3);
          if (result.fromCache === true) return resolve(-1);
          const elapsed = Date.now() - start;
          resolve(result.fromCache === false && elapsed >= 0 ? elapsed : -3);
        });
      } catch { resolve(-3); }
    });
  }

  function stats(run) {
    const groups = run.rows.map((samples, i) => ({ name: TARGETS[i][0], samples })).concat(run.extra || []);
    return groups.map(({ name, samples: row }, index) => {
      const times = row.filter(t => t >= 0).sort((a, b) => a - b);
      const ok = times.length, mid = Math.floor(ok / 2);
      const median = ok ? (times[mid] + times[ok - 1 - mid]) / 2 : null;
      const cached = row.filter(t => t === -1).length;
      const failures = row.length - cached - ok;
      return { name, row, index, ok, median, cached, failures };
    }).sort((a, b) => a.failures - b.failures || b.ok - a.ok || a.median - b.median);
  }

  const sampleSet = run => run.international ? '国际' : '国内';
  const label = run => run.id ? '网络 ' + run.id : '未识别网络';
  const time = run => new Date(run.at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const sample = n => n === -1 ? '缓存' : n === -2 ? '超时' : n === -3 ? '失败' : n;
  const latency = s => s.ok ? s.median + ' ms' : s.failures ? '无成功响应' : '全部缓存';

  function fastest(list) {
    const complete = list.filter(s => !s.failures && !s.cached);
    return complete.length > 1 ? complete[0].name + ' ' + latency(complete[0]) : '';
  }

  function display(db, run, historyText, csv) {
    const list = stats(run);
    const best = fastest(list);
    const active = list.find(s => s.index === 0);
    const ok = list.reduce((sum, s) => sum + s.ok, 0);
    const cached = list.reduce((sum, s) => sum + s.cached, 0);
    const total = list.reduce((sum, s) => sum + s.ok + s.failures, 0);
    const counts = (total ? '成功 ' + ok + '/' + total : '无非缓存样本') + (cached ? ' · 缓存 ' + cached : '');
    const heading = (historyText ? '最近' : '本次') + (best ? '最快 · ' + best : '完整样本不足');
    const current = '当前配置 ' + latency(active);
    const lines = [
      time(run) + ' · ' + namedLabel(db, run) + ' · ' + (run.auto ? '自动' : '手动') + ' ' + run.rounds + ' 轮 · ' + sampleSet(run) + '样本',
      heading + ' · ' + counts,
      '',
      '中位耗时 · 成功/非缓存查询 · 各次采样（ms）'
    ];
    for (const s of list) {
      const ratio = s.ok + s.failures ? s.ok + '/' + (s.ok + s.failures) : '—';
      lines.push(s.name + '  ' + latency(s) + '  ' + ratio + '  [' + s.row.map(sample).join(' / ') + ']');
    }
    if (historyText) lines.push('', historyText);
    const appendix = csv ? '\n\n--- CSV 开始 ---\n' + csv + '\n--- CSV 结束 ---' : '';
    const details = lines.join('\n');
    return show(current + ' · ' + counts, details + appendix, {
      headline: 'DNS ' + heading,
      message: label(run) + (csv ? ' · 在插件脚本输出中复制 CSV' : ' · ' + run.rounds + ' 轮 · 详情见日志')
    });
  }

  function report(db) {
    if (!db.runs.length) return show('暂无记录', '请先运行「立即测 DNS」');
    const recent = db.runs.slice(-10).reverse();
    const current = ssid();
    const id = identify(db, current, false);
    const now = id && db.runs.find(r => r.id === id);
    const network = now ? '当前为' + namedLabel(db, now) : current ? '当前网络暂无记录' : '当前网络未识别';
    const lines = [network + ' · 共 ' + db.runs.length + ' 次 · 最近 ' + recent.length + ' 次'];
    // 只从已验证的记录构造扩展列。未测项留空，旧版八组列顺序不变。
    const columns = [...new Set(recent.flatMap(r => (r.extra || []).map(x => x.name)))];
    const csv = ['# DNSQuality v3 | ms in query order | -1 cache, -2 timeout, -3 failure | unknown networks may differ',
      ['utc_hour', 'network', 'trigger', 'rounds', ...TARGETS.map(t => t[0]), 'sample_set', ...columns, 'ssid'].join(',')];
    for (const run of recent) {
      const list = stats(run);
      lines.push(time(run) + ' · ' + namedLabel(db, run) + ' · ' + sampleSet(run) + '样本 · ' + (fastest(list) || '完整样本不足') +
        ' · 当前配置 ' + latency(list.find(s => s.index === 0)));
      csv.push([new Date(run.at).toISOString().slice(0, 13), run.id || 'unknown',
        run.auto ? 'auto' : 'manual', run.rounds, ...run.rows.map(row => row.join(' ')), sampleSet(run),
        ...columns.map(name => {
          const x = (run.extra || []).find(item => item.name === name);
          return x ? x.samples.join(' ') : '';
        }), csvName(db, run)].join(','));
    }
    // 兼容旧版 report 只读入口，新版合并入口沿用 export。
    return display(db, recent[0], lines.join('\n'), arg === 'export' ? csv.join('\n') : undefined);
  }

  async function run() {
    if (arg === 'clear') return clearRuns(history());
    if (arg === 'report' || arg === 'export') return report(history());
    if (!arg || typeof arg !== 'object' || ![1, 2].includes(arg.rounds)) return show('未测速', '请检查插件轮数参数');
    if (automatic && arg.auto_enabled !== true) return;
    if (typeof $dns === 'undefined' || !$dns || typeof $dns.query !== 'function') return show('无法测速', '需要 Loon Build 988 或更高版本');

    const { targets, domains, error } = plan();
    if (error) return show('未测速', error);

    // 网络切换时先合并连续事件。新一轮或手动测速会令旧任务停止派发查询。
    const token = Date.now() + '-' + Math.random();
    const owner = () => $persistentStore.read(ACTIVE) === token;
    if (!$persistentStore.write(token, ACTIVE)) throw Error('storage');
    if (automatic) await wait(15000);
    if (!owner()) return;
    const db = history();
    const name = ssid();
    const key = networkKey(name, db.seed);
    const last = db.runs[db.runs.length - 1];
    const age = last ? Date.now() - last.at : Infinity;
    if (automatic && last && last.key === key && age >= 0 && age < (key ? 30 * 60000 : 60000)) return;
    const id = identify(db, name, true);
    const rows = targets.map(() => []);
    const start = Date.now();
    const result = { at: start, key, id, auto: automatic, rounds: arg.rounds,
      rows: rows.slice(0, TARGETS.length), international: domains === INTERNATIONAL,
      extra: targets.slice(TARGETS.length).map(([name], i) => ({ name, samples: rows[TARGETS.length + i] })) };
    const current = () => !finished && owner() && Date.now() - start < 90000;
    // DNS 内部重试可能延长等待。整批超时时停止派发并丢弃部分样本。
    setTimeout(() => {
      if (!finished) finish(show('测速超时', '未保存不完整结果'));
    }, 90000);
    for (let round = 0; round < arg.rounds; round++) {
      for (const domain of domains[round]) {
        let index = 0;
        async function worker() {
          while (index < targets.length && current()) {
            const i = index++;
            rows[i].push(await query(targets[i], domain));
          }
        }
        await Promise.all([worker(), worker(), worker()]);
        if (finished) return;
        if (!current() || ssid() !== name) return show('测速已中止', '网络变化、任务被替换或超时，未保存不完整结果');
      }
    }
    delete db.confirmAt;
    db.runs = db.runs.slice(-59).concat(result);
    write(HISTORY, db);
    return display(db, result);
  }

  let finished = false;
  function finish(result) {
    if (finished) return;
    finished = true;
    if (result) $done(result);
    else $done();
  }
  run().catch(() => show('未能完成', '请检查 Loon 本机存储与脚本权限，未覆盖损坏的历史记录')).then(finish);
})();
