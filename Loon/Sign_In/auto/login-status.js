// 版本：2026.12.24.3
// 修改时间：2026-12-24 11:12 +08:00
// Loon Generic。只读检查本机是否保存过登录态，不发起网络请求，不输出凭据。
(function () {
  'use strict';

  const VERSION = '2026.12.24.3';
  const ITEMS = [
    {
      name: 'B站',
      keys: ['loon.signin.bili.cookie'],
      capturedKey: 'loon.signin.capturedAt.bilibili',
    },
    {
      name: 'IT之家',
      keys: ['senku_ithome_userHash'],
      capturedKey: 'loon.signin.capturedAt.ithome',
    },
    {
      name: '百度网盘',
      keys: ['loon.signin.baidu.cookie'],
      capturedKey: 'loon.signin.capturedAt.baidu',
    },
    {
      name: '阿里云盘',
      keys: ['loon.signin.ali.refreshToken', 'lkAliYunPanRefreshTokenKey'],
      capturedKey: 'loon.signin.capturedAt.ali',
    },
    {
      name: '拼多多',
      keys: ['loon.signin.pdd.session'],
      capturedKey: 'loon.signin.capturedAt.pdd',
      valid(value) {
        try {
          const state = JSON.parse(value);
          return !!(state && typeof state === 'object' && !Array.isArray(state)
            && typeof state.token === 'string' && state.token
            && typeof state.uid === 'string' && state.uid
            && state.cookies && typeof state.cookies === 'object'
            && Object.keys(state.cookies).length > 0);
        } catch { return false; }
      },
    },
  ];

  function read(key) {
    try {
      const value = $persistentStore.read(key);
      return value == null ? '' : String(value);
    } catch { return ''; }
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

  function notify(subtitle, message) {
    try {
      const body = message ? String(message) : '';
      console.log('[登录态获取状态] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响显示 */ }
    try { $notification.post('登录态获取状态', subtitle, message); } catch { /* 通知失败不影响结束 */ }
  }

  function showStatus() {
    const lines = [];
    let captured = 0;
    for (const item of ITEMS) {
      const values = item.keys.map(key => read(key).trim()).filter(Boolean);
      const saved = values.length > 0 && (!item.valid || values.some(value => item.valid(value)));
      if (!saved) {
        lines.push(item.name + '：未获取过');
        continue;
      }
      captured++;
      const time = formatTime(read(item.capturedKey));
      lines.push(item.name + '：已获取（' + (time ? '采集于 ' + time : '采集时间未知') + '）');
    }
    lines.push('仅表示本机保存过登录态，未验证授权是否仍有效。');
    notify(captured + '/' + ITEMS.length + ' 已获取 · v' + VERSION, lines.join('\n'));
  }

  try {
    showStatus();
  } catch {
    notify('状态读取失败', '请稍后重试。');
  } finally {
    try { $done(); } catch { /* Loon 在脚本结束后释放任务 */ }
  }
})();
