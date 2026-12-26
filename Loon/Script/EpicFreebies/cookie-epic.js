// 版本：2026.12.26.1
// 修改时间：2026-12-26 12:50 +08:00
// Loon Response（仅用于登录态采集）。从 Epic 登录跳转响应换取 OAuth 令牌并原样放行。
(function () {
  'use strict';

  const SESSION_KEY = 'loon.epic.session';
  const OAUTH_TOKEN_URL = 'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token';
  // Epic Launcher 的公开 OAuth 客户端标识，不是用户凭据；用户令牌只保存在 Loon 本机存储。
  const EPIC_BASIC = 'Basic MzRhMDJjZjhmNDQxNGUyOWIxNTkyMTg3NmRhMzZmOWE6ZGFhZmJjY2M3Mzc3NDUwMzlkZmZlNTNkOTRmYzc2Y2Y=';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message) {
    try {
      const body = message ? String(message) : '';
      console.log('[Epic 登录态] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响放行 */ }
    try { $notification.post('Epic 登录态', subtitle, message); } catch { /* 通知失败不影响放行 */ }
  }

  function parseJSON(text) {
    try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: false }; }
  }

  function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function nonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function validId(value) {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,96}$/.test(value);
  }

  function numberValue(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\d{1,15}$/.test(value.trim())) return Number(value.trim());
    return null;
  }

  function httpPost(url, headers, body) {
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
      try {
        $httpClient.post({ url, headers, body }, finish);
      } catch (error) { finish(error); }
    });
  }

  function authorizationCodeOf(response) {
    if (!response || typeof response.body !== 'string') return '';
    const parsed = parseJSON(response.body);
    if (!parsed.ok || !isObject(parsed.value)) return '';
    const code = parsed.value.authorizationCode;
    return typeof code === 'string' && /^[A-Fa-f0-9]{32}$/.test(code) ? code : '';
  }

  async function capture() {
    const response = typeof $response !== 'undefined' && $response ? $response : null;
    const code = authorizationCodeOf(response);
    if (!code) {
      notify('未获取到授权码', '请确认已在本机浏览器登录 Epic，并保持 MITM 与采集开关开启后重试。');
      return;
    }
    const res = await httpPost(OAUTH_TOKEN_URL, {
      Authorization: EPIC_BASIC,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': UA,
    }, 'grant_type=authorization_code&code=' + encodeURIComponent(code));
    if (res.error) {
      notify('换取授权失败', '网络异常，请稍后重试。');
      return;
    }
    if (res.status === null || res.status < 200 || res.status >= 300) {
      notify('换取授权失败', 'Epic 返回 HTTP ' + (res.status === null ? '未知' : res.status) + '，请重新登录后重试。');
      return;
    }
    const parsed = parseJSON(res.body);
    const payload = parsed.ok && isObject(parsed.value) ? parsed.value : null;
    if (!payload || !nonEmptyString(payload.access_token) || !nonEmptyString(payload.refresh_token)
        || !validId(payload.account_id)) {
      notify('换取授权失败', '授权响应不完整，请重新登录后重试。');
      return;
    }
    const now = Date.now();
    let expiresAt = 0;
    if (nonEmptyString(payload.expires_at)) {
      const parsedExpiry = Date.parse(payload.expires_at);
      if (Number.isFinite(parsedExpiry) && parsedExpiry > 0) expiresAt = parsedExpiry;
    }
    if (!expiresAt) {
      const seconds = numberValue(payload.expires_in);
      if (seconds !== null && seconds > 0 && seconds <= 30 * 24 * 3600) expiresAt = now + seconds * 1000;
    }
    const session = {
      accessToken: payload.access_token.trim(),
      refreshToken: payload.refresh_token.trim(),
      accountId: payload.account_id,
      expiresAt,
      capturedAt: now,
    };
    if (!write(SESSION_KEY, JSON.stringify(session))) {
      notify('登录态保存失败', '请检查 Loon 的持久化存储权限后重试。');
      return;
    }
    notify('登录态已保存', '可以关闭「采集 Epic 登录态」开关，每日自动领取会按需刷新授权。');
  }

  capture().catch(() => {
    notify('登录态获取失败', '采集过程异常，请重试。');
  }).finally(() => {
    try { $done({}); } catch { /* Loon 放行原响应 */ }
  });
})();
