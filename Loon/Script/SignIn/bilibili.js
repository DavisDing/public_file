// 版本：2026.12.25.2
// 修改时间：2026-12-25 15:41 +08:00
// Loon Cron。B站主站每日登录与大会员特权领取，读取本机已采集的登录 Cookie；不采集凭据。
(function () {
  'use strict';

  const MODE = typeof $argument === 'string' ? $argument.trim() : '';
  const COOKIE_KEY = 'loon.signin.bili.cookie';
  const COOKIE_NAMES = ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid', 'buvid3', 'buvid4', 'ac_time_value'];
  const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const REFRESH_INFO_URL = 'https://passport.bilibili.com/x/passport-login/web/cookie/info';
  const REFRESH_CSRF_BASE = 'https://www.bilibili.com/correspond/1/';
  const REFRESH_URL = 'https://passport.bilibili.com/x/passport-login/web/cookie/refresh';
  const CONFIRM_REFRESH_URL = 'https://passport.bilibili.com/x/passport-login/web/confirm/refresh';
  const REFRESH_RSA_MODULUS = 'cb81dd8e02470656da04dd38544446e2a3412051cfe9adc6a330a5ef90228509684960970b91c3360ca29c49e1690ff8fa068cb9dfc6179d1e9585cb9424e847db1ef59f33e37dd4dca8ccfb7631ee9b4a92640d00c8204300152a0ab7cd802889d3445aec69918fe6022b534912e7b095be3424dad1ba81145e969b533181f1';
  const REFRESH_RSA_EXPONENT = BigInt(65537);
  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const PRIVILEGES = [
    { type: 1, name: 'B币券' },
    { type: 2, name: '会员购优惠券' },
  ];

  function read(key) {
    try { return $persistentStore.read(key) || ''; } catch { return ''; }
  }

  function write(key, value) {
    try { return $persistentStore.write(String(value), key); } catch { return false; }
  }

  function notify(subtitle, message, title = 'B站签到') {
    try {
      const body = message ? String(message) : '';
      console.log('[' + title + '] ' + subtitle + (body ? '\n   ' + body.split('\n').join('\n   ') : ''));
    } catch { /* 日志失败不影响 */ }
    try { $notification.post(title, subtitle, message); } catch { /* 通知失败不影响结束 */ }
  }

  function done() {
    try { $done(); } catch { /* Loon 在脚本结束后释放任务 */ }
  }

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function httpRequest(method, url, headers, body, extraOptions) {
    return new Promise(resolve => {
      let settled = false;
      function finish(error, response, data) {
        if (settled) return;
        settled = true;
        const status = response && (response.status ?? response.statusCode);
        resolve({
          error: error || null,
          status: typeof status === 'number' ? status : null,
          headers: response && response.headers && typeof response.headers === 'object' ? response.headers : null,
          body: typeof data === 'string' ? data : data == null ? '' : String(data),
        });
      }
      const options = Object.assign({ url, headers }, extraOptions || {});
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

  function transient(res) {
    return !!res.error || res.status === 429 || (res.status !== null && res.status >= 500);
  }

  async function readRequest(method, url, headers, body, extraOptions) {
    let res = await httpRequest(method, url, headers, body, extraOptions);
    if (transient(res)) {
      await wait(700);
      res = await httpRequest(method, url, headers, body, extraOptions);
    }
    return res;
  }

  function parseJSON(body) {
    try { return { ok: true, value: JSON.parse(body) }; } catch { return { ok: false }; }
  }

  function codeNumber(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\d{1,12}$/.test(value.trim())) return Number(value.trim());
    return null;
  }

  function serviceDate() {
    // B站经验流水的时间使用中国标准时间，不依赖设备时区。
    return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  function rotr32(value, bits) {
    return (value >>> bits) | (value << (32 - bits));
  }

  // Loon 的 $crypto 只提供 AES；B站刷新参数需要 SHA-256 和 RSA-OAEP-SHA256。
  function sha256(bytes) {
    const length = bytes.length;
    const paddedLength = Math.ceil((length + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLength);
    padded.set(bytes);
    padded[length] = 0x80;
    const high = Math.floor((length * 8) / 0x100000000);
    const low = (length * 8) >>> 0;
    const end = paddedLength - 8;
    padded[end] = (high >>> 24) & 0xff;
    padded[end + 1] = (high >>> 16) & 0xff;
    padded[end + 2] = (high >>> 8) & 0xff;
    padded[end + 3] = high & 0xff;
    padded[end + 4] = (low >>> 24) & 0xff;
    padded[end + 5] = (low >>> 16) & 0xff;
    padded[end + 6] = (low >>> 8) & 0xff;
    padded[end + 7] = low & 0xff;
    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;
    const w = new Uint32Array(64);
    for (let offset = 0; offset < paddedLength; offset += 64) {
      for (let i = 0; i < 16; i++) {
        const j = offset + i * 4;
        w[i] = ((padded[j] << 24) | (padded[j + 1] << 16) | (padded[j + 2] << 8) | padded[j + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i++) {
        const x = w[i - 15];
        const y = w[i - 2];
        const s0 = (rotr32(x, 7) ^ rotr32(x, 18) ^ (x >>> 3)) >>> 0;
        const s1 = (rotr32(y, 17) ^ rotr32(y, 19) ^ (y >>> 10)) >>> 0;
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const s1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
        const ch = ((e & f) ^ (~e & g)) >>> 0;
        const t1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const s0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
        const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
        const t2 = (s0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    const out = new Uint8Array(32);
    const state = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (let i = 0; i < 8; i++) {
      out[i * 4] = (state[i] >>> 24) & 0xff;
      out[i * 4 + 1] = (state[i] >>> 16) & 0xff;
      out[i * 4 + 2] = (state[i] >>> 8) & 0xff;
      out[i * 4 + 3] = state[i] & 0xff;
    }
    return out;
  }

  function asciiBytes(text) {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
    return out;
  }

  function randomBytes(length) {
    const out = new Uint8Array(length);
    try {
      if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
        crypto.getRandomValues(out);
        return out;
      }
    } catch { /* 使用下面的随机源 */ }
    for (let i = 0; i < length; i++) out[i] = Math.floor(Math.random() * 256);
    return out;
  }

  function mgf1Sha256(seed, length) {
    const out = new Uint8Array(length);
    let offset = 0;
    for (let counter = 0; offset < length; counter++) {
      const block = new Uint8Array(seed.length + 4);
      block.set(seed);
      block[seed.length] = (counter >>> 24) & 0xff;
      block[seed.length + 1] = (counter >>> 16) & 0xff;
      block[seed.length + 2] = (counter >>> 8) & 0xff;
      block[seed.length + 3] = counter & 0xff;
      const digest = sha256(block);
      const take = Math.min(digest.length, length - offset);
      out.set(digest.subarray(0, take), offset);
      offset += take;
    }
    return out;
  }

  function bytesToBigInt(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return BigInt('0x' + hex);
  }

  function bigIntToBytes(value, length) {
    let hex = value.toString(16);
    if (hex.length < length * 2) hex = '0'.repeat(length * 2 - hex.length) + hex;
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
  }

  function bytesToHex(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return hex;
  }

  function rsaOaepSha256Encrypt(message, modulusHex, exponent) {
    const k = 128;
    const hLen = 32;
    const n = BigInt('0x' + modulusHex);
    const labelHash = sha256(new Uint8Array(0));
    const dbLength = k - hLen - 1;
    const psLength = dbLength - labelHash.length - 1 - message.length;
    if (psLength < 0) throw new Error('message too long');
    const db = new Uint8Array(dbLength);
    db.set(labelHash, 0);
    db[labelHash.length + psLength] = 0x01;
    db.set(message, labelHash.length + psLength + 1);
    const seed = randomBytes(hLen);
    const dbMask = mgf1Sha256(seed, dbLength);
    for (let i = 0; i < dbLength; i++) db[i] ^= dbMask[i];
    const seedMask = mgf1Sha256(db, hLen);
    const em = new Uint8Array(k);
    em[0] = 0;
    for (let i = 0; i < hLen; i++) em[1 + i] = seed[i] ^ seedMask[i];
    em.set(db, 1 + hLen);
    let base = bytesToBigInt(em) % n;
    let result = 1n;
    let power = exponent;
    while (power > 0n) {
      if (power & 1n) result = (result * base) % n;
      base = (base * base) % n;
      power >>= 1n;
    }
    return bigIntToBytes(result, k);
  }

  function bilibiliCorrespondPath(timestamp) {
    const encrypted = rsaOaepSha256Encrypt(asciiBytes('refresh_' + timestamp), REFRESH_RSA_MODULUS, REFRESH_RSA_EXPONENT);
    return bytesToHex(encrypted);
  }

  // 仅离线测试会提供 __BILI_SIGNIN_TEST__ 以核对纯加密函数；Loon 运行时不设置。
  if (typeof globalThis !== 'undefined' && globalThis.__BILI_SIGNIN_TEST__
    && typeof globalThis.__BILI_SIGNIN_TEST__.capture === 'function') {
    globalThis.__BILI_SIGNIN_TEST__.capture({ sha256, rsaOaepSha256Encrypt, bilibiliCorrespondPath });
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

  function loadCookie() {
    return normalizeCookie(read(COOKIE_KEY));
  }

  function apiHeaders(cookie, referer, accept = 'application/json, text/plain, */*') {
    const headers = {
      Cookie: serializeCookie(cookie),
      'User-Agent': UA,
      Referer: referer,
      Accept: accept,
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    };
    const origin = accept.startsWith('application/json') && String(referer).match(/^https?:\/\/[^/]+/);
    if (origin) headers.Origin = origin[0];
    return headers;
  }

  function responseHeaderValues(headers, wanted) {
    if (!headers || typeof headers !== 'object') return [];
    const values = [];
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase() !== wanted.toLowerCase()) continue;
      const raw = headers[name];
      const list = Array.isArray(raw) ? raw : [raw];
      for (const item of list) {
        if (item == null) continue;
        for (const line of String(item).split(/\r?\n/)) {
          if (line) values.push(line);
        }
      }
    }
    return values;
  }

  function extractSetCookies(headers) {
    const updates = Object.create(null);
    for (const line of responseHeaderValues(headers, 'set-cookie')) {
      for (const part of line.split(/,(?=\s*[^;,=\s]+=)/)) {
        const pair = part.split(';')[0];
        const separator = pair.indexOf('=');
        if (separator <= 0) continue;
        const name = pair.slice(0, separator).trim();
        if (!COOKIE_NAMES.includes(name)) continue;
        let value = pair.slice(separator + 1).trim();
        if (value.length >= 2 && value[0] === '"' && value[value.length - 1] === '"') value = value.slice(1, -1);
        updates[name] = value;
      }
    }
    return updates;
  }

  function formBody(values) {
    return Object.keys(values)
      .map(name => encodeURIComponent(name) + '=' + encodeURIComponent(String(values[name])))
      .join('&');
  }

  function temporaryBuvid() {
    const bytes = randomBytes(16);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytesToHex(bytes);
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  }

  function decodeHtmlText(text) {
    return String(text)
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  }

  async function readCookieRefreshInfo(cookie) {
    const res = await readRequest('GET',
      REFRESH_INFO_URL + '?csrf=' + encodeURIComponent(cookie.bili_jct),
      apiHeaders(cookie, 'https://www.bilibili.com/'), undefined, { 'auto-cookie': false });
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value;
    const code = codeNumber(payload && payload.code);
    if (code === -101) return { kind: 'auth' };
    if (code !== 0) return { kind: 'unknown', code };
    const refresh = payload.data && payload.data.refresh;
    if (refresh === true || refresh === 1) return { kind: 'due' };
    if (refresh === false || refresh === 0) return { kind: 'fresh' };
    return { kind: 'invalid' };
  }

  async function getRefreshCsrf(cookie) {
    let correspondPath;
    try {
      correspondPath = bilibiliCorrespondPath(Date.now());
    } catch {
      return { kind: 'invalid' };
    }
    const requestCookie = Object.assign({}, cookie, { buvid3: temporaryBuvid() });
    const res = await readRequest('GET', REFRESH_CSRF_BASE + correspondPath,
      apiHeaders(requestCookie, 'https://www.bilibili.com/', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'),
      undefined, { 'auto-cookie': false });
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const match = String(res.body).match(/<div[^>]*\bid\s*=\s*["']1-name["'][^>]*>([\s\S]*?)<\/div>/i);
    const refreshCsrf = match ? decodeHtmlText(match[1].replace(/<[^>]*>/g, '')).trim() : '';
    if (!refreshCsrf) return { kind: 'invalid' };
    return { kind: 'ok', value: refreshCsrf };
  }

  async function submitCookieRefresh(cookie, refreshCsrf) {
    const requestCookie = Object.assign({}, cookie, { buvid3: temporaryBuvid() });
    const headers = Object.assign(apiHeaders(requestCookie, 'https://www.bilibili.com/'), {
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    const res = await httpRequest('POST', REFRESH_URL, headers,
      formBody({ csrf: cookie.bili_jct, refresh_csrf: refreshCsrf, source: 'main_web', refresh_token: cookie.ac_time_value }),
      { 'auto-cookie': false });
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value;
    const code = codeNumber(payload && payload.code);
    if (code === -101) return { kind: 'auth' };
    if (code !== 0) return { kind: 'unknown', code };
    const nextRefresh = payload.data && typeof payload.data.refresh_token === 'string'
      ? payload.data.refresh_token.trim() : '';
    if (!nextRefresh || nextRefresh.length > 2048 || /[\s;]/.test(nextRefresh)) return { kind: 'invalid' };
    const updates = extractSetCookies(res.headers);
    if (!updates.SESSDATA || !updates.bili_jct) return { kind: 'invalid' };
    const nextCookie = Object.create(null);
    for (const name of COOKIE_NAMES) if (cookie[name]) nextCookie[name] = cookie[name];
    for (const name of COOKIE_NAMES) {
      if (Object.prototype.hasOwnProperty.call(updates, name)) nextCookie[name] = updates[name];
    }
    nextCookie.ac_time_value = nextRefresh;
    if (!write(COOKIE_KEY, serializeCookie(nextCookie))) return { kind: 'save' };

    const confirmHeaders = Object.assign(apiHeaders(nextCookie, 'https://www.bilibili.com/'), {
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    const confirm = await httpRequest('POST', CONFIRM_REFRESH_URL, confirmHeaders,
      formBody({ csrf: nextCookie.bili_jct, refresh_token: cookie.ac_time_value }),
      { 'auto-cookie': false });
    let warning = '';
    if (confirm.error) {
      warning = '网络异常';
    } else if (!okResponse(confirm)) {
      warning = confirm.status === 412 ? '受限（HTTP 412）' : '返回 HTTP ' + confirm.status;
    } else {
      const confirmParsed = parseJSON(confirm.body);
      if (!confirmParsed.ok) warning = '响应异常';
      else {
        const confirmCode = codeNumber(confirmParsed.value && confirmParsed.value.code);
        if (confirmCode !== 0) warning = confirmCode === null ? '响应异常' : '返回状态码 ' + confirmCode;
      }
    }
    return { kind: 'refreshed', cookie: nextCookie, warning };
  }

  function refreshResultText(result) {
    if (result.kind === 'network') return '网络异常';
    if (result.kind === 'http') return result.status === 412 ? '请求受限（HTTP 412）' : 'HTTP ' + result.status;
    if (result.kind === 'unknown') return result.code == null ? '响应异常' : '状态码 ' + result.code;
    return '响应异常';
  }

  async function refreshCookieIfNeeded(cookie) {
    if (!cookie.ac_time_value || !cookie.bili_jct) return { kind: 'none' };
    const info = await readCookieRefreshInfo(cookie);
    if (info.kind === 'fresh') return { kind: 'none' };
    if (info.kind === 'auth') {
      return { kind: 'failed', subtitle: '登录失效', message: '自动刷新未执行：登录态已失效，请重新登录后采集 B站登录态。' };
    }
    if (info.kind !== 'due') {
      return { kind: 'fallback', reason: '检查' + refreshResultText(info) };
    }
    const prepared = await getRefreshCsrf(cookie);
    if (prepared.kind !== 'ok') {
      return { kind: 'fallback', reason: '获取刷新参数时' + refreshResultText(prepared) };
    }
    const result = await submitCookieRefresh(cookie, prepared.value);
    if (result.kind === 'refreshed') return result;
    if (result.kind === 'auth') {
      return { kind: 'failed', subtitle: '登录失效', message: '自动刷新失败：登录态已失效，请重新登录后采集 B站登录态。' };
    }
    if (result.kind === 'save') {
      return { kind: 'failed', subtitle: '保存失败', message: '新登录态未保存，请重新登录后采集 B站登录态。' };
    }
    if (result.kind === 'network') {
      return { kind: 'failed', subtitle: '刷新未确认', message: '自动刷新请求网络异常，结果未确认。请稍后手动检查，必要时重新登录采集。' };
    }
    if (result.kind === 'http') {
      return { kind: 'failed', subtitle: '刷新失败', message: '自动刷新返回 HTTP ' + result.status + '，结果未确认。请稍后手动检查。' };
    }
    if (result.kind === 'unknown') {
      return { kind: 'failed', subtitle: '刷新失败', message: '自动刷新返回状态码 ' + (result.code == null ? '未知' : result.code) + '，请重新登录后采集 B站登录态。' };
    }
    return { kind: 'failed', subtitle: '刷新失败', message: '自动刷新响应异常或缺少新登录态，未继续签到。请重新登录后采集 B站登录态。' };
  }

  async function prepareCookieForTask(cookie, title) {
    const result = await refreshCookieIfNeeded(cookie);
    if (result.kind === 'none') return cookie;
    if (result.kind === 'refreshed') {
      if (result.warning) {
        notify('自动刷新已保存，确认未完成', '新登录态已保存，但确认步骤' + result.warning + '。已继续签到，若结果异常请重新采集 B站登录态。', 'B站登录态');
      } else {
        notify('已自动刷新', '登录态已续期，继续签到。', 'B站登录态');
      }
      return result.cookie;
    }
    if (result.kind === 'fallback') {
      notify('自动刷新未完成', result.reason + '，继续使用现有登录态。', 'B站登录态');
      return cookie;
    }
    notify(result.subtitle, result.message, title);
    return null;
  }

  function requireCookie(needCsrf, title) {
    const cookie = loadCookie();
    if (!cookie.SESSDATA || (needCsrf && !cookie.bili_jct)) {
      notify('缺少登录态', '请先采集 B站登录态。', title);
      return null;
    }
    return cookie;
  }

  async function readHomeReward(cookie) {
    const res = await readRequest('GET',
      'https://api.bilibili.com/x/member/web/exp/reward',
      apiHeaders(cookie, 'https://www.bilibili.com/'));
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value;
    const code = codeNumber(payload && payload.code);
    if (code === -101) return { kind: 'auth' };
    if (code !== 0) return { kind: 'unknown', code };
    if (payload.data && payload.data.login === true) return { kind: 'done' };
    if (payload.data && payload.data.login === false) return { kind: 'todo' };
    return { kind: 'unknown', code };
  }

  // exp/reward 的 login 布尔值可能滞后；经验流水（exp/log）才是到账依据。
  async function readLoginExpLog(cookie) {
    const res = await readRequest('GET',
      'https://api.bilibili.com/x/member/web/exp/log',
      apiHeaders(cookie, 'https://www.bilibili.com/'));
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value;
    const code = codeNumber(payload && payload.code);
    if (code === -101) return { kind: 'auth' };
    if (code !== 0) return { kind: 'unknown', code };
    const list = payload.data && Array.isArray(payload.data.list) ? payload.data.list : null;
    if (!list) return { kind: 'invalid' };
    const today = serviceDate();
    const credited = list.some(item => item && typeof item.time === 'string'
      && item.time.startsWith(today) && /登录/.test(String(item.reason || '')));
    return { kind: credited ? 'yes' : 'no' };
  }

  async function home() {
    const title = 'B站主站签到';
    let cookie = requireCookie(false, title);
    if (!cookie) return;
    cookie = await prepareCookieForTask(cookie, title);
    if (!cookie) return;
    const before = await readHomeReward(cookie);
    if (before.kind === 'network') return notify('网络异常', '结果未确认。', title);
    if (before.kind === 'http') {
      return notify(before.status === 412 ? '请求受限' : '请求失败',
        before.status === 412 ? 'HTTP 412（可能为风控拦截），结果未确认。请稍后在 B站 App 核对。'
          : 'HTTP ' + before.status + '，结果未确认。', title);
    }
    if (before.kind === 'invalid') return notify('响应异常', '结果未确认。', title);
    if (before.kind === 'auth') return notify('登录失效', '请重新登录后采集 B站登录态。', title);
    if (before.kind === 'done') return notify('今日已登录', '每日登录奖励已完成。', title);
    if (before.kind === 'unknown') {
      const suffix = before.code == null ? '' : '状态码 ' + before.code + '，';
      return notify('未确认', suffix + '未取得每日登录状态。', title);
    }

    const logBefore = await readLoginExpLog(cookie);
    if (logBefore.kind === 'yes') return notify('今日已登录', '经验明细显示今日登录奖励已到账。', title);
    if (logBefore.kind === 'auth') return notify('登录失效', '请重新登录后采集 B站登录态。', title);

    const page = await httpRequest('GET', 'https://www.bilibili.com/',
      apiHeaders(cookie, 'https://www.bilibili.com/', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'));
    const stat = await readRequest('GET', 'https://api.bilibili.com/x/web-interface/nav/stat',
      apiHeaders(cookie, 'https://www.bilibili.com/'));
    const account = await readRequest('GET', 'https://api.bilibili.com/x/member/web/account',
      apiHeaders(cookie, 'https://www.bilibili.com/'));
    if (!okResponse(page) && !okResponse(stat) && !okResponse(account)) {
      if (page.error || stat.error || account.error) return notify('网络异常', '访问主站失败，结果未确认。', title);
      return notify('请求失败', '访问主站失败，结果未确认。', title);
    }

    await wait(1500);
    const after = await readHomeReward(cookie);
    const logAfter = await readLoginExpLog(cookie);
    if (after.kind === 'done' || logAfter.kind === 'yes') return notify('今日已登录', '已访问主站，奖励已到账。', title);
    if (after.kind === 'auth' || logAfter.kind === 'auth') return notify('登录失效', '请重新登录后采集 B站登录态。', title);
    if (after.kind === 'network' && logAfter.kind === 'network') return notify('网络异常', '复查失败，结果未确认。', title);
    if (after.kind === 'http') return notify('请求失败', '复查返回 HTTP ' + after.status + '，结果未确认。', title);
    if (after.kind === 'invalid' || after.kind === 'unknown' || after.kind === 'todo' || logAfter.kind === 'no') {
      return notify('未确认', '已访问主站，经验明细仍无今日登录奖励。请打开 B站 App 或稍后在官方经验记录核对。', title);
    }
    return notify('未确认', '已访问主站，结果未确认。', title);
  }

  async function privilegeSnapshot(cookie) {
    const res = await readRequest('GET',
      'https://api.bilibili.com/x/vip/privilege/my',
      apiHeaders(cookie, 'https://big.bilibili.com/mobile/cardBag'));
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const payload = parsed.value;
    const code = codeNumber(payload && payload.code);
    if (code === -101) return { kind: 'auth' };
    if (code !== 0) return { kind: 'unknown', code };
    if (!payload.data || !Array.isArray(payload.data.list)) return { kind: 'invalid' };
    if (payload.data.is_vip === false) return { kind: 'notvip' };
    const states = Object.create(null);
    for (const item of payload.data.list) {
      if (!item || !PRIVILEGES.some(target => target.type === Number(item.type))) continue;
      const state = codeNumber(item.state);
      if (state !== null) states[Number(item.type)] = state;
    }
    return { kind: 'ok', states };
  }

  async function receivePrivilege(cookie, type) {
    const csrf = cookie.bili_jct;
    const res = await httpRequest('POST',
      'https://api.bilibili.com/x/vip/privilege/receive',
      {
        ...apiHeaders(cookie, 'https://big.bilibili.com/mobile/cardBag'),
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'https://big.bilibili.com',
      },
      'csrf=' + encodeURIComponent(csrf) + '&type=' + type);
    if (res.error) return { kind: 'network' };
    if (!okResponse(res)) return { kind: 'http', status: res.status };
    const parsed = parseJSON(res.body);
    if (!parsed.ok) return { kind: 'invalid' };
    const code = codeNumber(parsed.value && parsed.value.code);
    if (code === 0) return { kind: 'success' };
    if (code === 69801) return { kind: 'already' };
    if (code === 69800) return { kind: 'busy' };
    if (code === -101) return { kind: 'auth' };
    if (code === -111) return { kind: 'csrf' };
    return { kind: 'unknown', code };
  }

  async function vip() {
    const title = 'B站大会员特权';
    let cookie = requireCookie(true, title);
    if (!cookie) return;
    cookie = await prepareCookieForTask(cookie, title);
    if (!cookie) return;
    const snapshot = await privilegeSnapshot(cookie);
    if (snapshot.kind === 'network') return notify('网络异常', '未取得卡券状态，未执行领取。', title);
    if (snapshot.kind === 'http') return notify('请求失败', 'HTTP ' + snapshot.status + '，未执行领取。', title);
    if (snapshot.kind === 'invalid') return notify('响应异常', '未取得卡券状态，未执行领取。', title);
    if (snapshot.kind === 'auth') return notify('登录失效', '请重新登录后采集 B站登录态。', title);
    if (snapshot.kind === 'notvip') return notify('无大会员资格', '未执行领取。', title);
    if (snapshot.kind === 'unknown') {
      const suffix = snapshot.code == null ? '' : '状态码 ' + snapshot.code + '，';
      return notify('未确认', suffix + '未取得卡券状态，未执行领取。', title);
    }

    const notes = {};
    const pending = [];
    for (const target of PRIVILEGES) {
      const state = snapshot.states[target.type];
      if (state === undefined) {
        notes[target.type] = '未返回';
      } else if (state === 0) {
        pending.push(target);
      } else if (state === 1) {
        notes[target.type] = '已领取';
      } else if (state === 2) {
        notes[target.type] = '无资格';
      } else {
        notes[target.type] = '未确认（' + state + '）';
      }
    }

    if (!pending.length) {
      const lines = PRIVILEGES.map(target => notes[target.type] ? target.name + '：' + notes[target.type] : '').filter(Boolean);
      notify('无需领取', lines.join('\n') || '今日无可领取项目。', title);
      return;
    }

    let stopped = false;
    let skipped = '';
    for (let index = 0; index < pending.length; index++) {
      const target = pending[index];
      const result = await receivePrivilege(cookie, target.type);
      const rest = pending.slice(index + 1).map(item => item.name).join('、');
      if (result.kind === 'success' || result.kind === 'already') notes[target.type] = '已领取';
      else if (result.kind === 'busy') notes[target.type] = '未确认';
      else if (result.kind === 'auth') { notes[target.type] = '登录失效'; stopped = true; }
      else if (result.kind === 'csrf') { notes[target.type] = '校验失败'; stopped = true; }
      else if (result.kind === 'network') { notes[target.type] = '网络异常'; stopped = true; }
      else if (result.kind === 'http') { notes[target.type] = '请求失败（HTTP ' + result.status + '）'; stopped = true; }
      else if (result.kind === 'invalid') { notes[target.type] = '响应异常'; stopped = true; }
      else {
        const suffix = result.code == null ? '' : '（' + result.code + '）';
        notes[target.type] = '未确认' + suffix;
      }
      if (stopped) {
        if (rest) skipped = '已跳过：' + rest;
        break;
      }
    }
    const lines = PRIVILEGES.map(target => notes[target.type] ? target.name + '：' + notes[target.type] : '').filter(Boolean);
    if (skipped) lines.push(skipped);
    notify(stopped ? '部分未确认' : '领取完成', lines.join('\n'), title);
  }

  async function main() {
    if (MODE === 'home') return home();
    if (MODE === 'vip') return vip();
    notify('未指定有效任务', '请通过 SignInAuto.plugin 内的定时任务运行。', 'B站签到');
  }

  main().catch(() => {
    notify('执行异常', '结果未确认，请稍后重试。', 'B站签到');
  }).finally(done);
})();
