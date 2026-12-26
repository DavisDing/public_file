// 版本：2026.12.26.1
// 修改时间：2026-12-26 12:50 +08:00
// Loon Cron / Generic。检查 Epic 当前免费游戏并用 Launcher OAuth 领取；不采集凭据。
(function () {
  'use strict';

  const VERSION = '2026.12.26.1';
  const MODE = typeof $argument === 'string' ? $argument.trim() : '';
  const AUTO = MODE === 'auto';
  const STATUS_ONLY = MODE === 'status';
  const SESSION_KEY = 'loon.epic.session';
  const CLAIMED_KEY = 'loon.epic.claimed.v1';
  const OAUTH_TOKEN_URL = 'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token';
  const OAUTH_VERIFY_URL = 'https://account-public-service-prod.ol.epicgames.com/account/api/oauth/verify';
  const QUICK_PURCHASE_BASE = 'https://orderprocessor-public-service-ecomprod01.ol.epicgames.com/orderprocessor/api/shared/accounts/';
  const FREE_GAMES_URL = 'https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=zh-CN&country=CN&allowCountries=CN';
  // Epic Launcher 的公开 OAuth 客户端标识，不是用户凭据；用户令牌只保存在 Loon 本机存储。
  const EPIC_BASIC = 'Basic MzRhMDJjZjhmNDQxNGUyOWIxNTkyMTg3NmRhMzZmOWE6ZGFhZmJjY2M3Mzc3NDUwMzlkZmZlNTNkOTRmYzc2Y2Y=';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const REFRESH_SKEW = 5 * 60 * 1000;
  const CLAIM_TTL = 30 * 24 * 60 * 60 * 1000;
  const MAX_CACHE = 60;
  const MAX_DETAIL_LINES = 6;

  function read(key) {
    try {
      const value = $persistentStore.read(key);
      return value == null ? '' : String(value);
    } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function logOnly(subtitle, message, title = 'Epic 喜加一') {
    try {
      const body = message ? String(message) : '';
      console.log('[' + title + '] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响任务 */ }
  }

  function notify(subtitle, message, title = 'Epic 喜加一') {
    logOnly(subtitle, message, title);
    try { $notification.post(title, subtitle, message); } catch { /* 通知失败不影响结束 */ }
  }

  function done() {
    try { $done(); } catch { /* Loon 释放任务 */ }
  }

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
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
      } catch (error) { finish(error); }
    });
  }

  function okResponse(res) {
    return !res.error && res.status !== null && res.status >= 200 && res.status < 300;
  }

  function shouldRetryRead(res) {
    return !!res.error || res.status === 429 || (res.status !== null && res.status >= 500 && res.status < 600);
  }

  // 只读查询遇到瞬时错误最多重试一次；写操作和令牌刷新不自动重试。
  async function getWithRetry(url, headers) {
    let res = await httpRequest('GET', url, headers);
    if (shouldRetryRead(res)) {
      await wait(600);
      res = await httpRequest('GET', url, headers);
    }
    return res;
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

  function numberValue(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\d{1,15}$/.test(value.trim())) return Number(value.trim());
    return null;
  }

  function validId(value) {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,96}$/.test(value);
  }

  function cleanTitle(value) {
    let text = typeof value === 'string' ? value : '';
    text = text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) text = '未命名游戏';
    return text.length > 48 ? text.slice(0, 47) + '…' : text;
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

  function normalizeSession(value) {
    if (!isObject(value)) return null;
    if (!nonEmptyString(value.accessToken) || !nonEmptyString(value.refreshToken) || !validId(value.accountId)) return null;
    const expiresAt = numberValue(value.expiresAt);
    const capturedAt = numberValue(value.capturedAt);
    return {
      accessToken: value.accessToken.trim(),
      refreshToken: value.refreshToken.trim(),
      accountId: value.accountId,
      expiresAt: expiresAt !== null && expiresAt > 0 ? expiresAt : 0,
      capturedAt: capturedAt !== null && capturedAt > 0 ? capturedAt : 0,
    };
  }

  function loadSession() {
    const parsed = parseJSON(read(SESSION_KEY));
    if (!parsed.ok) return null;
    return normalizeSession(parsed.value);
  }

  function saveSession(session) {
    return write(SESSION_KEY, JSON.stringify({
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      accountId: session.accountId,
      expiresAt: session.expiresAt,
      capturedAt: session.capturedAt,
    }));
  }

  function sessionFromPayload(payload, previous, now) {
    if (!isObject(payload) || !nonEmptyString(payload.access_token)) return null;
    const accountId = validId(payload.account_id) ? payload.account_id : previous ? previous.accountId : '';
    if (!accountId) return null;
    if (previous && accountId !== previous.accountId) return null;
    let refreshToken = '';
    if (nonEmptyString(payload.refresh_token)) refreshToken = payload.refresh_token.trim();
    else if (previous && nonEmptyString(previous.refreshToken)) refreshToken = previous.refreshToken.trim();
    if (!refreshToken) return null;
    let expiresAt = 0;
    if (nonEmptyString(payload.expires_at)) {
      const parsed = Date.parse(payload.expires_at);
      if (Number.isFinite(parsed) && parsed > 0) expiresAt = parsed;
    }
    if (!expiresAt) {
      const seconds = numberValue(payload.expires_in);
      if (seconds !== null && seconds > 0 && seconds <= 30 * 24 * 3600) expiresAt = now + seconds * 1000;
    }
    return {
      accessToken: payload.access_token.trim(),
      refreshToken,
      accountId,
      expiresAt,
      capturedAt: previous && previous.capturedAt > 0 ? previous.capturedAt : now,
    };
  }

  async function refreshSession(session) {
    const res = await httpRequest('POST', OAUTH_TOKEN_URL, {
      Authorization: EPIC_BASIC,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': UA,
    }, 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(session.refreshToken));
    if (res.error) return { kind: 'network' };
    if (res.status === 400 || res.status === 401 || res.status === 403) return { kind: 'auth' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const next = sessionFromPayload(parsed.value, session, Date.now());
    if (!next) return { kind: 'invalid' };
    if (!saveSession(next)) return { kind: 'save' };
    return { kind: 'ok', session: next };
  }

  async function ensureToken(session) {
    if (session.expiresAt > Date.now() + REFRESH_SKEW) return { kind: 'ok', session, refreshed: false };
    const refreshed = await refreshSession(session);
    if (refreshed.kind === 'ok') return { kind: 'ok', session: refreshed.session, refreshed: true };
    return refreshed;
  }

  function tokenFailureText(result) {
    if (result.kind === 'auth') return '登录已失效，请重新采集';
    if (result.kind === 'network') return '刷新授权网络异常';
    if (result.kind === 'http') return '刷新授权 HTTP ' + result.status;
    if (result.kind === 'save') return '新授权保存失败，请重新采集';
    return '刷新授权响应异常';
  }

  function isActiveFreeOffer(item, now) {
    if (!isObject(item)) return false;
    const totalPrice = isObject(item.price) && isObject(item.price.totalPrice) ? item.price.totalPrice : null;
    if (!totalPrice || numberValue(totalPrice.discountPrice) !== 0) return false;
    const groups = isObject(item.promotions) ? item.promotions.promotionalOffers : null;
    if (!Array.isArray(groups)) return false;
    for (const group of groups) {
      const offers = isObject(group) ? group.promotionalOffers : null;
      if (!Array.isArray(offers)) continue;
      for (const promo of offers) {
        if (!isObject(promo) || !isObject(promo.discountSetting)) continue;
        if (numberValue(promo.discountSetting.discountPercentage) !== 0) continue;
        const start = Date.parse(promo.startDate);
        const end = Date.parse(promo.endDate);
        if (Number.isFinite(start) && Number.isFinite(end) && now >= start && now < end) return true;
      }
    }
    return false;
  }

  function parseOffers(elements, now) {
    const seen = Object.create(null);
    const offers = [];
    for (const item of elements) {
      if (!isActiveFreeOffer(item, now)) continue;
      const id = item.id;
      const namespace = item.namespace;
      if (!validId(id) || !validId(namespace) || seen[id]) continue;
      seen[id] = true;
      offers.push({
        id,
        namespace,
        title: cleanTitle(item.title),
        manual: item.isCodeRedemptionOnly === true,
      });
    }
    return offers;
  }

  async function fetchOffers() {
    const res = await getWithRetry(FREE_GAMES_URL, {
      Accept: 'application/json',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'User-Agent': UA,
    });
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok || !isObject(parsed.value)) return { kind: 'invalid' };
    const data = parsed.value.data;
    const catalog = isObject(data) ? data.Catalog : null;
    const searchStore = isObject(catalog) ? catalog.searchStore : null;
    const elements = isObject(searchStore) ? searchStore.elements : null;
    if (!Array.isArray(elements)) return { kind: 'invalid' };
    return { kind: 'ok', offers: parseOffers(elements, Date.now()) };
  }

  function loadClaimed(session, now) {
    const cache = Object.create(null);
    const parsed = parseJSON(read(CLAIMED_KEY));
    if (!parsed.ok || !isObject(parsed.value) || parsed.value.accountId !== session.accountId) return cache;
    const source = parsed.value.offers;
    if (!isObject(source)) return cache;
    for (const id of Object.keys(source)) {
      if (!validId(id)) continue;
      const at = numberValue(source[id]);
      if (at !== null && at > now - CLAIM_TTL && at <= now + 24 * 60 * 60 * 1000) cache[id] = at;
    }
    return cache;
  }

  function withRemembered(session, cache, ids, now) {
    const merged = Object.assign(Object.create(null), cache);
    for (const id of ids) merged[id] = now;
    const names = Object.keys(merged).filter(validId)
      .sort((a, b) => merged[b] - merged[a]).slice(0, MAX_CACHE);
    const offers = {};
    for (const name of names) offers[name] = merged[name];
    write(CLAIMED_KEY, JSON.stringify({ accountId: session.accountId, offers }));
  }

  function purchaseErrorText(payload, rawBody) {
    if (isObject(payload)) {
      return [payload.errorCode, payload.errorMessage, payload.error, payload.message]
        .filter(value => typeof value === 'string')
        .join(' ').toLowerCase();
    }
    return typeof rawBody === 'string' ? rawBody.slice(0, 2000).toLowerCase() : '';
  }

  async function purchaseOffer(session, offer) {
    const url = QUICK_PURCHASE_BASE + encodeURIComponent(session.accountId) + '/orders/quickPurchase';
    const payload = {
      salesChannel: 'Launcher-Windows',
      entitlementSource: 'EOS',
      returnSplitPaymentItems: false,
      lineOffers: [{ offerId: offer.id, quantity: 1, namespace: offer.namespace }],
    };
    const res = await httpRequest('POST', url, {
      Authorization: 'Bearer ' + session.accessToken,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': UA,
    }, JSON.stringify(payload));
    if (res.error) return { kind: 'network' };
    if (res.status === 401) return { kind: 'auth' };
    const parsed = parseJSON(res.body);
    const bodyPayload = parsed.ok && isObject(parsed.value) ? parsed.value : null;
    const errorText = purchaseErrorText(bodyPayload, res.body);
    if (/already[_ -]?(?:own|owned|purchased|entitled)|already in (?:your )?library|already owns/.test(errorText)) {
      return { kind: 'owned' };
    }
    if (/code_redemption_only|code-redemption-only/.test(errorText)) return { kind: 'manual', reason: 'code' };
    if (/captcha|challenge_required/.test(errorText)) return { kind: 'manual', reason: 'confirm' };
    if (okResponse(res)) {
      if (bodyPayload && (nonEmptyString(bodyPayload.errorCode) || nonEmptyString(bodyPayload.error)
          || bodyPayload.success === false)) {
        return { kind: 'failed', status: res.status };
      }
      return { kind: 'claimed' };
    }
    if (res.status === 429 || (res.status !== null && res.status >= 500 && res.status < 600)) {
      return { kind: 'transient', status: res.status };
    }
    return { kind: 'failed', status: res.status };
  }

  function countsOf(records) {
    const counts = { claimed: 0, owned: 0, known: 0, manual: 0, failed: 0, unconfirmed: 0 };
    for (const record of records) {
      if (Object.prototype.hasOwnProperty.call(counts, record.state)) counts[record.state]++;
    }
    return counts;
  }

  function stateText(record) {
    if (record.state === 'claimed') return '已领取';
    if (record.state === 'owned') return '已拥有';
    if (record.state === 'known') return '已领取（本机记录）';
    if (record.state === 'manual') {
      return record.manualKind === 'code' || record.offer.manual
        ? '需手动领取（仅兑换码）'
        : '需手动领取（需网页确认）';
    }
    if (record.state === 'failed') return '领取失败（' + (record.reason || '响应异常') + '）';
    if (record.state === 'unconfirmed') return '未确认（' + (record.reason || '结果异常') + '）';
    return '';
  }

  function finish(records) {
    const counts = countsOf(records);
    const ownedCount = counts.owned + counts.known;
    const badCount = counts.failed + counts.unconfirmed;
    if (AUTO && records.length > 0 && counts.claimed === 0 && counts.manual === 0 && badCount === 0) {
      logOnly('本轮无需领取', '已拥有 ' + ownedCount + ' 个 · v' + VERSION);
      return;
    }
    const countsLine = '已领取 ' + counts.claimed + ' · 已拥有 ' + ownedCount
      + (counts.manual ? ' · 需手动 ' + counts.manual : '')
      + (badCount ? ' · 未确认 ' + badCount : '');
    const priority = { claimed: 0, manual: 1, failed: 2, unconfirmed: 3, owned: 4, known: 5 };
    const ordered = records.slice().sort((a, b) => (priority[a.state] ?? 9) - (priority[b.state] ?? 9));
    const lines = [];
    for (let index = 0; index < ordered.length && lines.length < MAX_DETAIL_LINES; index++) {
      lines.push(ordered[index].offer.title + '：' + stateText(ordered[index]));
    }
    if (ordered.length > MAX_DETAIL_LINES) lines.push('另有 ' + (ordered.length - MAX_DETAIL_LINES) + ' 个未列出');
    let subtitle;
    if (badCount) subtitle = counts.claimed > 0 ? '部分未确认' : '领取未确认';
    else if (counts.claimed > 0 && counts.manual > 0) subtitle = '已领取 ' + counts.claimed + ' · 需手动 ' + counts.manual;
    else if (counts.claimed > 0) subtitle = '已领取 ' + counts.claimed + ' 个';
    else if (counts.manual > 0) subtitle = '需手动领取 ' + counts.manual + ' 个';
    else subtitle = '均已拥有';
    notify(subtitle, countsLine + (lines.length ? '\n' + lines.join('\n') : ''));
  }

  async function runClaim() {
    const session = loadSession();
    if (!session) {
      notify('尚未登录', '请打开「采集 Epic 登录态」开关，并按说明完成 Epic 登录后重试。');
      return;
    }
    const listed = await fetchOffers();
    if (listed.kind !== 'ok') {
      if (listed.kind === 'network') notify('检查失败', '暂时无法获取免费游戏列表（网络异常），请稍后重试。');
      else if (listed.kind === 'http') notify('检查失败', '暂时无法获取免费游戏列表（HTTP ' + listed.status + '），请稍后重试。');
      else notify('检查失败', '免费游戏列表响应异常，请稍后重试。');
      return;
    }
    if (!listed.offers.length) {
      if (AUTO) logOnly('暂无免费游戏', '本轮静默 · v' + VERSION);
      else notify('暂无免费游戏', '当前 Epic 商城没有正在进行的喜加一活动。');
      return;
    }

    const now = Date.now();
    const cache = loadClaimed(session, now);
    const records = listed.offers.map(offer => {
      if (offer.manual) return { offer, state: 'manual' };
      if (Object.prototype.hasOwnProperty.call(cache, offer.id)) return { offer, state: 'known' };
      return { offer, state: null };
    });
    const pending = records.filter(record => record.state === null);
    if (!pending.length) {
      finish(records);
      return;
    }

    let tokenSession = session;
    let tokenReady = false;
    let tokenFresh = false;
    let stopReason = '';
    const remembered = [];
    for (const record of pending) {
      if (stopReason) {
        record.state = 'unconfirmed';
        record.reason = '前项异常后停止';
        continue;
      }
      if (!tokenReady) {
        const ensured = await ensureToken(tokenSession);
        if (ensured.kind !== 'ok') {
          record.state = 'unconfirmed';
          record.reason = tokenFailureText(ensured);
          stopReason = record.reason;
          continue;
        }
        tokenSession = ensured.session;
        tokenFresh = ensured.refreshed === true;
        tokenReady = true;
      }
      let result = await purchaseOffer(tokenSession, record.offer);
      if (result.kind === 'auth' && !tokenFresh) {
        // 401 发生在下单前，刷新一次后重试是安全的；网络错误和 5xx 一律不重试。
        const refreshed = await refreshSession(tokenSession);
        if (refreshed.kind === 'ok') {
          tokenSession = refreshed.session;
          tokenFresh = true;
          result = await purchaseOffer(tokenSession, record.offer);
        } else {
          record.state = 'unconfirmed';
          record.reason = tokenFailureText(refreshed);
          stopReason = record.reason;
          continue;
        }
      }
      if (result.kind === 'claimed' || result.kind === 'owned') {
        record.state = result.kind;
        remembered.push(record.offer.id);
      } else if (result.kind === 'manual') {
        record.state = 'manual';
        record.manualKind = result.reason;
      } else if (result.kind === 'auth') {
        record.state = 'unconfirmed';
        record.reason = '登录态失效';
        stopReason = 'auth';
      } else if (result.kind === 'network') {
        record.state = 'unconfirmed';
        record.reason = '网络异常';
        stopReason = 'network';
      } else if (result.kind === 'transient') {
        record.state = 'unconfirmed';
        record.reason = 'HTTP ' + result.status;
        stopReason = 'http';
      } else {
        record.state = 'failed';
        record.reason = result.status ? 'HTTP ' + result.status : '响应异常';
        stopReason = 'failed';
      }
    }
    if (remembered.length) withRemembered(session, cache, remembered, now);
    finish(records);
  }

  async function runStatus() {
    const session = loadSession();
    if (!session) {
      notify('未保存', '请打开「采集 Epic 登录态」开关，并按说明完成 Epic 登录。', 'Epic 登录态');
      return;
    }
    const res = await getWithRetry(OAUTH_VERIFY_URL, {
      Authorization: 'Bearer ' + session.accessToken,
      Accept: 'application/json',
      'User-Agent': UA,
    });
    let subtitle;
    const lines = [];
    if (res.error) {
      subtitle = '暂时无法判断';
      lines.push('网络异常，稍后再试。');
    } else if (res.status === 401) {
      subtitle = '已过期';
      lines.push('自动领取时会尝试用刷新令牌续期；若续期失败请重新采集。');
    } else if (!okResponse(res)) {
      subtitle = '暂时无法判断';
      lines.push('Epic 返回 HTTP ' + res.status + '，稍后再试。');
    } else {
      const parsed = parseJSON(res.body);
      const payload = parsed.ok && isObject(parsed.value) ? parsed.value : null;
      if (payload && payload.active === false) {
        subtitle = '已过期';
        lines.push('自动领取时会尝试用刷新令牌续期；若续期失败请重新采集。');
      } else if (payload && (payload.active === true || nonEmptyString(payload.account_id))) {
        subtitle = '有效';
        lines.push('访问令牌有效，自动领取会按需刷新。');
      } else {
        subtitle = '暂时无法判断';
        lines.push('授权响应异常，稍后再试。');
      }
    }
    const captured = formatTime(session.capturedAt);
    if (captured) lines.push('采集于 ' + captured);
    notify(subtitle, lines.join('\n'), 'Epic 登录态');
  }

  const task = STATUS_ONLY
    ? runStatus().catch(() => notify('检查失败', '暂时无法判断，请稍后重试。', 'Epic 登录态'))
    : runClaim().catch(() => notify('检查失败', '脚本执行异常，请稍后重试。'));
  task.finally(done);
})();
