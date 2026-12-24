// 版本：2026.12.24.3
// 修改时间：2026-12-24 11:12 +08:00
// Loon Request（仅用于登录态采集，可随 SignInCookie.plugin 一起停用）。
(function () {
  'use strict';
  const HASH_KEY = 'senku_ithome_userHash';
  const CAPTURED_KEY = 'loon.signin.capturedAt.ithome';

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message) {
    try {
      const body = message ? String(message) : '';
      console.log('[IT之家登录态] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响 */ }
    try { $notification.post('IT之家登录态', subtitle, message); } catch { /* 通知失败不影响放行 */ }
  }

  function capture() {
    const request = typeof $request !== 'undefined' && $request ? $request : null;
    const url = request && typeof request.url === 'string' ? request.url : '';
    const match = url.match(/[?&]userHash=([^&#]+)/i);
    let userHash = '';
    if (match) {
      try { userHash = decodeURIComponent(match[1]); } catch { userHash = match[1]; }
      userHash = userHash.trim();
    }
    if (!userHash || /[\r\n]/.test(userHash)) {
      notify('未获取到登录信息', '请打开 IT之家 App 的签到页面后再试。');
      return;
    }
    const previous = read(HASH_KEY);
    if (previous === userHash) return;
    if (!write(HASH_KEY, userHash)) {
      notify('登录信息保存失败', '请检查 Loon 的持久化存储权限后重试。');
      return;
    }
    write(CAPTURED_KEY, Date.now());
    if (previous !== userHash) {
      notify('登录信息已保存', '可以关闭签到页面并停用采集插件。');
    }
  }

  try {
    capture();
  } catch {
    notify('未获取到登录信息', '采集过程异常，请重试。');
  } finally {
    try { $done({}); } catch { /* Loon 放行原请求 */ }
  }
})();
