// 版本：2026.12.24.6
// 修改时间：2026-12-24 15:24 +08:00
// Loon Request（仅用于登录态采集，可随 SignInCookie.plugin 一起停用）。
(function () {
  'use strict';
  const COOKIE_KEY = 'loon.signin.baidu.cookie';
  const CAPTURED_KEY = 'loon.signin.capturedAt.baidu';

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message) {
    try {
      const body = message ? String(message) : '';
      console.log('[百度网盘登录态] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响 */ }
    try { $notification.post('百度网盘登录态', subtitle, message); } catch { /* 通知失败不影响放行 */ }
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
      notify('登录态获取失败', '请求中没有找到 BDUSS。请确认已登录百度网盘并开启 MITM 后重试。');
      return;
    }
    const previous = read(COOKIE_KEY);
    if (previous === cookie) return;
    if (!write(COOKIE_KEY, cookie)) {
      notify('登录态保存失败', '请检查 Loon 的持久化存储权限后重试。');
      return;
    }
    write(CAPTURED_KEY, Date.now());
    if (previous !== cookie) {
      notify('登录态已保存', '仅保存必要的 BDUSS，可以关闭页面并停用采集插件。');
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
