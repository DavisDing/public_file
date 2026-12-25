// 版本：2026.12.25.2
// 修改时间：2026-12-25 15:41 +08:00
// Loon Cron。拼多多每日打卡，只执行签到和复查；不自动抽奖、不点亮消费券、不执行其它任务。
(function () {
  'use strict';

  const MODE = typeof $argument === 'string' ? $argument.trim() : '';
  const SESSION_KEY = 'loon.signin.pdd.session';
  const API_BASE = 'https://m.pinduoduo.net/proxy/api/api';
  const DEFAULT_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Model/iPhone15,3 phh_ios_version/8.35.0 phh_ios_build/202612071710 pversion/0';
  const DEFAULT_PAGE = 'https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing&_pdd_fs=1&_pdd_tc=ffffff&_pdd_sbs=1&access_from=home&anchor_module=point_sign_module';
  const AUTH_CODES = [40001, 40003, 43058];
  const RISK_CODES = [54001, 54002, 54003, 43042, 10018];

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function notify(subtitle, message, title = '拼多多打卡') {
    try {
      const body = message ? String(message) : '';
      console.log('[' + title + '] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响 */ }
    try { $notification.post(title, subtitle, message); } catch { /* 通知失败不影响结束 */ }
  }

  function done() {
    try { $done(); } catch { /* Loon 释放任务 */ }
  }

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function loadState() {
    try {
      const parsed = JSON.parse(read(SESSION_KEY) || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch { return null; }
  }

  function httpPost(options) {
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
      try { $httpClient.post(options, finish); } catch (error) { finish(error); }
    });
  }

  function okResponse(res) {
    return !res.error && res.status !== null && res.status >= 200 && res.status < 300;
  }

  function transient(res) {
    return !!res.error || res.status === 429 || (res.status !== null && res.status >= 500);
  }

  function parseJSON(body) {
    try { return { ok: true, value: JSON.parse(body) }; } catch { return { ok: false }; }
  }

  function codeNumber(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\d{1,12}$/.test(value.trim())) return Number(value.trim());
    return null;
  }

  function countNumber(value) {
    const number = codeNumber(value);
    return number !== null && Number.isSafeInteger(number) && number >= 0 ? number : null;
  }

  function cookieHeader(state) {
    const cookies = Object.assign({}, state.cookies || {});
    if (state.token) cookies.PDDAccessToken = state.token;
    if (state.uid) cookies.pdd_user_id = state.uid;
    return Object.keys(cookies)
      .filter(name => cookies[name] !== undefined && cookies[name] !== null && String(cookies[name]) !== '')
      .map(name => name + '=' + String(cookies[name]))
      .join('; ');
  }

  function apiHeaders(state) {
    const headers = {
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh-Hans;q=0.9',
      'Content-Type': 'application/json;charset=UTF-8',
      Origin: 'https://m.pinduoduo.net',
      Referer: state.pageUrl || DEFAULT_PAGE,
      'User-Agent': state.ua || DEFAULT_UA,
      Cookie: cookieHeader(state),
      'p-mode': '1',
    };
    if (state.antiToken) headers['anti-token'] = state.antiToken;
    if (state.etag) headers.ETag = state.etag;
    return headers;
  }

  async function postApi(state, path, payload, retry) {
    const options = {
      url: API_BASE + path + '?pdduid=' + encodeURIComponent(state.uid),
      headers: apiHeaders(state),
      body: JSON.stringify(payload || {}),
    };
    let res = await httpPost(options);
    if (retry && transient(res)) {
      await wait(700);
      res = await httpPost(options);
    }
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
      return { kind: 'invalid' };
    }
    const json = parsed.value;
    const code = codeNumber(json.error_code !== undefined ? json.error_code : json.errorCode);
    if (AUTH_CODES.includes(code)) return { kind: 'auth' };
    if (RISK_CODES.includes(code)) return { kind: 'risk', code };
    if (json.success === false) {
      const message = String(json.error_msg || json.errorMsg || json.message || '');
      return { kind: 'failed', code, already: /已打卡|已签到|已签|重复/.test(message) };
    }
    if (json.success !== true && !json.result && !json.data) return { kind: 'invalid' };
    return { kind: 'ok', json, code };
  }

  function analyzeIndex(json) {
    const root = json && (json.result || json.data);
    if (!root || typeof root !== 'object') return { kind: 'invalid' };
    const signIn = root.signIn || root.sign_in;
    if (!signIn || typeof signIn !== 'object') return { kind: 'missing' };
    const rawList = signIn.sevenSignItemList || signIn.seven_sign_item_list;
    const list = Array.isArray(rawList) ? rawList : [];
    let today = null;
    for (const item of list) {
      if (item && (item.todayItem === true || item.today_item === true)) { today = item; break; }
    }
    if (!today) {
      for (const item of list) {
        const status = item ? codeNumber(item.status) : null;
        if (status === 0 || status === 3) { today = item; break; }
      }
    }
    const status = today ? codeNumber(today.status) : null;
    const isDraw = !!(today && (today.isDraw === true || today.is_draw === true));
    const buttonRaw = signIn.signBtnStatus !== undefined ? signIn.signBtnStatus : signIn.sign_btn_status;
    const button = codeNumber(buttonRaw);
    let state = 'unknown';
    if (isDraw) state = 'draw';
    else if (today && status === 0) state = 'can';
    else if (today && (status === 1 || status === 3)) state = 'signed';
    else if (!today && button === 0) state = 'can';
    else if (!today && button !== null && button > 0) state = 'signed';
    else if (status === 4) state = 'notSign';
    const daysRaw = signIn.signInStatus !== undefined ? signIn.signInStatus : signIn.sign_in_status;
    const pointRaw = root.point !== undefined ? root.point : root.userPoint;
    return {
      kind: 'ok',
      state,
      days: countNumber(daysRaw),
      point: countNumber(pointRaw),
    };
  }

  function summary(info) {
    const parts = [];
    if (info.point !== null) parts.push('积分 ' + info.point);
    if (info.days !== null) parts.push('连续 ' + info.days + ' 天');
    return parts.join(' · ');
  }

  function transitionSummary(before, after) {
    const parts = [];
    if (after.point !== null) {
      if (before.point !== null && before.point !== after.point) {
        const delta = after.point - before.point;
        parts.push('积分 ' + before.point + ' → ' + after.point + '（' + (delta > 0 ? '+' : '') + delta + '）');
      } else {
        parts.push('积分 ' + after.point);
      }
    }
    if (after.days !== null) parts.push('连续 ' + after.days + ' 天');
    return parts.join(' · ');
  }

  async function readIndex(state, retry) {
    const res = await postApi(state, '/brand-burberry/bybt_point/index', {
      access_from: 'home',
      isPostRisk: true,
    }, retry);
    if (res.kind !== 'ok') return res;
    return analyzeIndex(res.json);
  }

  async function signin() {
    const title = '拼多多签到';
    const state = loadState();
    if (!state || typeof state.token !== 'string' || !state.token
        || typeof state.uid !== 'string' || !state.uid) {
      return notify('缺少登录态', '请先采集拼多多登录态。', title);
    }

    const before = await readIndex(state, true);
    if (before.kind === 'network') return notify('网络异常', '结果未确认。', title);
    if (before.kind === 'http') return notify('请求失败', 'HTTP ' + before.status + '，结果未确认。', title);
    if (before.kind === 'auth') return notify('登录失效', '请重新登录后采集拼多多登录态。', title);
    if (before.kind === 'risk') return notify('风控拦截', '未执行打卡。', title);
    if (before.kind === 'invalid') return notify('响应异常', '结果未确认。', title);
    if (before.kind === 'missing') return notify('无打卡模块', '未执行打卡。', title);
    if (before.kind === 'failed') {
      const suffix = before.code === null ? '' : '（' + before.code + '）';
      return notify('查询失败', '未取得打卡状态' + suffix + '。', title);
    }
    if (before.kind !== 'ok') return notify('响应异常', '结果未确认。', title);
    if (before.state === 'signed') return notify('今日已打卡', summary(before) || '今日已完成。', title);
    if (before.state === 'draw') {
      return notify('抽奖日', '已跳过，不自动抽奖。' + (summary(before) ? '\n' + summary(before) : ''), title);
    }
    if (before.state !== 'can') {
      return notify('暂不可打卡', (before.state === 'unknown' ? '状态不明确，未执行打卡。' : '当前账号暂不可打卡。')
        + (summary(before) ? '\n' + summary(before) : ''), title);
    }

    const sign = await postApi(state, '/brand-burberry/bybt_point/manual_sign', {
      is_draw: false,
      isPostRisk: true,
    }, false);
    if (sign.kind === 'network') return notify('网络异常', '结果未确认。', title);
    if (sign.kind === 'http') return notify('请求失败', 'HTTP ' + sign.status + '，结果未确认。', title);
    if (sign.kind === 'auth') return notify('登录失效', '请重新登录后采集拼多多登录态。', title);
    if (sign.kind === 'risk') return notify('风控拦截', '结果未确认。', title);
    if (sign.kind === 'invalid') return notify('响应异常', '结果未确认。', title);
    if (sign.kind === 'failed') {
      if (sign.already) return notify('今日已打卡', summary(before) || '今日已完成。', title);
      const suffix = sign.code === null ? '' : '（' + sign.code + '）';
      return notify('未成功', '服务端未返回成功' + suffix + '。', title);
    }

    await wait(1000);
    const after = await readIndex(state, true);
    if (after.kind === 'ok' && after.state === 'signed') {
      return notify('打卡成功', transitionSummary(before, after) || '今日已完成。', title);
    }
    return notify('未确认', '签到后复查仍未显示已打卡。', title);
  }

  async function main() {
    if (MODE === 'signin') return signin();
    notify('未指定有效任务', '请通过 SignInAuto.plugin 内的定时任务运行。', '拼多多签到');
  }

  main().catch(() => {
    notify('执行异常', '结果未确认，请稍后重试。', '拼多多签到');
  }).finally(done);
})();
