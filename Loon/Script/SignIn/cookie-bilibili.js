// 版本：2026.12.25.2
// 修改时间：2026-12-25 15:41 +08:00
// Loon Request（仅用于登录态采集，可随 SignInCookie.plugin 一起停用）。
(function () {
  'use strict';
  const COOKIE_KEY = 'loon.signin.bili.cookie';
  const CAPTURED_KEY = 'loon.signin.capturedAt.bilibili';
  const OLD_COOKIE_KEY = 'chavy_cookie_bilibili';
  const OLD_HEADER_KEY = 'lkBilibiliPrivilegeReceiveRequestHeaders';
  const COOKIE_NAMES = ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid', 'buvid3', 'buvid4', 'ac_time_value'];

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message) {
    try {
      const body = message ? String(message) : '';
      console.log('[B站登录态] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响 */ }
    try { $notification.post('B站登录态', subtitle, message); } catch { /* 通知失败不影响放行 */ }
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

  function capture() {
    const request = typeof $request !== 'undefined' && $request ? $request : null;
    const cookie = normalizeCookie(request ? getHeader(request.headers, 'Cookie') : '');
    if (!cookie.SESSDATA || !cookie.bili_jct) {
      notify('登录态获取失败', '请求中没有找到必要的 B站登录 Cookie。请确认已登录并开启 MITM 后重试。');
      return;
    }
    const currentCookie = normalizeCookie(read(COOKIE_KEY));
    const oldCookie = normalizeCookie(read(OLD_COOKIE_KEY));
    const oldHeaderCookie = normalizeCookie((() => {
      try { return getHeader(JSON.parse(read(OLD_HEADER_KEY)), 'Cookie'); } catch { return ''; }
    })());
    const previous = serializeCookie(currentCookie) || serializeCookie(oldCookie) || serializeCookie(oldHeaderCookie);
    const next = serializeCookie(cookie);
    if (serializeCookie(currentCookie) === next) return;
    if (!write(COOKIE_KEY, next)) {
      notify('登录态保存失败', '请检查 Loon 的持久化存储权限后重试。');
      return;
    }
    write(CAPTURED_KEY, Date.now());
    if (previous !== next) {
      notify('登录态已保存', '仅保存必要的登录 Cookie，可以关闭页面并停用采集插件。');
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
