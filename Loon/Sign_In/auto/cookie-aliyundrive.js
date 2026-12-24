// 版本：2026.12.24.3
// 修改时间：2026-12-24 11:12 +08:00
// Loon Response（仅用于登录态采集，可随 SignInCookie.plugin 一起停用）。
(function () {
  'use strict';
  const REFRESH_KEY = 'loon.signin.ali.refreshToken';
  const CAPTURED_KEY = 'loon.signin.capturedAt.ali';
  const OLD_REFRESH_KEY = 'lkAliYunPanRefreshTokenKey';

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message) {
    try {
      const body = message ? String(message) : '';
      console.log('[阿里云盘登录态] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响 */ }
    try { $notification.post('阿里云盘登录态', subtitle, message); } catch { /* 通知失败不影响放行 */ }
  }

  function capture() {
    const response = typeof $response !== 'undefined' && $response ? $response : null;
    const body = response && typeof response.body === 'string' ? response.body : '';
    let token = '';
    try {
      const parsed = JSON.parse(body);
      token = parsed && typeof parsed.refresh_token === 'string' ? parsed.refresh_token.trim() : '';
    } catch { /* 非 JSON 响应按获取失败处理 */ }
    if (!token) {
      notify('授权获取失败', '响应中没有 refresh_token，请重新登录阿里云盘后再试。');
      return;
    }
    const current = read(REFRESH_KEY);
    const previous = current || read(OLD_REFRESH_KEY);
    if (current === token) return;
    if (!write(REFRESH_KEY, token)) {
      notify('授权保存失败', '请检查 Loon 的持久化存储权限后重试。');
      return;
    }
    write(CAPTURED_KEY, Date.now());
    if (previous !== token) {
      notify('授权已保存', '可以关闭登录页面并停用采集插件。');
    }
  }

  try {
    capture();
  } catch {
    notify('授权获取失败', '采集过程异常，请重试。');
  } finally {
    try { $done({}); } catch { /* Loon 放行原响应 */ }
  }
})();
