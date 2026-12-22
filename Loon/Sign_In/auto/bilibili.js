// Loon Cron / Request。真实后台签到，仅在 Loon 本机保存必要的登录 Cookie。
(function () {
  'use strict';

  const MODE = typeof $argument === 'string' ? $argument.trim() : '';
  const COOKIE_KEY = 'loon.signin.bili.cookie';
  const OLD_COOKIE_KEY = 'chavy_cookie_bilibili';
  const OLD_HEADER_KEY = 'lkBilibiliPrivilegeReceiveRequestHeaders';
  const COOKIE_NAMES = ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid', 'buvid3', 'buvid4'];
  const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const PRIVILEGES = [
    { type: 1, name: 'B币券' },
    { type: 2, name: '会员购优惠券' },
  ];

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message, title = 'B站签到') {
    try { $notification.post(title, subtitle, message); } catch { /* 通知失败不影响结束 */ }
  }

  function done() {
    try {
      // HTTP 请求/响应脚本必须返回空对象放行；无参 $done() 只用于 Cron。
      if (MODE === 'capture') $done({});
      else $done();
    } catch { /* Loon 在脚本结束后释放任务 */ }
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

  function parseJSON(body) {
    try { return { ok: true, value: JSON.parse(body) }; } catch { return { ok: false }; }
  }

  function codeNumber(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\d{1,12}$/.test(value.trim())) return Number(value.trim());
    return null;
  }

  function getHeader(headers, wanted) {
    if (!headers || typeof headers !== 'object') return '';
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase() !== wanted.toLowerCase()) continue;
      const value = headers[name];
      if (Array.isArray(value)) return value.join('; ');
      return value == null ? '' : String(value);
    }
    return '';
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

  function rawStoredCookie() {
    const current = read(COOKIE_KEY);
    if (current) return current;
    const legacy = read(OLD_COOKIE_KEY);
    if (legacy) return legacy;
    const headerJson = read(OLD_HEADER_KEY);
    if (headerJson) {
      try {
        const oldHeader = JSON.parse(headerJson);
        return getHeader(oldHeader, 'Cookie');
      } catch { /* 旧数据损坏时按未授权处理 */ }
    }
    return '';
  }

  function loadCookie() {
    return normalizeCookie(rawStoredCookie());
  }

  function apiHeaders(cookie, referer, accept = 'application/json, text/plain, */*') {
    return {
      Cookie: serializeCookie(cookie),
      'User-Agent': UA,
      Referer: referer,
      Accept: accept,
    };
  }

  function requireCookie(needCsrf, title) {
    const cookie = loadCookie();
    if (!cookie.SESSDATA || (needCsrf && !cookie.bili_jct)) {
      notify('缺少登录态', '请先在 Loon 中开启本插件的 MITM 并打开 B站 App 或网页登录，然后再运行。', title);
      return null;
    }
    return cookie;
  }

  function capture() {
    const request = typeof $request !== 'undefined' && $request ? $request : null;
    const cookie = normalizeCookie(request ? getHeader(request.headers, 'Cookie') : '');
    if (!cookie.SESSDATA || !cookie.bili_jct) {
      notify('登录态获取失败', '请求中没有找到必要的 B站登录 Cookie。请确认已登录并开启 MITM 后重试。', 'B站登录态');
      return;
    }
    const previous = serializeCookie(loadCookie());
    const next = serializeCookie(cookie);
    if (!write(COOKIE_KEY, next)) {
      notify('登录态保存失败', '请检查 Loon 的持久化存储权限后重试。', 'B站登录态');
      return;
    }
    if (previous !== next) {
      notify('登录态已保存', '仅保存必要的登录 Cookie，可以关闭页面。', 'B站登录态');
    }
  }

  async function readHomeReward(cookie) {
    const res = await httpRequest('GET',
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

  async function home() {
    const title = 'B站主站签到';
    const cookie = requireCookie(false, title);
    if (!cookie) return;
    const before = await readHomeReward(cookie);
    if (before.kind === 'network') return notify('网络异常，结果未确认', '主站登录状态未取得。', title);
    if (before.kind === 'http') return notify('请求失败，结果未确认', 'HTTP ' + before.status + '，未取得主站登录状态。', title);
    if (before.kind === 'invalid') return notify('响应异常，结果未确认', '主站登录状态响应不是有效 JSON。', title);
    if (before.kind === 'auth') return notify('登录状态失效', '请打开 B站 App 重新登录，刷新本机登录态。', title);
    if (before.kind === 'done') return notify('今日已登录', '每日登录奖励已完成。', title);
    if (before.kind === 'unknown') {
      const suffix = before.code == null ? '' : '，状态码 ' + before.code;
      return notify('状态未确认', '未取得每日登录奖励状态' + suffix + '。', title);
    }

    const page = await httpRequest('GET', 'https://www.bilibili.com/',
      apiHeaders(cookie, 'https://www.bilibili.com/', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'));
    if (page.error) return notify('网络异常，结果未确认', '已发现每日登录未完成，但访问主站失败。', title);
    if (!okResponse(page)) return notify('请求失败，结果未确认', '已发现每日登录未完成，但访问主站返回 HTTP ' + page.status + '。', title);

    await wait(1500);
    const after = await readHomeReward(cookie);
    if (after.kind === 'done') return notify('今日登录已记账', '已访问主站，每日登录奖励已确认。', title);
    if (after.kind === 'network') return notify('网络异常，结果未确认', '已访问主站，但复查每日登录奖励失败。', title);
    if (after.kind === 'http') return notify('请求失败，结果未确认', '已访问主站，但复查返回 HTTP ' + after.status + '。', title);
    if (after.kind === 'invalid' || after.kind === 'unknown' || after.kind === 'todo') {
      return notify('登录奖励未确认', '已访问主站，但每日登录奖励仍未确认。', title);
    }
    if (after.kind === 'auth') return notify('登录状态失效', '请打开 B站 App 重新登录，刷新本机登录态。', title);
    notify('登录奖励未确认', '已访问主站，但每日登录奖励仍未确认。', title);
  }

  async function live() {
    const title = 'B站直播签到';
    const cookie = requireCookie(false, title);
    if (!cookie) return;
    const res = await httpRequest('GET',
      'https://api.live.bilibili.com/xlive/web-ucenter/v1/sign/DoSign',
      apiHeaders(cookie, 'https://live.bilibili.com/'));
    if (res.error) return notify('网络异常，结果未确认', '直播签到请求没有收到响应。', title);
    if (!okResponse(res)) return notify('请求失败，结果未确认', '直播签到返回 HTTP ' + res.status + '。', title);
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return notify('响应异常，结果未确认', '直播签到响应不是有效 JSON。', title);
    const payload = parsed.value;
    const code = codeNumber(payload && payload.code);
    if (code === 0) {
      const data = payload.data || {};
      const days = Number.isSafeInteger(data.hadSignDays) && Number.isSafeInteger(data.allDays)
        ? '本月累计 ' + data.hadSignDays + '/' + data.allDays + ' 次。' : '';
      return notify('直播签到成功', days || '直播签到接口已返回成功。', title);
    }
    if (code === 1011040) return notify('今日已签到', '直播签到无需重复执行。', title);
    if (code === -101) return notify('登录状态失效', '请打开 B站 App 重新登录，刷新本机登录态。', title);
    const suffix = code == null ? '' : '，状态码 ' + code;
    notify('未确认', '直播签到结果未确认' + suffix + '。', title);
  }

  async function privilegeSnapshot(cookie) {
    const res = await httpRequest('GET',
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
    if (snapshot.kind === 'network') return notify('网络异常，结果未确认', '大会员卡券状态未取得，未执行领取。', title);
    if (snapshot.kind === 'http') return notify('请求失败，结果未确认', '大会员卡券状态返回 HTTP ' + snapshot.status + '。', title);
    if (snapshot.kind === 'invalid') return notify('响应异常，结果未确认', '大会员卡券状态响应缺少必要字段，未执行领取。', title);
    if (snapshot.kind === 'auth') return notify('登录状态失效', '请打开 B站 App 重新登录，刷新本机登录态。', title);
    if (snapshot.kind === 'notvip') return notify('无大会员资格', '当前账号未返回有效的大会员资格，未执行领取。', title);
    if (snapshot.kind === 'unknown') {
      const suffix = snapshot.code == null ? '' : '，状态码 ' + snapshot.code;
      return notify('状态未确认', '未取得卡券状态' + suffix + '，未执行领取。', title);
    }

    const lines = [];
    const pending = [];
    for (const target of PRIVILEGES) {
      const state = snapshot.states[target.type];
      if (state === undefined) {
        lines.push(target.name + '：未返回资格信息，未执行');
      } else if (state === 0) {
        pending.push(target);
      } else if (state === 1) {
        lines.push(target.name + '：已领取');
      } else if (state === 2) {
        lines.push(target.name + '：未达成领取条件或无资格');
      } else {
        lines.push(target.name + '：状态未确认（状态码 ' + state + '），未执行');
      }
    }

    if (!pending.length) {
      notify('卡券状态已核对', lines.join('\n') + '\n未发起领取请求。', title);
      return;
    }

    for (let index = 0; index < pending.length; index++) {
      const target = pending[index];
      const result = await receivePrivilege(cookie, target.type);
      const rest = pending.slice(index + 1).map(item => item.name).join('、');
      let stop = false;
      if (result.kind === 'success') lines.push(target.name + '：领取成功');
      else if (result.kind === 'already') lines.push(target.name + '：已领取过');
      else if (result.kind === 'busy') lines.push(target.name + '：服务端繁忙，结果未确认');
      else if (result.kind === 'auth') { lines.push(target.name + '：登录状态失效'); stop = true; }
      else if (result.kind === 'csrf') { lines.push(target.name + '：CSRF 校验失败'); stop = true; }
      else if (result.kind === 'network') { lines.push(target.name + '：网络异常，结果未确认'); stop = true; }
      else if (result.kind === 'http') { lines.push(target.name + '：请求失败，结果未确认（HTTP ' + result.status + '）'); stop = true; }
      else if (result.kind === 'invalid') { lines.push(target.name + '：响应异常，结果未确认'); stop = true; }
      else {
        const suffix = result.code == null ? '' : '，状态码 ' + result.code;
        lines.push(target.name + '：结果未确认' + suffix);
      }
      if (stop) {
        if (rest) lines.push('剩余可领取项已跳过：' + rest);
        break;
      }
    }
    notify('领取结果', lines.join('\n'), title);
  }

  async function main() {
    if (MODE === 'capture') return capture();
    if (MODE === 'home') return home();
    if (MODE === 'live') return live();
    if (MODE === 'vip') return vip();
    notify('未指定有效任务', '请通过订阅内的定时任务或登录态获取规则运行。', 'B站签到');
  }

  main().catch(() => {
    notify('执行异常，结果未确认', '请稍后重试；不要连续重复运行。', 'B站签到');
  }).finally(done);
})();
