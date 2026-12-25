// 版本：2026.12.25.1
// 修改时间：2026-12-25 10:33 +08:00
// Loon Cron。百度网盘会员成长值与网盘 PC 积分签到，不含答题、补签或任务中心；不采集凭据。
(function () {
  'use strict';

  const MODE = typeof $argument === 'string' ? $argument.trim() : '';
  const COOKIE_KEY = 'loon.signin.baidu.cookie';
  const MEMBER_UA = 'Mozilla/5.0 (Linux; Android 16; Xiaomi 17 Pro Max) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';
  const PC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) baidunetdisk/8.8.8 Chrome/108.0.5359.215 Electron/22.3.27 Safari/537.36;netdisk;8.8.8.101;PC;PC-Windows;10.0.26200;WindowsBaiduYunGuanJia';
  const GROWTH_BASE = 'https://pan.baidu.com/rest/2.0/membership/level?app_id=250528&web=1&clienttype=5&clientinfo=wap';
  const MEMBER_INFO_URL = 'https://pan.baidu.com/rest/2.0/membership/user?app_id=250528&web=5&method=query';
  const POINTS_LIST = 'https://pan.baidu.com/coins/pc/signinlist?clienttype=8&win64=1&vip=2';
  const POINTS_SIGN = 'https://pan.baidu.com/coins/pc/signin';

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function notify(subtitle, message, title = '百度网盘签到') {
    try {
      const body = message ? String(message) : '';
      console.log('[' + title + '] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响 */ }
    try { $notification.post(title, subtitle, message); } catch { /* 通知失败不影响结束 */ }
  }

  function done() {
    try { $done(); } catch { /* Loon 释放任务 */ }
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

  function transient(res) {
    return !!res.error || res.status === 429 || (res.status !== null && res.status >= 500);
  }

  async function readGet(url, headers) {
    let res = await httpGet(url, headers);
    if (transient(res)) {
      await wait(700);
      res = await httpGet(url, headers);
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

  function asBool(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') {
      const s = value.trim().toLowerCase();
      if (s === 'true' || s === '1') return true;
      if (s === 'false' || s === '0') return false;
    }
    return null;
  }

  async function readGrowth(cookie) {
    const res = await readGet(GROWTH_BASE + '&method=signinlist', growthHeaders(cookie));
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value || {};
    if (isLoginError(payload)) return { kind: 'auth' };
    const code = codeNumber(payload.error_code);
    if (code !== 0) return { kind: 'error', code };
    const data = payload.data;
    if (!data) return { kind: 'invalid' };
    const signed = asBool(data.today_signed);
    if (signed === null) return { kind: 'invalid' };
    return { kind: 'ok', signed, days: data.signed_cnt };
  }

  function memberTag(payload) {
    const raw = payload && payload.user_tag;
    if (typeof raw === 'string') {
      try { return JSON.parse(raw); } catch { return null; }
    }
    return raw && typeof raw === 'object' ? raw : null;
  }

  async function growthAllowed(cookie) {
    const res = await readGet(MEMBER_INFO_URL, growthHeaders(cookie));
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value || {};
    if (isLoginError(payload)) return { kind: 'auth' };
    if (codeNumber(payload.error_code) !== 0) return { kind: 'invalid' };
    const tag = memberTag(payload);
    if (!tag) return { kind: 'invalid' };
    const vip = asBool(tag.is_vip) === true || asBool(tag.is_svip) === true
      || asBool(tag.is_vipv2) === true || asBool(tag.is_vip_v2) === true;
    return { kind: 'ok', vip };
  }

  async function growthSignin(cookie) {
    const before = await readGrowth(cookie);
    if (before.kind === 'network') return { kind: 'network', text: '成长值：网络异常' };
    if (before.kind === 'http') return { kind: 'http', text: '成长值：请求失败（HTTP ' + before.status + '）' };
    if (before.kind === 'invalid') return { kind: 'invalid', text: '成长值：响应异常' };
    if (before.kind === 'auth') return { kind: 'auth', text: '成长值：登录失效' };
    if (before.kind === 'error') {
      const suffix = before.code == null ? '' : '（' + before.code + '）';
      return { kind: 'error', text: '成长值：查询失败' + suffix };
    }
    const beforeDays = countText(before.days);
    if (before.signed) {
      return { kind: 'ok', text: '成长值：已签' + (beforeDays ? ' · 连续 ' + beforeDays + ' 天' : '') };
    }

    await wait(1500);
    const signRes = await httpGet(GROWTH_BASE + '&method=signin', growthHeaders(cookie));
    if (signRes.error) return { kind: 'network', text: '成长值：未确认' };
    if (!okResponse(signRes)) return { kind: 'http', text: '成长值：请求失败（HTTP ' + signRes.status + '）' };
    const parsed = parseJSON(signRes.body);
    if (!parsed.ok) return { kind: 'invalid', text: '成长值：响应异常' };
    const payload = parsed.value || {};
    if (isLoginError(payload)) return { kind: 'auth', text: '成长值：登录失效' };
    const code = codeNumber(payload.error_code);
    if (code === 421001) return { kind: 'ok', text: '成长值：已签' };
    if (code === 421003) {
      // 成长值只对会员开放；非会员返回 421003。先核对会员状态，避免把无资格误报为失败。
      const allowed = await growthAllowed(cookie);
      if (allowed.kind === 'auth') return { kind: 'auth', text: '成长值：登录失效' };
      if (allowed.kind === 'ok' && !allowed.vip) {
        return { kind: 'inapplicable', text: '成长值：未开通会员，不适用' };
      }
      return { kind: 'blocked', text: '成长值：未允许（421003）' };
    }
    if (code !== 0) {
      const suffix = code == null ? '' : '（' + code + '）';
      return { kind: 'error', text: '成长值：未成功' + suffix };
    }
    const points = countText(payload.result && payload.result.points);

    await wait(800);
    const after = await readGrowth(cookie);
    if (after.kind === 'ok' && after.signed) {
      const days = countText(after.days) || beforeDays;
      return {
        kind: 'ok',
        text: '成长值：已签' + (points ? '（+' + points + '）' : '')
          + (days ? ' · 连续 ' + days + ' 天' : ''),
      };
    }
    if (after.kind === 'auth') return { kind: 'auth', text: '成长值：登录失效' };
    return { kind: 'unconfirmed', text: '成长值：未确认' };
  }

  async function readPoints(cookie) {
    const res = await readGet(POINTS_LIST, pointsHeaders(cookie));
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value || {};
    if (isLoginError(payload)) return { kind: 'auth' };
    const errno = codeNumber(payload.errno);
    if (errno !== 0) return { kind: 'error', code: errno };
    const data = payload.data;
    if (!data) return { kind: 'invalid' };
    const signed = asBool(data.signed_today);
    if (signed === null) return { kind: 'invalid' };
    return { kind: 'ok', signed, balance: data.points_balance };
  }

  async function pointsSignin(cookie) {
    const before = await readPoints(cookie);
    if (before.kind === 'network') return { kind: 'network', text: '积分：网络异常' };
    if (before.kind === 'http') return { kind: 'http', text: '积分：请求失败（HTTP ' + before.status + '）' };
    if (before.kind === 'invalid') return { kind: 'invalid', text: '积分：响应异常' };
    if (before.kind === 'auth') return { kind: 'auth', text: '积分：登录失效' };
    if (before.kind === 'error') {
      const suffix = before.code == null ? '' : '（' + before.code + '）';
      return { kind: 'error', text: '积分：查询失败' + suffix };
    }
    const beforeBalance = countText(before.balance);
    if (before.signed) {
      return { kind: 'ok', text: '积分：已签' + (beforeBalance ? ' · 余额 ' + beforeBalance : '') };
    }

    await wait(800);
    const signRes = await httpGet(POINTS_SIGN, pointsHeaders(cookie));
    if (signRes.error) return { kind: 'network', text: '积分：未确认' };
    if (!okResponse(signRes)) return { kind: 'http', text: '积分：请求失败（HTTP ' + signRes.status + '）' };
    const parsed = parseJSON(signRes.body);
    if (!parsed.ok) return { kind: 'invalid', text: '积分：响应异常' };
    const payload = parsed.value || {};
    if (isLoginError(payload)) return { kind: 'auth', text: '积分：登录失效' };
    const errno = codeNumber(payload.errno);
    if (errno !== 0) {
      const suffix = errno == null ? '' : '（' + errno + '）';
      return { kind: 'error', text: '积分：未成功' + suffix };
    }

    await wait(800);
    const after = await readPoints(cookie);
    if (after.kind === 'ok' && after.signed) {
      const balance = countText(after.balance) || beforeBalance;
      return { kind: 'ok', text: '积分：已签' + (balance ? ' · 余额 ' + balance : '') };
    }
    if (after.kind === 'auth') return { kind: 'auth', text: '积分：登录失效' };
    return { kind: 'unconfirmed', text: '积分：未确认' };
  }

  async function signin() {
    const title = '百度网盘签到';
    const cookie = read(COOKIE_KEY).trim();
    if (!cookie) {
      return notify('缺少登录态', '请先采集百度网盘登录态。', title);
    }

    const growth = await growthSignin(cookie);
    if (growth.kind === 'auth') {
      return notify('登录失效', growth.text + '\n请重新登录后采集百度网盘登录态。', title);
    }
    const points = await pointsSignin(cookie);
    if (points.kind === 'auth') {
      return notify('登录失效', growth.text + '\n' + points.text + '\n请重新登录后采集百度网盘登录态。', title);
    }
    const items = [growth, points];
    const failed = items.some(item => item.kind !== 'ok' && item.kind !== 'inapplicable');
    const okCount = items.filter(item => item.kind === 'ok').length;
    const applicableCount = items.filter(item => item.kind !== 'inapplicable').length;
    const subtitle = !failed && okCount === applicableCount ? '今日已签'
      : okCount > 0 ? '部分完成' : '未完成';
    notify(subtitle, growth.text + '\n' + points.text, title);
  }

  async function main() {
    if (MODE === 'signin') return signin();
    notify('未指定有效任务', '请通过 SignInAuto.plugin 内的定时任务运行。', '百度网盘签到');
  }

  main().catch(() => {
    notify('执行异常', '结果未确认，请稍后重试。', '百度网盘签到');
  }).finally(done);
})();
