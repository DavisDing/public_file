// 版本：2026.12.25.2
// 修改时间：2026-12-25 15:41 +08:00
// Loon Generic。显示五个平台登录态保存状态和采集时间，并联网检查有效性；阿里云盘自动刷新由开关控制。
(function () {
  'use strict';

  const VERSION = '2026.12.25.2';
  const ARGUMENT = typeof $argument === 'object' && $argument ? $argument : {};
  const AUTO_REFRESH = ARGUMENT.check_auto_refresh === true;
  const BILI_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const ITHOME_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ithome/rmsdklevel2/day/7.32';
  const BAIDU_UA = 'Mozilla/5.0 (Linux; Android 16; Xiaomi 17 Pro Max) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';
  const PDD_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Model/iPhone15,3 phh_ios_version/8.35.0 phh_ios_build/202612071710 pversion/0';
  const PDD_PAGE = 'https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing&_pdd_fs=1&_pdd_tc=ffffff&_pdd_sbs=1&access_from=home&anchor_module=point_sign_module';
  const PDD_API = 'https://m.pinduoduo.net/proxy/api/api';
  const BAIDU_GROWTH = 'https://pan.baidu.com/rest/2.0/membership/level?app_id=250528&web=1&clienttype=5&clientinfo=wap';
  const PDD_AUTH_CODES = [40001, 40003, 43058];
  const PDD_RISK_CODES = [54001, 54002, 54003, 43042, 10018];

  function read(key) {
    try {
      const value = $persistentStore.read(key);
      return value == null ? '' : String(value);
    } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message) {
    try {
      const body = message ? String(message) : '';
      console.log('[登录态获取状态] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响 */ }
    try { $notification.post('登录态获取状态', subtitle, message); } catch { /* 通知失败不影响结束 */ }
  }

  function done() {
    try { $done(); } catch { /* Loon 释放任务 */ }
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
      } catch (error) { finish(error); }
    });
  }

  function okResponse(res) {
    return !res.error && res.status !== null && res.status >= 200 && res.status < 300;
  }

  function parseJSON(body) {
    try { return { ok: true, value: JSON.parse(body) }; } catch { return { ok: false }; }
  }

  function numberValue(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\d{1,12}$/.test(value.trim())) return Number(value.trim());
    return null;
  }

  function countLike(value) {
    return (typeof value === 'number' && Number.isFinite(value) && value >= 0)
      || (typeof value === 'string' && /^\d{1,12}$/.test(value));
  }

  function temporary(reason) {
    return '暂时无法判断（' + reason + '）';
  }

  function formatTime(raw) {
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = number => String(number).padStart(2, '0');
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
      + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  async function checkBilibili() {
    const cookie = read('loon.signin.bili.cookie').trim();
    if (!cookie) return '未保存';
    if (!/(?:^|;\s*)SESSDATA=/.test(cookie)) return '数据不完整';
    const res = await httpRequest('GET', 'https://api.bilibili.com/x/member/web/exp/reward', {
      Cookie: cookie,
      'User-Agent': BILI_UA,
      Referer: 'https://www.bilibili.com/',
      Origin: 'https://www.bilibili.com',
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    });
    if (res.error) return temporary('网络异常');
    if (res.status === 412) return temporary('HTTP 412');
    if (!okResponse(res)) return temporary('HTTP ' + res.status);
    const parsed = parseJSON(res.body);
    if (!parsed.ok || !parsed.value) return temporary('响应异常');
    const code = numberValue(parsed.value.code);
    if (code === -101) return '已失效';
    if (code === 0 && parsed.value.data && typeof parsed.value.data.login === 'boolean') return '有效';
    return temporary(code === null ? '响应异常' : '状态码 ' + code);
  }

  async function checkIthome() {
    const hash = read('senku_ithome_userHash').trim();
    if (!hash) return '未保存';
    const url = 'https://napi.ithome.com/api/usersign/getsigninfo?userHash=' + encodeURIComponent(hash);
    const res = await httpRequest('GET', url, { 'User-Agent': ITHOME_UA });
    if (res.error) return temporary('网络异常');
    if (!okResponse(res)) return temporary('HTTP ' + res.status);
    const parsed = parseJSON(res.body);
    if (!parsed.ok || !parsed.value) return temporary('响应异常');
    const info = parsed.value;
    if (countLike(info.cdays) && countLike(info.mdays) && countLike(info.totalcoin)) return '有效';
    const message = String(info.msg || '');
    if (/请(?:先)?登录|未登录|登录(?:状态)?(?:失效|已过期)|账号.*过期/.test(message)) return '已失效';
    return temporary('响应异常');
  }

  function baiduIsLoginError(payload) {
    const message = String(payload.error_msg || payload.error || payload.show_msg || '');
    return numberValue(payload.error_code) === -6 || numberValue(payload.errno) === -6
      || /登录|login/i.test(message);
  }

  async function checkBaidu() {
    const cookie = read('loon.signin.baidu.cookie').trim();
    if (!cookie) return '未保存';
    const res = await httpRequest('GET', BAIDU_GROWTH + '&method=signinlist', {
      Cookie: 'BDUSS=' + cookie,
      'User-Agent': BAIDU_UA,
      Referer: 'https://pan.baidu.com/wap/svip/growth/task',
      Accept: 'application/json, text/plain, */*',
      'X-Requested-With': 'XMLHttpRequest',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    });
    if (res.error) return temporary('网络异常');
    if (!okResponse(res)) return temporary('HTTP ' + res.status);
    const parsed = parseJSON(res.body);
    if (!parsed.ok || !parsed.value) return temporary('响应异常');
    if (baiduIsLoginError(parsed.value)) return '已失效';
    const code = numberValue(parsed.value.error_code);
    if (code === 0) return '有效';
    return temporary(code === null ? '响应异常' : '状态码 ' + code);
  }

  function aliyunAuthError(payload) {
    if (!payload || typeof payload !== 'object') return false;
    const code = String(payload.code || payload.error || '').toLowerCase();
    return /refreshtokenexpired|invalidparameter\.refreshtoken|invalidparameter\.authorization|accesstokeninvalid|accesstokenexpired/.test(code)
      || /refresh.?token.*(?:expired|invalid)|token.*已(?:过期|失效)/i.test(String(payload.message || ''));
  }

  async function checkAliyun() {
    const refreshToken = (read('loon.signin.ali.refreshToken') || read('lkAliYunPanRefreshTokenKey')).trim();
    if (!refreshToken) return '未保存';
    if (!AUTO_REFRESH) return '未检查（自动刷新关闭）';
    const res = await httpRequest('POST', 'https://auth.alipan.com/v2/account/token',
      { 'Content-Type': 'application/json; charset=utf-8' },
      JSON.stringify({ grant_type: 'refresh_token', app_id: 'pJZInNHN2dZWk8qg', refresh_token: refreshToken }));
    if (res.error) return temporary('网络异常');
    const parsed = parseJSON(res.body);
    if (parsed.ok && parsed.value && aliyunAuthError(parsed.value)) return '已失效';
    if (!okResponse(res)) return temporary('HTTP ' + res.status);
    if (!parsed.ok || !parsed.value) return temporary('响应异常');
    const accessToken = parsed.value.access_token;
    const nextRefresh = parsed.value.refresh_token;
    if (typeof accessToken !== 'string' || !accessToken || typeof nextRefresh !== 'string' || !nextRefresh) {
      return temporary('响应异常');
    }
    if (!write('loon.signin.ali.refreshToken', nextRefresh)) return '有效，但新授权保存失败';
    return '有效（已刷新）';
  }

  function pddLoad() {
    try {
      const value = JSON.parse(read('loon.signin.pdd.session') || '{}');
      return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch { return null; }
  }

  function pddReady(value) {
    try {
      const state = JSON.parse(value);
      return !!(state && typeof state === 'object' && !Array.isArray(state)
        && typeof state.token === 'string' && state.token
        && typeof state.uid === 'string' && state.uid
        && state.cookies && typeof state.cookies === 'object'
        && Object.keys(state.cookies).length > 0);
    } catch { return false; }
  }

  function pddCookies(state) {
    const cookies = Object.assign({}, state.cookies || {});
    if (state.token) cookies.PDDAccessToken = state.token;
    if (state.uid) cookies.pdd_user_id = state.uid;
    return Object.keys(cookies)
      .filter(name => cookies[name] !== undefined && cookies[name] !== null && String(cookies[name]) !== '')
      .map(name => name + '=' + String(cookies[name]))
      .join('; ');
  }

  async function checkPinduoduo() {
    const state = pddLoad();
    if (!state || !state.token || !state.uid) return '未保存';
    const headers = {
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh-Hans;q=0.9',
      'Content-Type': 'application/json;charset=UTF-8',
      Origin: 'https://m.pinduoduo.net',
      Referer: state.pageUrl || PDD_PAGE,
      'User-Agent': state.ua || PDD_UA,
      Cookie: pddCookies(state),
      'p-mode': '1',
    };
    if (state.antiToken) headers['anti-token'] = state.antiToken;
    if (state.etag) headers.ETag = state.etag;
    const res = await httpRequest('POST',
      PDD_API + '/brand-burberry/bybt_point/index?pdduid=' + encodeURIComponent(state.uid),
      headers, JSON.stringify({ access_from: 'home', isPostRisk: true }));
    if (res.error) return temporary('网络异常');
    if (!okResponse(res)) return temporary('HTTP ' + res.status);
    const parsed = parseJSON(res.body);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return temporary('响应异常');
    const payload = parsed.value;
    const code = numberValue(payload.error_code !== undefined ? payload.error_code : payload.errorCode);
    if (PDD_AUTH_CODES.includes(code)) return '已失效';
    if (PDD_RISK_CODES.includes(code)) return temporary('风控');
    if (payload.success === true || payload.result || payload.data) return '有效';
    return temporary(code === null ? '响应异常' : '状态码 ' + code);
  }

  const ITEMS = [
    {
      name: 'B站',
      keys: ['loon.signin.bili.cookie'],
      capturedKey: 'loon.signin.capturedAt.bilibili',
      check: checkBilibili,
    },
    {
      name: 'IT之家',
      keys: ['senku_ithome_userHash'],
      capturedKey: 'loon.signin.capturedAt.ithome',
      check: checkIthome,
    },
    {
      name: '百度网盘',
      keys: ['loon.signin.baidu.cookie'],
      capturedKey: 'loon.signin.capturedAt.baidu',
      check: checkBaidu,
    },
    {
      name: '阿里云盘',
      keys: ['loon.signin.ali.refreshToken', 'lkAliYunPanRefreshTokenKey'],
      capturedKey: 'loon.signin.capturedAt.ali',
      check: checkAliyun,
    },
    {
      name: '拼多多',
      keys: ['loon.signin.pdd.session'],
      capturedKey: 'loon.signin.capturedAt.pdd',
      valid: pddReady,
      check: checkPinduoduo,
    },
  ];

  function stored(item) {
    const values = item.keys.map(key => read(key).trim()).filter(Boolean);
    return values.length > 0 && (!item.valid || values.some(value => item.valid(value)));
  }

  async function main() {
    const lines = [];
    let valid = 0;
    let invalid = 0;
    for (const item of ITEMS) {
      const saved = stored(item);
      let status;
      if (!saved) {
        status = '未保存';
      } else {
        try { status = await item.check(); } catch { status = temporary('检查异常'); }
      }
      if (status.startsWith('有效')) valid++;
      if (status === '已失效') invalid++;
      let line = item.name + '：' + status;
      if (saved) {
        const time = formatTime(read(item.capturedKey));
        line += ' · ' + (time ? '采集于 ' + time : '采集时间未知');
      }
      lines.push(line);
    }
    notify(valid + ' 有效 · ' + invalid + ' 失效 · v' + VERSION, lines.join('\n'));
  }

  main().catch(() => {
    notify('检查失败', '结果未确认，请稍后重试。');
  }).finally(done);
})();
