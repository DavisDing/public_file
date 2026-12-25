// 版本：2026.12.25.1
// 修改时间：2026-12-25 10:33 +08:00
// Loon Cron。阿里云盘签到，并领取当日可领取的签到奖励、任务奖励和 VIP 日奖励；不执行任务、不组队；不采集凭据。
(function () {
  'use strict';

  const MODE = typeof $argument === 'string' ? $argument.trim() : '';
  const REFRESH_KEY = 'loon.signin.ali.refreshToken';
  const OLD_REFRESH_KEY = 'lkAliYunPanRefreshTokenKey';
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
  const API_BASE = 'https://member.alipan.com';
  const SIGN_LIST_URL = API_BASE + '/v2/activity/sign_in_list?_rx-s=mobile';
  const SIGN_REWARD_URL = API_BASE + '/v1/activity/sign_in_reward?_rx-s=mobile';
  const REWARD_LIST_URL = SIGN_LIST_URL;
  const TASK_REWARD_URL = API_BASE + '/v2/activity/sign_in_task_reward?_rx-s=mobile';
  const VIP_INFO_URL = API_BASE + '/v2/activity/vip_day_info';
  const VIP_REWARD_URL = API_BASE + '/v2/activity/vip_day_reward';
  const REWARD_LABELS = { dailySignIn: '签到奖励', dailyTask: '任务奖励', vipDay: 'VIP日奖励' };
  const REWARD_ORDER = ['dailySignIn', 'dailyTask', 'vipDay'];

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message, title = '阿里云盘签到') {
    try {
      const body = message ? String(message) : '';
      console.log('[' + title + '] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响 */ }
    try { $notification.post(title, subtitle, message); } catch { /* 通知失败不影响结束 */ }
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

  function configuredRefreshToken() {
    return (read(REFRESH_KEY) || read(OLD_REFRESH_KEY)).trim();
  }

  function apiHeaders(accessToken) {
    return {
      Authorization: accessToken,
      'Content-Type': 'application/json; charset=utf-8',
      'User-Agent': UA,
    };
  }

  async function postApi(accessToken, url, payload) {
    const res = await httpRequest('POST', url, apiHeaders(accessToken), JSON.stringify(payload || {}));
    if (res.error) return { kind: 'network' };
    const parsed = parseJSON(res.body);
    if (parsed.ok && isAuthError(parsed.value)) return { kind: 'auth' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    if (!parsed.ok) return { kind: 'invalid' };
    if (parsed.value && parsed.value.success === true) return { kind: 'ok', result: parsed.value.result || {} };
    if (parsed.value && parsed.value.success === false) return { kind: 'failed' };
    return { kind: 'invalid' };
  }

  function logsOf(result) {
    return Array.isArray(result.signInInfos) ? result.signInInfos
      : Array.isArray(result.signInLogs) ? result.signInLogs : null;
  }

  // signInInfos 的 day 是活动第几天，date 才是当月日期（1-31）。
  // 今天必须按 date 匹配，领取请求的 signInDay 仍使用 day。
  function recordOf(logs, dateDay) {
    if (!Array.isArray(logs)) return null;
    const dated = logs.filter(item => item && item.date != null && String(item.date).trim() !== '');
    if (dated.length) {
      return dated.find(item => String(item.date).trim() === String(dateDay)) || null;
    }
    // 旧版 v1 signInLogs 没有 date 字段，退回按 day 匹配。
    return logs.find(item => item && Number(item.day) === dateDay) || null;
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
    const res = await postApi(accessToken, SIGN_LIST_URL, { isReward: false });
    if (res.kind !== 'ok') return res;
    const logs = logsOf(res.result);
    if (!logs || !logs.length) return { kind: 'unconfirmed', reason: 'missing' };
    const today = serviceDay();
    const record = recordOf(logs, today);
    if (!record) return { kind: 'unconfirmed', reason: 'today' };
    if (record.status === 'normal') {
      return {
        kind: 'signed',
        count: codeNumber(res.result.signInCount),
        day: codeNumber(record.day),
        dateDay: today,
        rewards: Array.isArray(record.rewards) ? record.rewards : null,
      };
    }
    if (record.status === 'miss') return { kind: 'unconfirmed', reason: 'notyet' };
    return { kind: 'unconfirmed', reason: 'status' };
  }

  // 读取签到活动页的奖励明细（v2 列表含每天的 rewards 状态）。
  async function fetchRewardDetail(accessToken, dateDay) {
    const res = await postApi(accessToken, REWARD_LIST_URL, { isReward: false });
    if (res.kind !== 'ok') return res;
    const record = recordOf(logsOf(res.result), dateDay);
    if (!record || !Array.isArray(record.rewards)) return { kind: 'invalid' };
    return { kind: 'ok', rewards: record.rewards };
  }

  function summarizeRewards(rewards) {
    const out = { claimable: [], claimed: [], unavailable: [], unknown: [], vip: [] };
    const seen = {};
    for (const reward of rewards) {
      if (!reward || typeof reward !== 'object') continue;
      const type = reward.type;
      if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(REWARD_LABELS, type)) continue;
      if (seen[type]) continue;
      seen[type] = true;
      const status = typeof reward.status === 'string' ? reward.status : '';
      if (type === 'vipDay') {
        // VIP 日奖励需要先查会员资格，状态与普通任务奖励不同。
        if (status === 'verification') out.claimed.push(type);
        else out.vip.push(type);
      } else if (status === 'finished') out.claimable.push(type);
      else if (status === 'verification') out.claimed.push(type);
      else if (status === 'unfinished') out.unavailable.push(type);
      else out.unknown.push(type);
    }
    return out;
  }

  async function claimReward(accessToken, day, type) {
    if (type === 'vipDay') {
      const info = await postApi(accessToken, VIP_INFO_URL, { signInDay: day });
      if (info.kind !== 'ok') return info;
      if (info.result.isVip !== true) return { kind: 'notvip' };
      return postApi(accessToken, VIP_REWARD_URL, { signInDay: day });
    }
    return postApi(accessToken, type === 'dailyTask' ? TASK_REWARD_URL : SIGN_REWARD_URL, { signInDay: day });
  }

  function claimFailureText(stopped) {
    if (stopped.kind === 'network') return '网络异常';
    if (stopped.kind === 'http') {
      if (stopped.status === 403) return 'HTTP 403，需在阿里云盘 App 领取';
      return stopped.status == null ? '请求失败' : 'HTTP ' + stopped.status;
    }
    if (stopped.kind === 'auth') return '授权失效';
    if (stopped.kind === 'failed') return '服务端未成功';
    return '响应异常';
  }

  async function settleRewards(accessToken, signed, title) {
    const countLine = signed.count !== null ? '本月累计 ' + signed.count + ' 天' : '今日已签到';
    const detail = Array.isArray(signed.rewards)
      ? { kind: 'ok', rewards: signed.rewards }
      : await fetchRewardDetail(accessToken, signed.dateDay);
    if (detail.kind === 'auth') {
      return notify('授权失效', '请重新登录后采集阿里云盘登录态。', title);
    }
    if (detail.kind !== 'ok') {
      return notify('已签到', countLine + '\n奖励明细未取得，未发起领取。', title);
    }

    const before = summarizeRewards(detail.rewards);
    const tasks = [];
    if (before.claimable.includes('dailySignIn')) tasks.push('dailySignIn');
    if (before.claimable.includes('dailyTask')) tasks.push('dailyTask');
    if (before.vip.includes('vipDay')) tasks.push('vipDay');

    if (!tasks.length) {
      const lines = [];
      for (const type of REWARD_ORDER) {
        const label = REWARD_LABELS[type];
        if (before.claimed.includes(type)) lines.push(label + '：已领取');
        else if (before.unavailable.includes(type)) lines.push(label + '：未达成');
        else if (before.unknown.includes(type)) lines.push(label + '：未知');
      }
      if (!lines.length) lines.push('今日无可领取奖励。');
      return notify('已签到', countLine + '\n' + lines.join('\n'), title);
    }
    if (signed.day === null) {
      return notify('已签到', countLine + '\n奖励明细已取得，但无法定位签到日，未发起领取。', title);
    }

    const notes = {};
    const attempted = [];
    let stopped = null;
    for (const type of tasks) {
      const res = await claimReward(accessToken, signed.day, type);
      if (res.kind === 'notvip') { notes[type] = '未达成'; continue; }
      if (res.kind !== 'ok') { stopped = { type, kind: res.kind, status: res.status }; break; }
      attempted.push(type);
    }

    let after = null;
    if (attempted.length) {
      const verified = await fetchRewardDetail(accessToken, signed.dateDay);
      if (verified.kind === 'ok') after = summarizeRewards(verified.rewards);
    }
    for (const type of attempted) {
      notes[type] = after && after.claimed.includes(type) ? '已领取' : '未确认';
    }
    if (stopped) notes[stopped.type] = '未确认（' + claimFailureText(stopped) + '）';

    const lines = [];
    for (const type of REWARD_ORDER) {
      const label = REWARD_LABELS[type];
      if (notes[type]) lines.push(label + '：' + notes[type]);
      else if (before.claimed.includes(type)) lines.push(label + '：已领取');
      else if (before.unavailable.includes(type)) lines.push(label + '：未达成');
      else if (before.unknown.includes(type)) lines.push(label + '：未知');
    }
    if (stopped) {
      const rest = tasks.slice(tasks.indexOf(stopped.type) + 1).filter(type => !notes[type]);
      if (rest.length) lines.push('已跳过：' + rest.map(type => REWARD_LABELS[type]).join('、'));
    }
    const pending = attempted.some(type => notes[type] !== '已领取');
    const subtitle = stopped || pending ? '部分未确认' : '已签到';
    return notify(subtitle, countLine + '\n' + lines.join('\n'), title);
  }

  async function main() {
    if (MODE !== 'signin') {
      return notify('未指定有效任务', '请通过 SignInAuto.plugin 内的定时任务运行。', '阿里云盘签到');
    }

    const title = '阿里云盘签到';
    const refreshToken = configuredRefreshToken();
    if (!refreshToken) {
      return notify('缺少授权', '请先采集阿里云盘登录态。', title);
    }

    const refreshed = await refreshAccessToken(refreshToken);
    if (refreshed.kind === 'network') return notify('网络异常', '刷新授权失败，未签到。', title);
    if (refreshed.kind === 'http') return notify('请求失败', 'HTTP ' + refreshed.status + '，未签到。', title);
    if (refreshed.kind === 'invalid') return notify('响应异常', '刷新授权失败，未签到。', title);
    if (refreshed.kind === 'auth') return notify('授权失效', '请重新登录后采集阿里云盘登录态。', title);

    if (!write(REFRESH_KEY, refreshed.refreshToken)) {
      return notify('保存失败', '新授权未保存，请重新登录。', title);
    }

    const signed = await signIn(refreshed.accessToken);
    if (signed.kind === 'network') return notify('网络异常', '结果未确认。', title);
    if (signed.kind === 'http') return notify('请求失败', 'HTTP ' + signed.status + '，结果未确认。', title);
    if (signed.kind === 'invalid') return notify('响应异常', '结果未确认。', title);
    if (signed.kind === 'auth') return notify('授权失效', '请重新登录后采集阿里云盘登录态。', title);
    if (signed.kind === 'failed') return notify('未成功', '服务端未返回成功。', title);
    if (signed.kind === 'signed') return settleRewards(refreshed.accessToken, signed, title);

    const reasons = {
      missing: '缺少签到明细。',
      today: '没有今日签到记录。',
      notyet: '签到后仍显示未签到。',
      status: '今日签到状态未知。',
    };
    notify('未确认', (reasons[signed.reason] || '缺少可核对的签到明细。') + '请以阿里云盘官方记录为准。', title);
  }

  main().catch(() => {
    notify('执行异常', '结果未确认，请稍后重试。', '阿里云盘签到');
  }).finally(done);
})();
