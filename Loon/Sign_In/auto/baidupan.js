// Loon Cron / Request。百度网盘会员成长值与网盘 PC 积分签到，不含答题、补签或任务中心。
(function () {
  'use strict';

  const MODE = typeof $argument === 'string' ? $argument.trim() : '';
  const COOKIE_KEY = 'loon.signin.baidu.cookie';
  const MEMBER_UA = 'Mozilla/5.0 (Linux; Android 16; Xiaomi 17 Pro Max) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';
  const PC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) baidunetdisk/8.8.8 Chrome/108.0.5359.215 Electron/22.3.27 Safari/537.36;netdisk;8.8.8.101;PC;PC-Windows;10.0.26200;WindowsBaiduYunGuanJia';
  const GROWTH_BASE = 'https://pan.baidu.com/rest/2.0/membership/level?app_id=250528&web=1&clienttype=5&clientinfo=wap';
  const POINTS_LIST = 'https://pan.baidu.com/coins/pc/signinlist?clienttype=8&win64=1&vip=2';
  const POINTS_SIGN = 'https://pan.baidu.com/coins/pc/signin';

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message, title = '百度网盘签到') {
    try { $notification.post(title, subtitle, message); } catch { /* 通知失败不影响结束 */ }
  }

  function done() {
    try {
      // HTTP 请求/响应脚本必须返回空对象放行；无参 $done() 只用于 Cron。
      if (MODE === 'capture') $done({});
      else $done();
    } catch { /* Loon 释放任务 */ }
  }

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function httpGet(url, headers) {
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
      try { $httpClient.get({ url, headers }, finish); } catch (error) { finish(error); }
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

  function cookieBDUSS(raw) {
    if (typeof raw !== 'string') return '';
    for (const part of raw.split(';')) {
      const separator = part.indexOf('=');
      if (separator <= 0) continue;
      if (part.slice(0, separator).trim() !== 'BDUSS') continue;
      return part.slice(separator + 1).trim();
    }
    return '';
  }

  function capture() {
    const request = typeof $request !== 'undefined' && $request ? $request : null;
    const cookie = cookieBDUSS(request ? getHeader(request.headers, 'Cookie') : '');
    if (!cookie) {
      notify('登录态获取失败', '请求中没有找到 BDUSS。请确认已登录百度网盘并开启 MITM 后重试。', '百度网盘登录态');
      return;
    }
    const previous = read(COOKIE_KEY);
    if (!write(COOKIE_KEY, cookie)) {
      notify('登录态保存失败', '请检查 Loon 的持久化存储权限后重试。', '百度网盘登录态');
      return;
    }
    if (previous !== cookie) {
      notify('登录态已保存', '仅保存必要的 BDUSS，可以关闭页面。', '百度网盘登录态');
    }
  }

  function growthHeaders(cookie) {
    return {
      Cookie: 'BDUSS=' + cookie,
      'User-Agent': MEMBER_UA,
      Referer: 'https://pan.baidu.com/wap/svip/growth/task',
      Accept: 'application/json, text/plain, */*',
      'X-Requested-With': 'XMLHttpRequest',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    };
  }

  function pointsHeaders(cookie) {
    return {
      Cookie: 'BDUSS=' + cookie,
      'User-Agent': PC_UA,
      Referer: 'https://pan.baidu.com/operation/activitys/goldcoin',
      Accept: 'application/json, text/plain, */*',
      'X-Requested-With': 'XMLHttpRequest',
    };
  }

  function isLoginError(payload) {
    const message = String(payload.error_msg || payload.error || payload.show_msg || '');
    return codeNumber(payload.error_code) === -6 || codeNumber(payload.errno) === -6
      || /登录|login/i.test(message);
  }

  function countText(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'string' && /^\d{1,12}$/.test(value)) return value;
    return '';
  }

  async function readGrowth(cookie) {
    const res = await httpGet(GROWTH_BASE + '&method=signinlist', growthHeaders(cookie));
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value || {};
    if (isLoginError(payload)) return { kind: 'auth' };
    const code = codeNumber(payload.error_code);
    if (code !== 0) return { kind: 'error', code };
    const data = payload.data;
    if (!data || typeof data.today_signed !== 'boolean') return { kind: 'invalid' };
    return { kind: 'ok', signed: data.today_signed, days: data.signed_cnt };
  }

  async function growthSignin(cookie) {
    const before = await readGrowth(cookie);
    if (before.kind === 'network') return { kind: 'network', text: '会员成长值：网络异常，结果未确认。' };
    if (before.kind === 'http') return { kind: 'http', text: '会员成长值：请求失败，结果未确认（HTTP ' + before.status + '）。' };
    if (before.kind === 'invalid') return { kind: 'invalid', text: '会员成长值：响应异常，结果未确认。' };
    if (before.kind === 'auth') return { kind: 'auth', text: '会员成长值：登录态失效。' };
    if (before.kind === 'error') {
      const suffix = before.code == null ? '' : '（状态码 ' + before.code + '）';
      return { kind: 'error', text: '会员成长值：签到状态查询未成功' + suffix + '。' };
    }
    const beforeDays = countText(before.days);
    if (before.signed) {
      return { kind: 'ok', text: '会员成长值：今日已签到' + (beforeDays ? '，连续 ' + beforeDays + ' 天' : '') + '。' };
    }

    await wait(1500);
    const signRes = await httpGet(GROWTH_BASE + '&method=signin', growthHeaders(cookie));
    if (signRes.error) return { kind: 'network', text: '会员成长值：签到请求没有收到响应，结果未确认。' };
    if (!okResponse(signRes)) return { kind: 'http', text: '会员成长值：签到失败，结果未确认（HTTP ' + signRes.status + '）。' };
    const parsed = parseJSON(signRes.body);
    if (!parsed.ok) return { kind: 'invalid', text: '会员成长值：签到响应不是有效 JSON，结果未确认。' };
    const payload = parsed.value || {};
    if (isLoginError(payload)) return { kind: 'auth', text: '会员成长值：登录态失效。' };
    const code = codeNumber(payload.error_code);
    if (code === 421001) return { kind: 'ok', text: '会员成长值：服务端提示今日已签到。' };
    if (code !== 0) {
      const suffix = code == null ? '' : '（状态码 ' + code + '）';
      return { kind: 'error', text: '会员成长值：签到未成功' + suffix + '。' };
    }
    const points = countText(payload.result && payload.result.points);

    await wait(800);
    const after = await readGrowth(cookie);
    if (after.kind === 'ok' && after.signed) {
      const days = countText(after.days) || beforeDays;
      return {
        kind: 'ok',
        text: '会员成长值：签到成功' + (points ? '，获得 ' + points + ' 成长值' : '')
          + (days ? '，连续 ' + days + ' 天' : '') + '。',
      };
    }
    if (after.kind === 'auth') return { kind: 'auth', text: '会员成长值：登录态失效。' };
    return { kind: 'unconfirmed', text: '会员成长值：签到接口已返回成功，但复查状态未确认。' };
  }

  async function readPoints(cookie) {
    const res = await httpGet(POINTS_LIST, pointsHeaders(cookie));
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value || {};
    if (isLoginError(payload)) return { kind: 'auth' };
    const errno = codeNumber(payload.errno);
    if (errno !== 0) return { kind: 'error', code: errno };
    const data = payload.data;
    if (!data || typeof data.signed_today !== 'boolean') return { kind: 'invalid' };
    return { kind: 'ok', signed: data.signed_today, balance: data.points_balance };
  }

  async function pointsSignin(cookie) {
    const before = await readPoints(cookie);
    if (before.kind === 'network') return { kind: 'network', text: '网盘积分：网络异常，结果未确认。' };
    if (before.kind === 'http') return { kind: 'http', text: '网盘积分：请求失败，结果未确认（HTTP ' + before.status + '）。' };
    if (before.kind === 'invalid') return { kind: 'invalid', text: '网盘积分：响应异常，结果未确认。' };
    if (before.kind === 'auth') return { kind: 'auth', text: '网盘积分：登录态失效。' };
    if (before.kind === 'error') {
      const suffix = before.code == null ? '' : '（状态码 ' + before.code + '）';
      return { kind: 'error', text: '网盘积分：签到状态查询未成功' + suffix + '。' };
    }
    const beforeBalance = countText(before.balance);
    if (before.signed) {
      return { kind: 'ok', text: '网盘积分：今日已签到' + (beforeBalance ? '，余额 ' + beforeBalance : '') + '。' };
    }

    await wait(800);
    const signRes = await httpGet(POINTS_SIGN, pointsHeaders(cookie));
    if (signRes.error) return { kind: 'network', text: '网盘积分：签到请求没有收到响应，结果未确认。' };
    if (!okResponse(signRes)) return { kind: 'http', text: '网盘积分：签到失败，结果未确认（HTTP ' + signRes.status + '）。' };
    const parsed = parseJSON(signRes.body);
    if (!parsed.ok) return { kind: 'invalid', text: '网盘积分：签到响应不是有效 JSON，结果未确认。' };
    const payload = parsed.value || {};
    if (isLoginError(payload)) return { kind: 'auth', text: '网盘积分：登录态失效。' };
    const errno = codeNumber(payload.errno);
    if (errno !== 0) {
      const suffix = errno == null ? '' : '（状态码 ' + errno + '）';
      return { kind: 'error', text: '网盘积分：签到未成功' + suffix + '。' };
    }

    await wait(800);
    const after = await readPoints(cookie);
    if (after.kind === 'ok' && after.signed) {
      const balance = countText(after.balance) || beforeBalance;
      return { kind: 'ok', text: '网盘积分：签到成功' + (balance ? '，当前余额 ' + balance : '') + '。' };
    }
    if (after.kind === 'auth') return { kind: 'auth', text: '网盘积分：登录态失效。' };
    return { kind: 'unconfirmed', text: '网盘积分：签到接口已返回成功，但复查状态未确认。' };
  }

  async function signin() {
    const title = '百度网盘签到';
    const cookie = read(COOKIE_KEY).trim();
    if (!cookie) {
      return notify('缺少登录态', '请在 Loon 中开启本插件的 MITM 并打开已登录的百度网盘 App 或网页，然后再运行。', title);
    }

    const growth = await growthSignin(cookie);
    if (growth.kind === 'auth') {
      return notify('登录态失效', growth.text + '请重新登录后刷新本机登录态。', title);
    }
    const points = await pointsSignin(cookie);
    if (points.kind === 'auth') {
      return notify('登录态失效', growth.text + '\n' + points.text + '\n请重新登录后刷新本机登录态。', title);
    }
    notify('明细如下', growth.text + '\n' + points.text, title);
  }

  async function main() {
    if (MODE === 'capture') return capture();
    if (MODE === 'signin') return signin();
    notify('未指定有效任务', '请通过订阅内的定时任务或登录态获取规则运行。', '百度网盘签到');
  }

  main().catch(() => {
    notify('执行异常，结果未确认', '请稍后重试；不要连续重复运行。', '百度网盘签到');
  }).finally(done);
})();
