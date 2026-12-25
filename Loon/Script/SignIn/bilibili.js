// 版本：2026.12.25.1
// 修改时间：2026-12-25 10:33 +08:00
// Loon Cron。B站主站每日登录与大会员特权领取，读取本机已采集的登录 Cookie；不采集凭据。
(function () {
  'use strict';

  const MODE = typeof $argument === 'string' ? $argument.trim() : '';
  const COOKIE_KEY = 'loon.signin.bili.cookie';
  const COOKIE_NAMES = ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid', 'buvid3', 'buvid4'];
  const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const PRIVILEGES = [
    { type: 1, name: 'B币券' },
    { type: 2, name: '会员购优惠券' },
  ];

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function notify(subtitle, message, title = 'B站签到') {
    try {
      const body = message ? String(message) : '';
      console.log('[' + title + '] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响 */ }
    try { $notification.post(title, subtitle, message); } catch { /* 通知失败不影响结束 */ }
  }

  function done() {
    try { $done(); } catch { /* Loon 在脚本结束后释放任务 */ }
  }

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function httpRequest(method, url, headers, body) {
    return new Promise(resolve => {
      let settled = false;
      function finish(error, response, data) {
        if (settled) return;
        settled = true;
        const status = response && (response.status ?? response.statusCode);
        resolve({
          error: error || null,
          status: typeof status === 'number' ? status : null,
          body: typeof data === 'string' ? data : data == null ? '' : String(data),
        });
      }
      const options = { url, headers };
      if (body !== undefined) options.body = body;
      try {
        if (method === 'POST') $httpClient.post(options, finish);
        else $httpClient.get(options, finish);
      } catch (error) {
        finish(error);
      }
    });
  }

  function okResponse(res) {
    return !res.error && res.status !== null && res.status >= 200 && res.status < 300;
  }

  function transient(res) {
    return !!res.error || res.status === 429 || (res.status !== null && res.status >= 500);
  }

  async function readRequest(method, url, headers, body) {
    let res = await httpRequest(method, url, headers, body);
    if (transient(res)) {
      await wait(700);
      res = await httpRequest(method, url, headers, body);
    }
    return res;
  }

  function parseJSON(body) {
    try { return { ok: true, value: JSON.parse(body) }; } catch { return { ok: false }; }
  }

  function codeNumber(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\d{1,12}$/.test(value.trim())) return Number(value.trim());
    return null;
  }

  function serviceDate() {
    // B站经验流水的时间使用中国标准时间，不依赖设备时区。
    return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  function normalizeCookie(raw) {
    const result = Object.create(null);
    if (typeof raw !== 'string') return result;
    for (const part of raw.split(';')) {
      const separator = part.indexOf('=');
      if (separator <= 0) continue;
      const name = part.slice(0, separator).trim();
      if (!COOKIE_NAMES.includes(name)) continue;
      result[name] = part.slice(separator + 1).trim();
    }
    return result;
  }

  function serializeCookie(cookie) {
    return COOKIE_NAMES.filter(name => cookie[name]).map(name => name + '=' + cookie[name]).join('; ');
  }

  function loadCookie() {
    return normalizeCookie(read(COOKIE_KEY));
  }

  function apiHeaders(cookie, referer, accept = 'application/json, text/plain, */*') {
    const headers = {
      Cookie: serializeCookie(cookie),
      'User-Agent': UA,
      Referer: referer,
      Accept: accept,
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    };
    const origin = accept.startsWith('application/json') && String(referer).match(/^https?:\/\/[^/]+/);
    if (origin) headers.Origin = origin[0];
    return headers;
  }

  function requireCookie(needCsrf, title) {
    const cookie = loadCookie();
    if (!cookie.SESSDATA || (needCsrf && !cookie.bili_jct)) {
      notify('缺少登录态', '请先采集 B站登录态。', title);
      return null;
    }
    return cookie;
  }

  async function readHomeReward(cookie) {
    const res = await readRequest('GET',
      'https://api.bilibili.com/x/member/web/exp/reward',
      apiHeaders(cookie, 'https://www.bilibili.com/'));
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value;
    const code = codeNumber(payload && payload.code);
    if (code === -101) return { kind: 'auth' };
    if (code !== 0) return { kind: 'unknown', code };
    if (payload.data && payload.data.login === true) return { kind: 'done' };
    if (payload.data && payload.data.login === false) return { kind: 'todo' };
    return { kind: 'unknown', code };
  }

  // exp/reward 的 login 布尔值可能滞后；经验流水（exp/log）才是到账依据。
  async function readLoginExpLog(cookie) {
    const res = await readRequest('GET',
      'https://api.bilibili.com/x/member/web/exp/log',
      apiHeaders(cookie, 'https://www.bilibili.com/'));
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value;
    const code = codeNumber(payload && payload.code);
    if (code === -101) return { kind: 'auth' };
    if (code !== 0) return { kind: 'unknown', code };
    const list = payload.data && Array.isArray(payload.data.list) ? payload.data.list : null;
    if (!list) return { kind: 'invalid' };
    const today = serviceDate();
    const credited = list.some(item => item && typeof item.time === 'string'
      && item.time.startsWith(today) && /登录/.test(String(item.reason || '')));
    return { kind: credited ? 'yes' : 'no' };
  }

  async function home() {
    const title = 'B站主站签到';
    const cookie = requireCookie(false, title);
    if (!cookie) return;
    const before = await readHomeReward(cookie);
    if (before.kind === 'network') return notify('网络异常', '结果未确认。', title);
    if (before.kind === 'http') {
      return notify(before.status === 412 ? '请求受限' : '请求失败',
        before.status === 412 ? 'HTTP 412（可能为风控拦截），结果未确认。请稍后在 B站 App 核对。'
          : 'HTTP ' + before.status + '，结果未确认。', title);
    }
    if (before.kind === 'invalid') return notify('响应异常', '结果未确认。', title);
    if (before.kind === 'auth') return notify('登录失效', '请重新登录后采集 B站登录态。', title);
    if (before.kind === 'done') return notify('今日已登录', '每日登录奖励已完成。', title);
    if (before.kind === 'unknown') {
      const suffix = before.code == null ? '' : '状态码 ' + before.code + '，';
      return notify('未确认', suffix + '未取得每日登录状态。', title);
    }

    const logBefore = await readLoginExpLog(cookie);
    if (logBefore.kind === 'yes') return notify('今日已登录', '经验明细显示今日登录奖励已到账。', title);
    if (logBefore.kind === 'auth') return notify('登录失效', '请重新登录后采集 B站登录态。', title);

    const page = await httpRequest('GET', 'https://www.bilibili.com/',
      apiHeaders(cookie, 'https://www.bilibili.com/', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'));
    const stat = await readRequest('GET', 'https://api.bilibili.com/x/web-interface/nav/stat',
      apiHeaders(cookie, 'https://www.bilibili.com/'));
    const account = await readRequest('GET', 'https://api.bilibili.com/x/member/web/account',
      apiHeaders(cookie, 'https://www.bilibili.com/'));
    if (!okResponse(page) && !okResponse(stat) && !okResponse(account)) {
      if (page.error || stat.error || account.error) return notify('网络异常', '访问主站失败，结果未确认。', title);
      return notify('请求失败', '访问主站失败，结果未确认。', title);
    }

    await wait(1500);
    const after = await readHomeReward(cookie);
    const logAfter = await readLoginExpLog(cookie);
    if (after.kind === 'done' || logAfter.kind === 'yes') return notify('今日已登录', '已访问主站，奖励已到账。', title);
    if (after.kind === 'auth' || logAfter.kind === 'auth') return notify('登录失效', '请重新登录后采集 B站登录态。', title);
    if (after.kind === 'network' && logAfter.kind === 'network') return notify('网络异常', '复查失败，结果未确认。', title);
    if (after.kind === 'http') return notify('请求失败', '复查返回 HTTP ' + after.status + '，结果未确认。', title);
    if (after.kind === 'invalid' || after.kind === 'unknown' || after.kind === 'todo' || logAfter.kind === 'no') {
      return notify('未确认', '已访问主站，经验明细仍无今日登录奖励。请打开 B站 App 或稍后在官方经验记录核对。', title);
    }
    return notify('未确认', '已访问主站，结果未确认。', title);
  }

  async function privilegeSnapshot(cookie) {
    const res = await readRequest('GET',
      'https://api.bilibili.com/x/vip/privilege/my',
      apiHeaders(cookie, 'https://big.bilibili.com/mobile/cardBag'));
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value;
    const code = codeNumber(payload && payload.code);
    if (code === -101) return { kind: 'auth' };
    if (code !== 0) return { kind: 'unknown', code };
    if (!payload.data || !Array.isArray(payload.data.list)) return { kind: 'invalid' };
    if (payload.data.is_vip === false) return { kind: 'notvip' };
    const states = Object.create(null);
    for (const item of payload.data.list) {
      if (!item || !PRIVILEGES.some(target => target.type === Number(item.type))) continue;
      const state = codeNumber(item.state);
      if (state !== null) states[Number(item.type)] = state;
    }
    return { kind: 'ok', states };
  }

  async function receivePrivilege(cookie, type) {
    const csrf = cookie.bili_jct;
    const res = await httpRequest('POST',
      'https://api.bilibili.com/x/vip/privilege/receive',
      {
        ...apiHeaders(cookie, 'https://big.bilibili.com/mobile/cardBag'),
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'https://big.bilibili.com',
      },
      'csrf=' + encodeURIComponent(csrf) + '&type=' + type);
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const code = codeNumber(parsed.value && parsed.value.code);
    if (code === 0) return { kind: 'success' };
    if (code === 69801) return { kind: 'already' };
    if (code === 69800) return { kind: 'busy' };
    if (code === -101) return { kind: 'auth' };
    if (code === -111) return { kind: 'csrf' };
    return { kind: 'unknown', code };
  }

  async function vip() {
    const title = 'B站大会员特权';
    const cookie = requireCookie(true, title);
    if (!cookie) return;
    const snapshot = await privilegeSnapshot(cookie);
    if (snapshot.kind === 'network') return notify('网络异常', '未取得卡券状态，未执行领取。', title);
    if (snapshot.kind === 'http') return notify('请求失败', 'HTTP ' + snapshot.status + '，未执行领取。', title);
    if (snapshot.kind === 'invalid') return notify('响应异常', '未取得卡券状态，未执行领取。', title);
    if (snapshot.kind === 'auth') return notify('登录失效', '请重新登录后采集 B站登录态。', title);
    if (snapshot.kind === 'notvip') return notify('无大会员资格', '未执行领取。', title);
    if (snapshot.kind === 'unknown') {
      const suffix = snapshot.code == null ? '' : '状态码 ' + snapshot.code + '，';
      return notify('未确认', suffix + '未取得卡券状态，未执行领取。', title);
    }

    const notes = {};
    const pending = [];
    for (const target of PRIVILEGES) {
      const state = snapshot.states[target.type];
      if (state === undefined) {
        notes[target.type] = '未返回';
      } else if (state === 0) {
        pending.push(target);
      } else if (state === 1) {
        notes[target.type] = '已领取';
      } else if (state === 2) {
        notes[target.type] = '无资格';
      } else {
        notes[target.type] = '未确认（' + state + '）';
      }
    }

    if (!pending.length) {
      const lines = PRIVILEGES.map(target => notes[target.type] ? target.name + '：' + notes[target.type] : '').filter(Boolean);
      notify('无需领取', lines.join('\n') || '今日无可领取项目。', title);
      return;
    }

    let stopped = false;
    let skipped = '';
    for (let index = 0; index < pending.length; index++) {
      const target = pending[index];
      const result = await receivePrivilege(cookie, target.type);
      const rest = pending.slice(index + 1).map(item => item.name).join('、');
      if (result.kind === 'success' || result.kind === 'already') notes[target.type] = '已领取';
      else if (result.kind === 'busy') notes[target.type] = '未确认';
      else if (result.kind === 'auth') { notes[target.type] = '登录失效'; stopped = true; }
      else if (result.kind === 'csrf') { notes[target.type] = '校验失败'; stopped = true; }
      else if (result.kind === 'network') { notes[target.type] = '网络异常'; stopped = true; }
      else if (result.kind === 'http') { notes[target.type] = '请求失败（HTTP ' + result.status + '）'; stopped = true; }
      else if (result.kind === 'invalid') { notes[target.type] = '响应异常'; stopped = true; }
      else {
        const suffix = result.code == null ? '' : '（' + result.code + '）';
        notes[target.type] = '未确认' + suffix;
      }
      if (stopped) {
        if (rest) skipped = '已跳过：' + rest;
        break;
      }
    }
    const lines = PRIVILEGES.map(target => notes[target.type] ? target.name + '：' + notes[target.type] : '').filter(Boolean);
    if (skipped) lines.push(skipped);
    notify(stopped ? '部分未确认' : '领取完成', lines.join('\n'), title);
  }

  async function main() {
    if (MODE === 'home') return home();
    if (MODE === 'vip') return vip();
    notify('未指定有效任务', '请通过 SignInAuto.plugin 内的定时任务运行。', 'B站签到');
  }

  main().catch(() => {
    notify('执行异常', '结果未确认，请稍后重试。', 'B站签到');
  }).finally(done);
})();
