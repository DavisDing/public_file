// Loon Cron / Response。阿里云盘签到，仅调用签到列表接口，不领取额外奖励、不参与组队。
(function () {
  'use strict';

  const MODE = typeof $argument === 'string' ? $argument.trim() : '';
  const REFRESH_KEY = 'loon.signin.ali.refreshToken';
  const OLD_REFRESH_KEY = 'lkAliYunPanRefreshTokenKey';
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message, title = '阿里云盘签到') {
    try { $notification.post(title, subtitle, message); } catch { /* 通知失败不影响结束 */ }
  }

  function done() {
    try {
      // HTTP 请求/响应脚本必须返回空对象放行；无参 $done() 只用于 Cron。
      if (MODE === 'capture') $done({});
      else $done();
    } catch { /* Loon 释放任务 */ }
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

  function nonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function serviceDay() {
    // 阿里云盘签到日按中国标准时间计算，不依赖设备所在时区。
    return new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCDate();
  }

  function isAuthError(payload) {
    if (!payload || typeof payload !== 'object') return false;
    const code = String(payload.code || payload.error || '').toLowerCase();
    return /refreshtokenexpired|invalidparameter\.refreshtoken|invalidparameter\.authorization|accesstokeninvalid|accesstokenexpired/.test(code)
      || /refresh.?token.*(?:expired|invalid)|token.*已(?:过期|失效)/i.test(String(payload.message || ''));
  }

  function capture() {
    const response = typeof $response !== 'undefined' && $response ? $response : null;
    const body = response && typeof response.body === 'string' ? response.body : '';
    const parsed = parseJSON(body);
    const token = parsed.ok && parsed.value ? parsed.value.refresh_token : null;
    if (!nonEmptyString(token)) {
      notify('授权获取失败', '响应中没有 refresh_token，请重新登录阿里云盘后再试。', '阿里云盘登录态');
      return;
    }
    const previous = read(REFRESH_KEY);
    if (!write(REFRESH_KEY, token)) {
      notify('授权保存失败', '请检查 Loon 的持久化存储权限后重试。', '阿里云盘登录态');
      return;
    }
    if (previous !== token) {
      notify('授权已保存', '可以关闭阿里云盘登录页面。', '阿里云盘登录态');
    }
  }

  function configuredRefreshToken() {
    return (read(REFRESH_KEY) || read(OLD_REFRESH_KEY)).trim();
  }

  async function refreshAccessToken(refreshToken) {
    const res = await httpRequest('POST', 'https://auth.alipan.com/v2/account/token',
      { 'Content-Type': 'application/json; charset=utf-8' },
      JSON.stringify({ grant_type: 'refresh_token', app_id: 'pJZInNHN2dZWk8qg', refresh_token: refreshToken }));
    if (res.error) return { kind: 'network' };
    const parsed = parseJSON(res.body);
    if (okResponse(res) && parsed.ok && parsed.value
        && nonEmptyString(parsed.value.access_token) && nonEmptyString(parsed.value.refresh_token)) {
      return {
        kind: 'ok',
        accessToken: parsed.value.access_token,
        refreshToken: parsed.value.refresh_token,
      };
    }
    if (parsed.ok && isAuthError(parsed.value)) return { kind: 'auth' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    if (!parsed.ok) return { kind: 'invalid' };
    return { kind: 'invalid' };
  }

  async function signIn(accessToken) {
    const res = await httpRequest('POST', 'https://member.alipan.com/v1/activity/sign_in_list',
      {
        Authorization: 'Bearer ' + accessToken,
        'Content-Type': 'application/json; charset=utf-8',
        'User-Agent': UA,
      },
      '{}');
    if (res.error) return { kind: 'network' };
    const parsed = parseJSON(res.body);
    if (okResponse(res) && parsed.ok && parsed.value && parsed.value.success === true) {
      const result = parsed.value.result || {};
      const logs = Array.isArray(result.signInLogs) ? result.signInLogs
        : Array.isArray(result.signInInfos) ? result.signInInfos : null;
      if (!logs || !logs.length) return { kind: 'unconfirmed', reason: 'missing' };
      const today = serviceDay();
      const record = logs.find(item => item && Number(item.day) === today);
      if (!record) return { kind: 'unconfirmed', reason: 'today' };
      if (record.status === 'normal') {
        const count = codeNumber(result.signInCount);
        return { kind: 'signed', count };
      }
      if (record.status === 'miss') return { kind: 'unconfirmed', reason: 'notyet' };
      return { kind: 'unconfirmed', reason: 'status' };
    }
    if (parsed.ok && isAuthError(parsed.value)) return { kind: 'auth' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    if (!parsed.ok) return { kind: 'invalid' };
    if (parsed.value && parsed.value.success === false) return { kind: 'failed' };
    return { kind: 'invalid' };
  }

  async function main() {
    if (MODE === 'capture') return capture();
    if (MODE !== 'signin') {
      return notify('未指定有效任务', '请通过订阅内的定时任务或授权获取规则运行。', '阿里云盘签到');
    }

    const title = '阿里云盘签到';
    const refreshToken = configuredRefreshToken();
    if (!refreshToken) {
      return notify('缺少授权', '请在 Loon 中开启本插件的 MITM 并打开阿里云盘 App 登录，然后再运行。', title);
    }

    const refreshed = await refreshAccessToken(refreshToken);
    if (refreshed.kind === 'network') return notify('网络异常，结果未确认', '刷新授权失败，未发起签到。', title);
    if (refreshed.kind === 'http') return notify('请求失败，结果未确认', '刷新授权返回 HTTP ' + refreshed.status + '，未发起签到。', title);
    if (refreshed.kind === 'invalid') return notify('响应异常，结果未确认', '刷新授权的响应缺少必要字段，未发起签到。', title);
    if (refreshed.kind === 'auth') return notify('授权已失效', '请打开阿里云盘 App 重新登录，刷新本机授权。', title);

    if (!write(REFRESH_KEY, refreshed.refreshToken)) {
      return notify('授权保存失败', '新授权未能保存，未发起签到；旧 refresh_token 可能已失效，请立即重新打开阿里云盘登录刷新授权。', title);
    }

    const signed = await signIn(refreshed.accessToken);
    if (signed.kind === 'network') return notify('网络异常，结果未确认', '签到请求没有收到响应。', title);
    if (signed.kind === 'http') return notify('请求失败，结果未确认', '签到接口返回 HTTP ' + signed.status + '。', title);
    if (signed.kind === 'invalid') return notify('响应异常，结果未确认', '签到响应不是有效 JSON 或缺少必要字段。', title);
    if (signed.kind === 'auth') return notify('授权已失效', '请打开阿里云盘 App 重新登录，刷新本机授权。', title);
    if (signed.kind === 'failed') return notify('本次签到未成功', '服务端返回 success=false。', title);
    if (signed.kind === 'signed') {
      const count = signed.count !== null ? '，本月累计 ' + signed.count + ' 天' : '';
      return notify('今日已签到', '已核对今日签到记录' + count + '。', title);
    }
    const reasons = {
      missing: '响应缺少签到明细。',
      today: '响应中没有今日的签到记录。',
      notyet: '签到后今日记录仍显示未签到。',
      status: '今日签到记录状态未知。',
    };
    notify('今日签到状态未确认', (reasons[signed.reason] || '响应缺少可核对的签到明细。') + '请以阿里云盘官方记录为准。', title);
  }

  main().catch(() => {
    notify('执行异常，结果未确认', '请稍后重试；不要连续重复运行。', '阿里云盘签到');
  }).finally(done);
})();
