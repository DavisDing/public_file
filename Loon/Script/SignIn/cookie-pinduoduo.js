// 版本：2026.12.25.1
// 修改时间：2026-12-25 10:33 +08:00
// Loon Request（仅用于登录态采集，可随 SignInAuto.plugin 一起停用）。
(function () {
  'use strict';
  const SESSION_KEY = 'loon.signin.pdd.session';
  const CAPTURED_KEY = 'loon.signin.capturedAt.pdd';
  const WEB_URL = /^https?:\/\/(?:m\.pinduoduo\.net|mobile\.yangkeduo\.com)\//i;
  const API_URL = /^https?:\/\/api\.pinduoduo\.com\/api\//i;

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message) {
    try {
      const body = message ? String(message) : '';
      console.log('[拼多多登录态] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响 */ }
    try { $notification.post('拼多多登录态', subtitle, message); } catch { /* 通知失败不影响放行 */ }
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

  function queryParams(url) {
    const out = Object.create(null);
    const text = String(url || '');
    const start = text.indexOf('?');
    if (start < 0) return out;
    let query = text.slice(start + 1);
    const hash = query.indexOf('#');
    if (hash >= 0) query = query.slice(0, hash);
    for (const pair of query.split('&')) {
      if (!pair) continue;
      const separator = pair.indexOf('=');
      let key = separator < 0 ? pair : pair.slice(0, separator);
      let value = separator < 0 ? '' : pair.slice(separator + 1);
      try { key = decodeURIComponent(key.replace(/\+/g, ' ')); } catch { /* 保留原值 */ }
      try { value = decodeURIComponent(value.replace(/\+/g, ' ')); } catch { /* 保留原值 */ }
      out[key] = value;
    }
    return out;
  }

  function parseCookie(raw) {
    const result = Object.create(null);
    if (typeof raw !== 'string') return result;
    for (const part of raw.split(';')) {
      const separator = part.indexOf('=');
      if (separator <= 0) continue;
      const name = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();
      if (!name || !value || /[\r\n;]/.test(name) || /[\r\n]/.test(value)) continue;
      result[name] = value;
    }
    return result;
  }

  function loadState() {
    try {
      const parsed = JSON.parse(read(SESSION_KEY) || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
  }

  function cookieCount(state) {
    return state.cookies && typeof state.cookies === 'object' && !Array.isArray(state.cookies)
      ? Object.keys(state.cookies).length : 0;
  }

  function ready(state) {
    return !!(typeof state.token === 'string' && state.token
      && typeof state.uid === 'string' && state.uid
      && cookieCount(state) > 0);
  }

  function capture() {
    const request = typeof $request !== 'undefined' && $request ? $request : null;
    if (!request) return;
    const url = typeof request.url === 'string' ? request.url : '';
    const isWeb = WEB_URL.test(url);
    const isApi = API_URL.test(url);
    if (!isWeb && !isApi) return;

    const headers = request.headers || {};
    const state = loadState();
    const oldToken = typeof state.token === 'string' ? state.token : '';
    const oldUid = typeof state.uid === 'string' ? state.uid : '';
    const wasReady = ready(state);
    let changed = false;
    let credentialChanged = false;

    if (isWeb) {
      const incoming = parseCookie(getHeader(headers, 'cookie'));
      if (!state.cookies || typeof state.cookies !== 'object' || Array.isArray(state.cookies)) state.cookies = {};
      for (const name of Object.keys(incoming)) {
        if (state.cookies[name] === incoming[name]) continue;
        state.cookies[name] = incoming[name];
        changed = true;
        credentialChanged = true;
      }
    }

    const token = getHeader(headers, 'accesstoken').trim();
    if (token && token.length <= 4096 && !/[\r\n;]/.test(token) && state.token !== token) {
      state.token = token;
      if (!state.cookies || typeof state.cookies !== 'object' || Array.isArray(state.cookies)) state.cookies = {};
      state.cookies.PDDAccessToken = token;
      changed = true;
      credentialChanged = true;
    }
    if (!state.token && state.cookies && typeof state.cookies.PDDAccessToken === 'string') {
      state.token = state.cookies.PDDAccessToken;
      changed = true;
      credentialChanged = true;
    }

    const query = queryParams(url);
    let uid = query.pdduid && query.pdduid !== '0' ? query.pdduid : '';
    if (!uid && state.cookies && state.cookies.pdd_user_id && state.cookies.pdd_user_id !== '0') {
      uid = state.cookies.pdd_user_id;
    }
    if (uid && /^\d{1,32}$/.test(uid) && state.uid !== uid) {
      state.uid = uid;
      changed = true;
      credentialChanged = true;
    }

    const etag = getHeader(headers, 'etag').trim()
      || (state.cookies && (state.cookies.ETag || state.cookies.etag)) || '';
    if (etag && state.etag !== etag) {
      state.etag = etag;
      changed = true;
    }

    const antiToken = getHeader(headers, 'anti-token').trim();
    if (antiToken && antiToken.length >= 20 && antiToken.length <= 8192
        && !/[\r\n]/.test(antiToken) && state.antiToken !== antiToken) {
      state.antiToken = antiToken;
      changed = true;
      credentialChanged = true;
    }

    const userAgent = getHeader(headers, 'user-agent').trim();
    if (isWeb && userAgent && /iPhone|iPad|Android/i.test(userAgent)
        && userAgent.length <= 512 && state.ua !== userAgent) {
      state.ua = userAgent;
      changed = true;
    }

    const referer = getHeader(headers, 'referer').trim();
    if (referer && /xbrand_points_landing|tandy_vase/i.test(referer)
        && referer.length <= 4096 && state.pageUrl !== referer) {
      state.pageUrl = referer;
      changed = true;
    }

    if (!changed) return;
    if (!write(SESSION_KEY, JSON.stringify(state))) {
      notify('登录态保存失败', '请检查 Loon 的持久化存储权限后重试。');
      return;
    }

    const nowReady = ready(state);
    if (credentialChanged && nowReady) write(CAPTURED_KEY, Date.now());
    const identityChanged = oldToken !== (state.token || '') || oldUid !== (state.uid || '');
    if (!wasReady && nowReady) {
      notify('登录态已保存', '拼多多登录态已保存，可以关闭采集开关。');
    } else if (wasReady && nowReady && identityChanged) {
      notify('登录态已更新', '拼多多登录态已更新，可以关闭采集开关。');
    }
  }

  try {
    capture();
  } catch {
    notify('登录态获取失败', '采集过程异常，请重试。');
  } finally {
    try { $done({}); } catch { /* Loon 放行原请求 */ }
  }
})();
