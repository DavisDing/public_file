'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const read = file => readFileSync(join(__dirname, '..', file), 'utf8');
const plugin = read('Plugin/DNSQuality.plugin');
const script = read('Script/DNSQuality/dns-quality.js');
const historyKey = 'loon.dnsquality.history.v1';
const auto = { auto_enabled: true, rounds: 1, notify_auto: false };
const network = 'PRIVATE_WIFI';
const answer = { type: 'AAAA', value: '2001:db8::1' };
const flush = () => new Promise(resolve => setImmediate(resolve));

function start(arg, opts = {}) {
  const store = opts.store || {};
  const calls = [], notices = [], done = [], timers = [], logs = [];
  let pending = 0, peak = 0;
  class Clock extends Date {
    static now() { return opts.time || 1800000000000; }
  }
  const env = {
    Date: Clock, $argument: arg,
    console: { log(value) { logs.push(value); } },
    $config: { getConfig: () => JSON.stringify({ ssid: opts.ssid === undefined ? network : opts.ssid }) },
    $persistentStore: {
      read: k => store[k],
      write(v, k) {
        if (opts.fail === k) return false;
        store[k] = v;
        return true;
      }
    },
    $notification: { post(...args) { notices.push(args); if (opts.noNotify) throw Error('disabled'); } },
    $dns: opts.noDNS ? undefined : {
      query(q, callback) {
        calls.push(q);
        pending++;
        peak = Math.max(peak, pending);
        const reply = (err, extra) => {
          pending--;
          callback(err, { protocol: q.protocol, fromCache: false, answers: [answer], ...extra });
        };
        if (opts.respond) opts.respond(q, reply);
        else queueMicrotask(() => reply(null));
      }
    },
    setTimeout(fn, ms) { timers.push({ fn, ms }); },
    $done(result) { done.push(result); }
  };
  runInNewContext(script, env, { timeout: 500 });
  return { store, calls, notices, done, timers, logs, peak: () => peak, runs: () => JSON.parse(store[historyKey]).runs };
}

async function run(arg, options) {
  const result = start(arg, options);
  for (const timer of result.timers) if (timer.ms === 15000) timer.fn();
  await flush();
  assert.equal(result.done.length, 1);
  return result;
}

test('插件保留网络变化与立即测 DNS，导出和清理作为手动 cron 入口，不进入节点长按，无 HTTP 上传', () => {
  assert.equal((plugin.match(/^network-changed /gm) || []).length, 1);
  assert.equal((plugin.match(/^generic /gm) || []).length, 1);
  assert.match(plugin, /^generic then script\(.*"立即测 DNS", timeout=120$/m);
  assert.doesNotMatch(plugin, /^generic .*"(?:export|clear)"/m);
  assert.equal((plugin.match(/^cron /gm) || []).length, 2);
  assert.match(plugin, /^cron "0 0 0 29 2 \*" then script\(.*"export"\) with tag="查看并导出 DNS 报告", timeout=10$/m);
  assert.match(plugin, /^cron "0 0 0 29 2 \*" then script\(.*"clear"\) with tag="清理 DNS 测速记录", timeout=10$/m);
  assert.doesNotMatch(plugin, /^cron .*enable=|maintenance_enabled|显示 DNS 维护入口/m);
  assert.doesNotMatch(plugin, /"report"/);
  assert.match(plugin, /^#!desc = v2026\.12\.28\.1 /m);
  assert.match(plugin, /rounds = select,1,2,type=number/);
  assert.match(plugin, /enable=\$\{auto_enabled\}/);
  assert.doesNotMatch(plugin, /^\[(Host|General|Mitm|Rule)\]/im);
  assert.doesNotMatch(script, /\$httpClient|\$config\.set|\.remove\(/);
  assert.match(script, /arg === 'export'/);
  assert.match(script, /arg === 'clear'/);
  const urls = [...plugin.matchAll(/script\("([^"]+)"/g)].map(m => m[1]);
  assert.equal(urls.length, 4);
  for (const url of urls) {
    const path = new URL(url);
    assert.equal(path.pathname, '/DavisDing/public_file/main/Loon/Script/DNSQuality/dns-quality.js');
    assert.ok(script.startsWith('// 版本：' + path.searchParams.get('v')));
  }
});

test('连续事件只运行最后一次，默认静默，手动测速和切换不同网络不被冷却阻挡', async () => {
  const store = {};
  const a = start(auto, { store }), b = start(auto, { store });
  assert.equal(b.calls.length, 0);
  a.timers[0].fn();
  b.timers[0].fn();
  await flush();
  assert.equal(a.calls.length, 0);
  assert.equal(a.done.length, 1);
  assert.equal(b.calls.length, 24);
  assert.equal(b.done.length, 1);
  assert.equal(b.peak(), 3);
  assert.equal(b.notices.length, 0);
  assert.match(b.logs.join(''), /阿里 DoQ/);
  assert.match(b.logs[0], /网络 1（PRIVATE_WIFI）/);
  assert.equal((await run(auto, { store })).calls.length, 0);
  assert.equal((await run({ rounds: 1 }, { store })).calls.length, 24);
  const other = await run({ ...auto, notify_auto: true }, { store, ssid: 'SECOND_PRIVATE' });
  assert.equal(other.notices.length, 1);
  assert.equal(other.calls.length, 24);
  const back = await run(auto, { store });
  assert.deepEqual(back.runs().map(r => r.id), [1, 1, 2, 1]);
  assert.equal((await run(auto, { store, time: 1800001800000 })).calls.length, 24);
});

test('两轮使用六个不同域名，包含当前配置、系统、普通和加密解析，完成后不再查询', async () => {
  const r = await run({ ...auto, rounds: 2 });
  assert.equal(r.calls.length, 48);
  assert.equal(new Set(r.calls.map(q => q.domain)).size, 6);
  assert.deepEqual(new Set(r.calls.map(q => q.protocol)), new Set(['auto','udp','doh','doh3','quic']));
  assert.ok(r.calls.some(q => q.server === 'system'));
  assert.ok(r.runs()[0].rows.every(row => row.length === 6));
  r.timers.find(t => t.ms === 90000).fn();
  assert.equal(r.done.length, 1);
  assert.equal(r.calls.length, 48);
});

test('不把缓存、超时、空响应、CNAME、协议不符或错误当作成功，保留失败记录', async () => {
  const r = await run({ rounds: 1 }, { respond(q, reply) {
    if (q.protocol === 'auto') return reply(null, { fromCache: true });
    if (q.server === 'system') return reply({ code: 'TIMEOUT', message: network });
    if (q.protocol === 'doh') return reply(null, { protocol: 'udp' });
    if (q.protocol === 'doh3') return reply(null, { answers: [] });
    if (q.protocol === 'quic') return reply(null, { answers: [{ type: 'CNAME', value: network }] });
    if (q.server === '223.5.5.5') throw Error(network);
    reply(null);
  }});
  assert.deepEqual(r.runs()[0].rows.map(row => row[0]), [-1,-2,-3,0,-3,-3,-3,-3]);
  assert.match(r.done[0].content, /完整样本不足/);
  assert.match(r.logs[0], /当前配置  全部缓存/);
  assert.match(r.logs[0], /系统  无成功响应  0\/3  \[超时 \/ 超时 \/ 超时\]/);
  assert.doesNotMatch(JSON.stringify([r.notices, r.logs, r.runs()]), /2001:db8|CNAME/);
});

test('汇总显示中位数，慢但完整的样本优于不完整样本', async () => {
  const opts = { time: 1800000000000 };
  const delays = [400, 20, 30];
  opts.respond = (q, reply) => {
    if (q.protocol === 'auto') opts.time += delays.shift();
    else if (q.server === 'system') opts.time += 90;
    else if (q.domain === 'www.qq.com') return reply({ code: 'TIMEOUT' });
    reply(null);
  };
  const r = await run({ rounds: 1 }, opts);
  assert.match(r.notices[0][0], /最快 · 当前配置 30 ms/);
  assert.match(r.notices[0][1], /当前配置 30 ms · 成功 18\/24/);
  assert.equal(r.notices[0].length, 3);
  assert.ok(r.notices[0].every(s => !s.includes('\n')));
  assert.match(r.logs[0], /当前配置  30 ms  3\/3  \[400 \/ 20 \/ 30\]/);
  assert.match(r.done[0].content, /当前配置  30 ms/);
});

test('日志与 CSV 按记录显示网络名称，通知仅用编号，查看最近十次不联网', async () => {
  const store = {};
  assert.match((await run('report', { store })).done[0].title, /暂无记录/);
  for (let i = 0; i < 11; i++) await run({ rounds: 1 }, { store, ssid: i ? network : '' });
  const report = await run('report', { store });
  assert.equal(report.calls.length, 0);
  assert.equal(report.notices[0].length, 3);
  assert.match(report.done[0].content, /当前为网络 1/);
  assert.doesNotMatch(report.logs[0], /CSV 开始/);
  const r = await run('export', { store, noNotify: true });
  assert.equal(r.calls.length, 0);
  assert.ok(r.done[0].content.includes('网络 1（' + network + '）'));
  assert.equal(r.logs[0].split('--- CSV 开始 ---')[1], r.done[0].content.split('--- CSV 开始 ---')[1]);
  const [details, csv] = r.logs[0].split('--- CSV 开始 ---\n');
  assert.match(details, /共 11 次 · 最近 10 次/);
  assert.equal((details.match(/  3\/3  \[/g) || []).length, 8);
  assert.match(csv, /\n--- CSV 结束 ---$/);
  assert.equal(csv.split('\n--- CSV 结束 ---')[0].split('\n').length, 12);
  assert.match(details, /网络 1（PRIVATE_WIFI）/);
  assert.match(csv, /,ssid\n/);
  assert.equal((csv.match(/,"PRIVATE_WIFI"\n/g) || []).length, 10);
  assert.doesNotMatch(JSON.stringify(r.notices), /PRIVATE_WIFI/);
  assert.doesNotMatch(JSON.stringify([r.logs, csv]), /2001:db8|seed|www\.|https:|223\.5/);
  assert.equal(r.runs()[0].id, 0);
  await run('report', { store, time: 1800000000000 + 31 * 86400000 });
  assert.equal(r.runs().length, 0);
});

test('CSV 中 SSID 的逗号、引号、换行和公式前缀不会改变列结构，未知名称留空', async () => {
  const store = {};
  for (const ssid of ['', 'Test, "A"\nPlus+', '=1+1']) await run({ rounds: 1 }, { store, ssid });
  const result = await run('export', { store });
  const rows = result.logs[0].split('--- CSV 开始 ---\n')[1].split('\n');
  assert.match(rows[2], /,"'=1\+1"$/);
  assert.match(rows[3], /,"Test, ""A"" Plus\+"$/);
  assert.match(rows[4], /,unknown,manual,1,.*,$/);
  assert.equal(rows[5], '--- CSV 结束 ---');
});

test('历史最多 60 次，未识别网络不推定为蜂窝', async () => {
  const r = await run(auto, { ssid: null });
  const db = JSON.parse(r.store[historyKey]);
  db.runs = Array(60).fill(db.runs[0]);
  r.store[historyKey] = JSON.stringify(db);
  const again = await run(auto, { store: r.store, ssid: null, time: 1800000060000 });
  assert.equal(again.runs().length, 60);
  assert.match((await run('export', { store: r.store })).done[0].content, /,unknown,auto,/);
});

test('网络中途改变或超时不保存混合结果，迟到的回调不重复结束', async () => {
  const opts = { respond(q, reply) { opts.ssid = 'changed'; reply(null); } };
  const split = await run({ rounds: 1 }, opts);
  assert.equal(split.calls.length, 8);
  assert.equal(split.store[historyKey], undefined);
  const pending = [];
  const r = start({ rounds: 1 }, { respond(q, reply) { pending.push(reply); } });
  r.timers.find(t => t.ms === 90000).fn();
  for (const reply of pending) reply(null);
  await flush();
  assert.equal(r.store[historyKey], undefined);
  assert.equal(r.done.length, 1);
  assert.equal(r.calls.length, 3);
});

test('无效参数、禁用、缺失 API 和存储损坏不发请求，写入失败明确提示', async () => {
  for (const arg of [undefined, 'oops', { rounds: 3 }, { ...auto, auto_enabled: false }]) {
    assert.equal((await run(arg)).calls.length, 0);
  }
  assert.equal((await run({ rounds: 1 }, { noDNS: true })).calls.length, 0);
  const store = { [historyKey]: 'malformed' };
  assert.equal((await run({ rounds: 1 }, { store })).calls.length, 0);
  assert.equal(store[historyKey], 'malformed');
  const r = await run({ rounds: 1 }, { fail: historyKey, noNotify: true });
  assert.match(r.done[0].title, /未能完成/);
});


test('旧记录只在网络匹配时补名，切换后仍显示之前的名称，控制字符不能伪造新行', async () => {
  const store = {};
  const ssid = 'Example 11+';
  await run({ rounds: 1 }, { store, ssid });
  const db = JSON.parse(store[historyKey]);
  delete db.networks;
  store[historyKey] = JSON.stringify(db);
  const other = await run('export', { store, ssid: 'Another' });
  assert.doesNotMatch(other.done[0].content, /Another|Example/);
  const match = await run('export', { store, ssid });
  assert.ok(match.done[0].content.includes('网络 1（Example 11+）'));
  await run({ rounds: 1 }, { store, ssid: 'Guest\nWiFi' });
  const report = await run('export', { store, ssid: null });
  assert.ok(report.done[0].content.includes('网络 2（Guest WiFi）'));
  assert.ok(report.done[0].content.includes('网络 1（Example 11+）'));
  assert.match(report.logs[0], /网络 2（Guest WiFi）/);
  const data = report.logs[0].split('--- CSV 开始 ---\n')[1].split('\n');
  assert.match(data[2], /,2,manual,1,.*,"Guest WiFi"$/);
  assert.match(data[3], /,1,manual,1,.*,"Example 11\+"$/);
  assert.doesNotMatch(JSON.stringify(report.notices), /Example|Guest/);
});

test('清理先预览，超时重新确认，清理只删历史，旧网络沿用编号', async () => {
  const store = { unrelated: 'keep' };
  const time = 1800000000000;
  assert.match((await run('clear', { store })).done[0].title, /暂无/);
  await run({ rounds: 1 }, { store });
  await run({ rounds: 2 }, { store, ssid: '' });
  const preview = await run('clear', { store, time });
  assert.equal(preview.calls.length, 0);
  assert.match(preview.done[0].title, /待清理 2 条/);
  assert.match(preview.done[0].content, /网络 1（PRIVATE_WIFI） · 1 条/);
  assert.match(preview.done[0].content, /未识别网络 · 1 条/);
  assert.match(preview.logs[0], /网络 1（PRIVATE_WIFI）/);
  assert.doesNotMatch(JSON.stringify(preview.notices), /PRIVATE_WIFI/);
  assert.equal(preview.runs().length, 2);
  const late = await run('clear', { store, time: time + 30000 });
  assert.match(late.done[0].title, /待清理/);
  const clear = await run('clear', { store, time: time + 30001 });
  assert.match(clear.done[0].title, /已清理 2 条/);
  assert.equal(clear.calls.length, 0);
  assert.deepEqual(clear.runs(), []);
  assert.equal(store.unrelated, 'keep');
  assert.match((await run('export', { store })).done[0].title, /暂无/);
  await run({ rounds: 1 }, { store, ssid: 'Another' });
  const next = await run({ rounds: 1 }, { store });
  assert.deepEqual(next.runs().map(r => r.id), [2,1]);
});

test('新增历史取消清理确认，写入失败不报成功，清理使待执行测速失效', async () => {
  const store = {};
  await run({ rounds: 1 }, { store });
  await run('clear', { store });
  await run({ rounds: 1 }, { store });
  const again = await run('clear', { store });
  assert.match(again.done[0].title, /待清理 2 条/);
  const fail = await run('clear', { store, fail: historyKey });
  assert.match(fail.done[0].title, /未能完成/);
  assert.equal(fail.runs().length, 2);
  const pending = start(auto, { store, ssid: 'Another' });
  const cleared = await run('clear', { store });
  pending.timers[0].fn();
  await flush();
  assert.equal(pending.calls.length, 0);
  assert.deepEqual(cleared.runs(), []);
});

test('手动扩展只使用所选样本，故障单列且不输出自定义地址或错误原文', async () => {
  const endpoint = 'https://test.invalid/dns-query/PRIVATE_ID?key=PRIVATE_KEY';
  const r = await run({ rounds: 2, sample_set: '国际', extra_public: true,
    custom_1: endpoint, custom_2: 'quic://dns.example:853' }, {
    respond(q, reply) {
      if (q.server === endpoint) return reply({ code: 'TIMEOUT', message: endpoint });
      queueMicrotask(() => reply(null));
    }
  });
  assert.equal(r.calls.length, 72);
  assert.equal(r.peak(), 3);
  assert.equal(r.calls.filter(q => q.server === endpoint && q.protocol === 'doh').length, 6);
  assert.equal(r.calls.filter(q => q.server === 'quic://dns.example:853' && q.protocol === 'quic').length, 6);
  assert.deepEqual([...new Set(r.calls.map(q => q.domain))],
    ['github.com','www.wikipedia.org','www.microsoft.com','www.mozilla.org','www.apple.com','www.amazon.com']);
  assert.match(r.logs[0], /国际样本/);
  assert.match(r.logs[0], /自定义 1 DoH  无成功响应  0\/6/);
  assert.match(r.logs[0], /成功 66\/72/);
  const rep = await run('export', { store: r.store });
  assert.match(rep.logs[0], /sample_set,Cloudflare DoH,Google DoH,自定义 1 DoH,自定义 2 DoQ,ssid/);
  assert.doesNotMatch(JSON.stringify([r.store,r.logs,r.done,r.notices,rep.logs]), /PRIVATE_ID|PRIVATE_KEY|test\.invalid|dns\.example/);
});

test('自动路径保持基础开销，旧记录可与不同手动栏位同时导出且列对齐', async () => {
  const store = {};
  const a = await run({ ...auto, sample_set:'国际', extra_public:true, custom_1:'1.1.1.1' }, {store});
  assert.equal(a.calls.length, 24);
  assert.ok(a.calls.every(q => q.server !== '1.1.1.1' && !q.domain.includes('github')));
  const old = JSON.parse(store[historyKey]);
  delete old.runs[0].extra;
  delete old.runs[0].international;
  store[historyKey] = JSON.stringify(old);
  const b = await run({ rounds:1, custom_1:'[2001:db8::1]:53' }, {store});
  assert.equal(b.calls.filter(q => q.server === '[2001:db8::1]:53' && q.protocol === 'udp').length, 3);
  const c = await run({ rounds:1, sample_set:'国际', custom_1:'', custom_2:'h3://example.test/dns-query' }, {store});
  assert.equal(c.calls.filter(q => q.protocol === 'doh3').length, 6);
  const report = await run('export', {store});
  const csv = report.logs[0].split('--- CSV 开始 ---\n')[1].split('\n').slice(1,5).map(line => line.split(','));
  assert.deepEqual(csv.map(row => row.slice(12,15)), [
    ['sample_set','自定义 2 DoH3','自定义 1 UDP'], ['国际','0 0 0',''], ['国内','','0 0 0'], ['国内','','']
  ]);
  assert.equal(report.calls.length, 0);
  assert.equal(report.runs().length, 3);
});

test('自动加测国际 DNS 开关默认关闭，开启后每轮只增加 Cloudflare 和 Google DoH', async () => {
  assert.match(plugin, /^auto_extra_public = switch,false,type=boolean,/m);
  assert.match(plugin, /^network-changed .*\$\{auto_extra_public\}/m);
  assert.doesNotMatch(plugin, /^generic .*\$\{auto_extra_public\}/m);
  const baseline = await run(auto);
  assert.equal(baseline.calls.length, 24);
  assert.equal(baseline.runs()[0].extra.length, 0);

  const enabled = await run({ ...auto, auto_extra_public: true });
  assert.equal(enabled.calls.length, 30);
  assert.equal(enabled.peak(), 3);
  assert.deepEqual(enabled.runs()[0].extra.map(x => x.name), ['Cloudflare DoH', 'Google DoH']);
  assert.ok(enabled.calls.filter(q => q.server === 'https://cloudflare-dns.com/dns-query').length === 3);
  assert.ok(enabled.calls.filter(q => q.server === 'https://dns.google/dns-query').length === 3);
  assert.ok(enabled.calls.every(q => !q.domain.includes('github') && !q.domain.includes('wikipedia')));
  const twoRounds = await run({ ...auto, rounds: 2, auto_extra_public: true });
  assert.equal(twoRounds.calls.length, 60);
  assert.ok(twoRounds.runs()[0].extra.every(x => x.samples.length === 6));
});

test('国际 DNS 超时单独记录，自动与手动开关独立，导出未测项留空', async () => {
  const store = {};
  const r = await run({ ...auto, auto_extra_public: true, custom_1: 'invalid', sample_set: '国际' }, {
    store, respond(q, reply) {
      reply(q.server === 'https://dns.google/dns-query' ? { code: 'TIMEOUT' } : null);
    }
  });
  assert.match(r.logs[0], /成功 27\/30/);
  assert.equal((await run({ ...auto, auto_extra_public: true }, { store })).calls.length, 0);
  assert.equal((await run({ rounds: 1, auto_extra_public: true }, { store })).calls.length, 24);
  const report = await run('export', { store });
  assert.match(report.logs[0], /,auto,1,.*国内,0 0 0,-2 -2 -2,/);
  assert.match(report.logs[0], /,manual,1,.*国内,,,/);
});

test('无效协议、错误端口、重复目标和损坏的扩展数据均安全停止', async () => {
  for (const val of ['http://example.test/dns-query', '999.0.0.1', '1.2.3.4:65536',
    'https://user@example.test/dns-query', 'quic://foo.test/path', '223.5.5.5',
    'https://dns.google/dns-query', 'https://dns.example/PRIVATE\narg','[::1::2]']) {
    const result = await run({rounds:1, extra_public:true, custom_1:val});
    assert.equal(result.calls.length, 0);
    assert.match(result.done[0].title, /未测速/);
    assert.doesNotMatch(result.logs[0], /PRIVATE/);
  }
  const { store } = await run({ rounds:1, custom_1:'1.1.1.1' });
  const db = JSON.parse(store[historyKey]);
  db.runs[0].extra[0].name = 'PRIVATE';
  store[historyKey] = JSON.stringify(db);
  const rep = await run('export', {store});
  assert.match(rep.done[0].title, /未能完成/);
  assert.doesNotMatch(rep.logs[0], /PRIVATE/);
});
