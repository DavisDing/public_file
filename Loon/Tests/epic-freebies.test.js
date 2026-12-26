'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const DIR = join(__dirname, '../Script/EpicFreebies');
const read = name => readFileSync(join(DIR, name), 'utf8');
const sources = {
  capture: read('cookie-epic.js'),
  claim: read('epic-free-games.js'),
};
const pluginRaw = readFileSync(join(__dirname, '../Plugin/EpicFreebies.plugin'), 'utf8');
const VERSION = '2026.12.26.1';
const plugin = pluginRaw.replace(/\?v=2026\.12\.26\.1/g, '');
const SESSION_KEY = 'loon.epic.session';
const CLAIMED_KEY = 'loon.epic.claimed.v1';
const LIST_URL = 'https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=zh-CN&country=CN&allowCountries=CN';
const TOKEN_URL = 'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token';
const VERIFY_URL = 'https://account-public-service-prod.ol.epicgames.com/account/api/oauth/verify';
const PURCHASE_PREFIX = 'https://orderprocessor-public-service-ecomprod01.ol.epicgames.com/orderprocessor/api/shared/accounts/';
const BASIC = 'Basic MzRhMDJjZjhmNDQxNGUyOWIxNTkyMTg3NmRhMzZmOWE6ZGFhZmJjY2M3Mzc3NDUwMzlkZmZlNTNkOTRmYzc2Y2Y=';
const ACCOUNT = '0123456789abcdef0123456789abcdef';
const ACCESS = 'PRIVATE_EPIC_ACCESS';
const REFRESH = 'PRIVATE_EPIC_REFRESH';
const NEW_ACCESS = 'PRIVATE_EPIC_NEW_ACCESS';
const NEW_REFRESH = 'PRIVATE_EPIC_NEW_REFRESH';
const CODE = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SECRETS = [ACCESS, REFRESH, NEW_ACCESS, NEW_REFRESH, CODE, 'PRIVATE_SERVER_DETAIL', 'PRIVATE_NETWORK_DETAIL'];

// 极简 Loon 运行时。测试只访问本地脱敏夹具，不联网，也不读取真实凭据。
async function run(service, options = {}) {
  const notifications = [];
  const calls = [];
  const logs = [];
  const store = Object.assign(Object.create(null), options.store || {});
  let doneCount = 0;
  const doneCalls = [];
  const handler = options.http || (() => ({ status: 500, body: '' }));
  function request(method, req) {
    calls.push({ method, options: req });
    const response = handler(method, req, calls.length, calls);
    return response || { error: 'PRIVATE_FIXTURE' };
  }
  const context = {
    $persistentStore: {
      read(key) { return store[key] || ''; },
      write(value, key) { if (options.failWrite) return false; store[key] = value; return true; },
    },
    $notification: {
      post(title, subtitle, message) {
        notifications.push({ title, subtitle, message, text: [title, subtitle, message].join('\n') });
      },
    },
    $httpClient: {
      get(req, callback) {
        const response = request('GET', req);
        callback(response.error || null,
          response.status ? { status: response.status, headers: response.headers || {} } : null, response.body || '');
      },
      post(req, callback) {
        const response = request('POST', req);
        callback(response.error || null,
          response.status ? { status: response.status, headers: response.headers || {} } : null, response.body || '');
      },
    },
    $done(...args) { doneCount++; doneCalls.push(args); },
    setTimeout(callback) { callback(); return 1; },
    clearTimeout() {},
    console: { log(...args) { logs.push(args.join(' ')); }, error(...args) { logs.push(args.join(' ')); } },
  };
  if (Object.prototype.hasOwnProperty.call(options, 'argument')) context.$argument = options.argument;
  if (Object.prototype.hasOwnProperty.call(options, 'response')) context.$response = options.response;
  runInNewContext(sources[service], context, { timeout: 1000 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(doneCount, 1, service + ' 必须且只能结束一次');
  if (service === 'capture') {
    assert.equal(doneCalls[0].length, 1, '采集脚本必须以对象调用 $done');
    assert.equal(typeof doneCalls[0][0], 'object');
    assert.notEqual(doneCalls[0][0], null);
    assert.equal(Object.keys(doneCalls[0][0]).length, 0, '采集脚本必须原样放行登录响应');
  } else {
    assert.equal(doneCalls[0].length, 0, 'Cron/Generic 脚本不得给 $done 传参');
  }
  const leaks = JSON.stringify(notifications) + '\n' + logs.join('\n');
  for (const secret of (options.secrets || []).concat(SECRETS)) {
    assert.ok(!leaks.includes(secret), '敏感夹具值泄漏到通知或日志：' + secret);
  }
  return { notifications, calls, logs, store, doneCalls };
}

function json(status, body) {
  return { status, body: typeof body === 'string' ? body : JSON.stringify(body) };
}

function text(result) {
  return result.notifications.map(item => item.text).join('\n');
}

function hoursFromNow(hours) {
  return new Date(Date.now() + hours * 3600000).toISOString();
}

function sessionObject(overrides = {}) {
  return Object.assign({
    accessToken: ACCESS,
    refreshToken: REFRESH,
    accountId: ACCOUNT,
    expiresAt: Date.now() + 3600000,
    capturedAt: Date.now() - 120000,
  }, overrides);
}

function storeWithSession(overrides = {}, extra = {}) {
  return Object.assign({ [SESSION_KEY]: JSON.stringify(sessionObject(overrides)) }, extra);
}

function activeOffer(id, title, overrides = {}) {
  return Object.assign({
    id,
    namespace: 'ns-' + id,
    title,
    isCodeRedemptionOnly: false,
    price: { totalPrice: { discountPrice: 0 } },
    promotions: {
      promotionalOffers: [{
        promotionalOffers: [{
          startDate: hoursFromNow(-2),
          endDate: hoursFromNow(4),
          discountSetting: { discountPercentage: 0 },
        }],
      }],
    },
  }, overrides);
}

function offerWindow(id, title, startHours, endHours) {
  const offer = activeOffer(id, title);
  offer.promotions.promotionalOffers[0].promotionalOffers[0].startDate = hoursFromNow(startHours);
  offer.promotions.promotionalOffers[0].promotionalOffers[0].endDate = hoursFromNow(endHours);
  return offer;
}

function freeResponse(elements) {
  return json(200, { data: { Catalog: { searchStore: { elements } } } });
}

function tokenReply(overrides = {}) {
  return json(200, Object.assign({
    access_token: NEW_ACCESS,
    refresh_token: NEW_REFRESH,
    expires_in: 7200,
    account_id: ACCOUNT,
    displayName: 'PRIVATE_DISPLAY_NAME',
  }, overrides));
}

function tokenRequestCount(result) {
  return result.calls.filter(call => call.options.url === TOKEN_URL).length;
}

function purchaseCalls(result) {
  return result.calls.filter(call => call.options.url.startsWith(PURCHASE_PREFIX));
}

test('插件只引用两个脚本，采集规则受开关控制，自动任务不受影响', () => {
  const base = 'https://raw.githubusercontent.com/DavisDing/public_file/main/Loon/Script/EpicFreebies/';
  const urls = Array.from(plugin.matchAll(/script\("([^"]+)"/g), match => match[1]);
  assert.deepEqual(new Set(urls), new Set([base + 'epic-free-games.js', base + 'cookie-epic.js']));
  assert.match(pluginRaw, /\?v=2026\.12\.26\.1/);
  assert.match(pluginRaw, /^#!desc = v2026\.12\.26\.1 /m);
  for (const source of Object.values(sources)) assert.match(source, /\/\/ 版本：2026\.12\.26\.1/);

  const lines = pluginRaw.split(/\r?\n/);
  const captures = lines.filter(line => line.startsWith('response if '));
  assert.equal(captures.length, 1);
  assert.ok(captures[0].includes('enable=${capture_enabled}'));
  assert.ok(captures[0].includes('requires_body=true'));
  assert.ok(captures[0].includes('/cookie-epic.js?v=' + VERSION));
  assert.ok(captures[0].includes('34a02cf8f4414e29b15921876da36f9a'));

  const crons = lines.filter(line => line.startsWith('cron '));
  assert.equal(crons.length, 1);
  assert.ok(crons[0].startsWith('cron "20 8,20 * * *"'));
  assert.ok(crons[0].includes('/epic-free-games.js?v=' + VERSION + '", "auto")'));
  assert.ok(!crons[0].includes('enable=${capture_enabled}'));

  const generics = lines.filter(line => line.startsWith('generic '));
  assert.equal(generics.length, 2);
  assert.ok(generics.some(line => line.includes('", "status")') && !line.includes('capture_enabled')));
  assert.ok(generics.some(line => !line.includes('", "status")') && !line.includes('capture_enabled')));
  assert.match(plugin, /\[Mitm\][\s\S]*hostname = www\.epicgames\.com\s*$/);
  assert.ok(plugin.includes('[Argument]'));
});

test('采集登录态：用授权码换取令牌，只保存必要的会话字段', async () => {
  const before = Date.now();
  const result = await run('capture', {
    response: { body: JSON.stringify({ authorizationCode: CODE, redirectUrl: 'https://localhost/launcher/authorized' }) },
    http: () => tokenReply({ access_token: ACCESS, refresh_token: REFRESH }),
  });
  assert.equal(result.calls.length, 1);
  const call = result.calls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.options.url, TOKEN_URL);
  assert.equal(call.options.headers.Authorization, BASIC);
  assert.equal(call.options.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(call.options.body, 'grant_type=authorization_code&code=' + CODE);
  const saved = JSON.parse(result.store[SESSION_KEY]);
  assert.deepEqual(Object.keys(saved).sort(), ['accessToken', 'accountId', 'capturedAt', 'expiresAt', 'refreshToken']);
  assert.equal(saved.accessToken, ACCESS);
  assert.equal(saved.refreshToken, REFRESH);
  assert.equal(saved.accountId, ACCOUNT);
  assert.ok(saved.capturedAt >= before && saved.capturedAt <= Date.now());
  assert.ok(saved.expiresAt >= before + 7200 * 1000 && saved.expiresAt <= Date.now() + 7200 * 1000);
  assert.equal(result.notifications.length, 1);
  assert.equal(result.notifications[0].subtitle, '登录态已保存');
  assert.ok(!JSON.stringify(result.store).includes('PRIVATE_DISPLAY_NAME'));
});

test('采集登录态：没有授权码或响应不是 JSON 时不请求令牌', async () => {
  for (const body of ['{"authorizationCode":null,"exchangeCode":null}', 'not-json', '{}']) {
    const result = await run('capture', { response: { body } });
    assert.equal(result.calls.length, 0);
    assert.equal(result.notifications[0].subtitle, '未获取到授权码');
    assert.equal(result.store[SESSION_KEY], undefined);
  }
});

test('采集登录态：换取失败、响应不完整或保存失败时不写入会话', async () => {
  const response = { body: JSON.stringify({ authorizationCode: CODE }) };
  const rejected = await run('capture', {
    response,
    http: () => json(400, { errorCode: 'invalid_grant', errorMessage: 'PRIVATE_SERVER_DETAIL' }),
  });
  assert.equal(rejected.calls.length, 1);
  assert.match(text(rejected), /HTTP 400/);
  assert.ok(!text(rejected).includes('PRIVATE_SERVER_DETAIL'));
  assert.equal(rejected.store[SESSION_KEY], undefined);

  const network = await run('capture', {
    response,
    http: () => ({ error: 'PRIVATE_NETWORK_DETAIL' }),
  });
  assert.match(text(network), /网络异常/);
  assert.equal(network.store[SESSION_KEY], undefined);

  const incomplete = await run('capture', {
    response,
    http: () => json(200, { access_token: ACCESS, account_id: ACCOUNT }),
  });
  assert.match(text(incomplete), /授权响应不完整/);
  assert.equal(incomplete.store[SESSION_KEY], undefined);

  const failedWrite = await run('capture', { response, http: () => tokenReply(), failWrite: true });
  assert.equal(failedWrite.notifications[0].subtitle, '登录态保存失败');
  assert.equal(failedWrite.store[SESSION_KEY], undefined);
});

test('免费列表：只领取当前 0 元且非仅兑换码的条目，按 offerId 去重并清洗标题', async () => {
  const elements = [
    activeOffer('a', '  Alpha\nGame\u0000  '),
    activeOffer('a', 'Duplicate Should Not Win'),
    activeOffer('b', 'Code Only', { isCodeRedemptionOnly: true }),
    activeOffer('c', 'Discount Ten', {
      promotions: {
        promotionalOffers: [{
          promotionalOffers: [{
            startDate: hoursFromNow(-2), endDate: hoursFromNow(4),
            discountSetting: { discountPercentage: 10 },
          }],
        }],
      },
    }),
    offerWindow('d', 'Expired', -5, -1),
    offerWindow('e', 'Upcoming', 1, 5),
    activeOffer('f', 'Paid', { price: { totalPrice: { discountPrice: 100 } } }),
  ];
  const result = await run('claim', {
    argument: 'auto',
    store: storeWithSession(),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse(elements);
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) return json(200, { orderId: 'fixture-order' });
      return { error: 'unexpected' };
    },
  });
  const purchases = purchaseCalls(result);
  assert.equal(purchases.length, 1);
  assert.equal(JSON.parse(purchases[0].options.body).lineOffers[0].offerId, 'a');
  assert.ok(text(result).includes('Alpha Game：已领取'));
  assert.ok(text(result).includes('Code Only：需手动领取（仅兑换码）'));
  assert.ok(text(result).includes('已领取 1 · 已拥有 0 · 需手动 1'));
  assert.ok(!text(result).includes('Duplicate Should Not Win'));
  assert.ok(!text(result).includes('\nAlpha\n'));
  const claimed = JSON.parse(result.store[CLAIMED_KEY]);
  assert.equal(claimed.accountId, ACCOUNT);
  assert.deepEqual(Object.keys(claimed.offers), ['a']);
});

test('领取成功：请求 quickPurchase 的正确路径、载荷与 Bearer，随后自动运行静默跳过', async () => {
  const first = await run('claim', {
    argument: 'auto',
    store: storeWithSession(),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'Alpha')]);
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) return json(200, { orderId: 'fixture-order' });
      return { error: 'unexpected' };
    },
  });
  const purchases = purchaseCalls(first);
  assert.equal(purchases.length, 1);
  const req = purchases[0].options;
  assert.equal(req.url, PURCHASE_PREFIX + ACCOUNT + '/orders/quickPurchase');
  assert.equal(req.headers.Authorization, 'Bearer ' + ACCESS);
  assert.equal(req.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(req.body), {
    salesChannel: 'Launcher-Windows',
    entitlementSource: 'EOS',
    returnSplitPaymentItems: false,
    lineOffers: [{ offerId: 'a', quantity: 1, namespace: 'ns-a' }],
  });
  assert.equal(first.notifications.length, 1);
  assert.equal(first.notifications[0].subtitle, '已领取 1 个');
  assert.ok(text(first).includes('Alpha：已领取'));

  const second = await run('claim', {
    argument: 'auto',
    store: first.store,
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'Alpha')]);
      return { error: 'must not claim twice' };
    },
  });
  assert.equal(second.calls.length, 1);
  assert.equal(second.notifications.length, 0);
  assert.match(second.logs.join('\n'), /本轮无需领取/);

  const manual = await run('claim', {
    argument: null,
    store: first.store,
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'Alpha')]);
      return { error: 'must not claim twice' };
    },
  });
  assert.equal(manual.calls.length, 1);
  assert.equal(manual.notifications.length, 1);
  assert.equal(manual.notifications[0].subtitle, '均已拥有');
  assert.ok(text(manual).includes('已领取（本机记录）'));
});

test('领取结果：已拥有、仅兑换码、验证码挑战与普通失败分别处理', async () => {
  const elements = [
    activeOffer('own', 'Owned Game'),
    activeOffer('flag', 'Flagged Code Only', { isCodeRedemptionOnly: true }),
    activeOffer('cap', 'Captcha Game'),
    activeOffer('bad', 'Bad Offer'),
  ];
  const result = await run('claim', {
    argument: null,
    store: storeWithSession(),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse(elements);
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) {
        const offerId = JSON.parse(req.body).lineOffers[0].offerId;
        if (offerId === 'own') return json(409, { errorCode: 'errors.com.epicgames.purchase.already_owned' });
        if (offerId === 'cap') return json(400, { errorCode: 'errors.com.epicgames.purchase.purchase.captcha.challenge' });
        if (offerId === 'bad') return json(400, { errorCode: 'errors.com.epicgames.orderprocessor.invalid_offer', errorMessage: 'PRIVATE_SERVER_DETAIL' });
      }
      return { error: 'unexpected' };
    },
  });
  const purchases = purchaseCalls(result);
  assert.deepEqual(purchases.map(call => JSON.parse(call.options.body).lineOffers[0].offerId), ['own', 'cap', 'bad']);
  assert.ok(text(result).includes('Owned Game：已拥有'));
  assert.ok(text(result).includes('Flagged Code Only：需手动领取（仅兑换码）'));
  assert.ok(text(result).includes('Captcha Game：需手动领取（需网页确认）'));
  assert.ok(text(result).includes('Bad Offer：领取失败（HTTP 400）'));
  assert.ok(text(result).includes('已领取 0 · 已拥有 1 · 需手动 2 · 未确认 1'));
  assert.ok(!text(result).includes('PRIVATE_SERVER_DETAIL'));
  assert.equal(result.notifications[0].subtitle, '领取未确认');
  const cached = JSON.parse(result.store[CLAIMED_KEY]);
  assert.deepEqual(Object.keys(cached.offers), ['own']);
});

test('写操作网络异常：不重试并停止后续领取，所有未完成条目只报未确认', async () => {
  const result = await run('claim', {
    argument: 'auto',
    store: storeWithSession(),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) {
        return freeResponse([activeOffer('a', 'First'), activeOffer('b', 'Second'), activeOffer('c', 'Third')]);
      }
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) return { error: 'PRIVATE_NETWORK_DETAIL' };
      return { error: 'unexpected' };
    },
  });
  assert.equal(result.calls.length, 2, '列表 1 次 + 首个领取 1 次，不得重试');
  assert.equal(purchaseCalls(result).length, 1);
  assert.equal(result.notifications[0].subtitle, '领取未确认');
  assert.ok(text(result).includes('First：未确认（网络异常）'));
  assert.ok(text(result).includes('Second：未确认（前项异常后停止）'));
  assert.ok(text(result).includes('Third：未确认（前项异常后停止）'));
  assert.ok(text(result).includes('未确认 3'));
  assert.equal(result.store[CLAIMED_KEY], undefined);
});

test('写操作 5xx：不重试、不继续下一项，也不报成功', async () => {
  const result = await run('claim', {
    store: storeWithSession(),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'First'), activeOffer('b', 'Second')]);
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) return json(503, { errorCode: 'unavailable' });
      return { error: 'unexpected' };
    },
  });
  assert.equal(result.calls.length, 2);
  assert.equal(purchaseCalls(result).length, 1);
  assert.ok(text(result).includes('First：未确认（HTTP 503）'));
  assert.ok(text(result).includes('Second：未确认（前项异常后停止）'));
  assert.ok(!text(result).includes('已领取 1'));
});

test('免费列表只读查询：瞬时失败最多重试一次，再失败固定提示且不领取', async () => {
  let listCalls = 0;
  const recovered = await run('claim', {
    store: storeWithSession(),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) {
        listCalls++;
        return listCalls === 1 ? json(503, { error: 'temporary' }) : freeResponse([activeOffer('a', 'Alpha')]);
      }
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) return json(200, {});
      return { error: 'unexpected' };
    },
  });
  assert.equal(listCalls, 2);
  assert.equal(purchaseCalls(recovered).length, 1);
  assert.equal(recovered.notifications[0].subtitle, '已领取 1 个');

  const failed = await run('claim', {
    store: storeWithSession(),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return json(500, 'PRIVATE_SERVER_DETAIL');
      return { error: 'must not claim' };
    },
  });
  assert.equal(failed.calls.length, 2);
  assert.equal(purchaseCalls(failed).length, 0);
  assert.match(text(failed), /检查失败/);
  assert.match(text(failed), /HTTP 500/);

  const network = await run('claim', {
    store: storeWithSession(),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return { error: 'PRIVATE_NETWORK_DETAIL' };
      return { error: 'must not claim' };
    },
  });
  assert.equal(network.calls.length, 2);
  assert.match(text(network), /网络异常/);
});

test('访问令牌临期或过期：先刷新并保存轮换后的令牌，再领取', async () => {
  const oldCapturedAt = Date.now() - 3600000;
  const result = await run('claim', {
    store: storeWithSession({ expiresAt: Date.now() - 1000, capturedAt: oldCapturedAt }),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'Alpha')]);
      if (method === 'POST' && req.url === TOKEN_URL) return tokenReply();
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) return json(200, { orderId: 'fixture-order' });
      return { error: 'unexpected' };
    },
  });
  assert.deepEqual(result.calls.map(call => call.options.url), [LIST_URL, TOKEN_URL, PURCHASE_PREFIX + ACCOUNT + '/orders/quickPurchase']);
  const refreshReq = result.calls[1].options;
  assert.equal(refreshReq.headers.Authorization, BASIC);
  assert.equal(refreshReq.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(refreshReq.body, 'grant_type=refresh_token&refresh_token=' + REFRESH);
  assert.equal(purchaseCalls(result)[0].options.headers.Authorization, 'Bearer ' + NEW_ACCESS);
  const saved = JSON.parse(result.store[SESSION_KEY]);
  assert.equal(saved.accessToken, NEW_ACCESS);
  assert.equal(saved.refreshToken, NEW_REFRESH);
  assert.equal(saved.accountId, ACCOUNT);
  assert.equal(saved.capturedAt, oldCapturedAt);
  assert.ok(saved.expiresAt > Date.now() + 7000 * 1000);
  assert.equal(result.notifications[0].subtitle, '已领取 1 个');
});

test('刷新令牌失败：不领取、保留旧会话并给出固定原因', async () => {
  const initial = storeWithSession({ expiresAt: Date.now() - 1000 });
  const rejected = await run('claim', {
    store: initial,
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'Alpha')]);
      if (method === 'POST' && req.url === TOKEN_URL) return json(400, { errorCode: 'invalid_grant', errorMessage: 'PRIVATE_SERVER_DETAIL' });
      return { error: 'must not claim' };
    },
  });
  assert.equal(rejected.calls.length, 2);
  assert.equal(purchaseCalls(rejected).length, 0);
  assert.equal(rejected.store[SESSION_KEY], initial[SESSION_KEY]);
  assert.match(text(rejected), /重新采集/);
  assert.equal(rejected.notifications[0].subtitle, '领取未确认');

  const network = await run('claim', {
    store: initial,
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'Alpha')]);
      if (method === 'POST' && req.url === TOKEN_URL) return { error: 'PRIVATE_NETWORK_DETAIL' };
      return { error: 'must not claim' };
    },
  });
  assert.equal(network.calls.length, 2, '令牌刷新不得自动重试');
  assert.equal(tokenRequestCount(network), 1);
  assert.match(text(network), /刷新授权网络异常/);
  assert.equal(network.store[SESSION_KEY], initial[SESSION_KEY]);

  const failedWrite = await run('claim', {
    store: initial,
    failWrite: true,
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'Alpha')]);
      if (method === 'POST' && req.url === TOKEN_URL) return tokenReply();
      return { error: 'must not claim' };
    },
  });
  assert.equal(failedWrite.calls.length, 2);
  assert.equal(purchaseCalls(failedWrite).length, 0);
  assert.equal(failedWrite.store[SESSION_KEY], initial[SESSION_KEY]);
  assert.match(text(failedWrite), /新授权保存失败/);
});

test('领取遇到 401：刷新一次后重试同一项，成功后继续流程', async () => {
  let attempts = 0;
  const result = await run('claim', {
    store: storeWithSession(),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'Alpha')]);
      if (method === 'POST' && req.url === TOKEN_URL) return tokenReply();
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) {
        attempts++;
        return attempts === 1 ? json(401, { errorCode: 'invalid_token' }) : json(200, { orderId: 'fixture-order' });
      }
      return { error: 'unexpected' };
    },
  });
  assert.equal(attempts, 2);
  assert.equal(tokenRequestCount(result), 1);
  assert.equal(result.notifications[0].subtitle, '已领取 1 个');
  assert.equal(purchaseCalls(result)[1].options.headers.Authorization, 'Bearer ' + NEW_ACCESS);
});

test('领取刷新后仍 401：只刷新一次，不重试后续条目', async () => {
  const result = await run('claim', {
    store: storeWithSession(),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'Alpha'), activeOffer('b', 'Beta')]);
      if (method === 'POST' && req.url === TOKEN_URL) return tokenReply();
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) return json(401, { errorCode: 'invalid_token' });
      return { error: 'unexpected' };
    },
  });
  assert.equal(tokenRequestCount(result), 1);
  assert.equal(purchaseCalls(result).length, 2);
  assert.equal(result.notifications[0].subtitle, '领取未确认');
  assert.ok(text(result).includes('Alpha：未确认（登录态失效）'));
  assert.ok(text(result).includes('Beta：未确认（前项异常后停止）'));
});

test('状态查询：只读验证，区分有效、已过期和暂时无法判断', async () => {
  const initial = storeWithSession();
  const valid = await run('claim', {
    argument: 'status',
    store: initial,
    http: () => json(200, { active: true, account_id: ACCOUNT }),
  });
  assert.equal(valid.calls.length, 1);
  assert.equal(valid.calls[0].method, 'GET');
  assert.equal(valid.calls[0].options.url, VERIFY_URL);
  assert.equal(valid.calls[0].options.headers.Authorization, 'Bearer ' + ACCESS);
  assert.equal(valid.notifications[0].title, 'Epic 登录态');
  assert.equal(valid.notifications[0].subtitle, '有效');
  assert.match(text(valid), /采集于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  assert.equal(valid.store[SESSION_KEY], initial[SESSION_KEY]);
  assert.equal(tokenRequestCount(valid), 0);

  const expired = await run('claim', {
    argument: 'status',
    store: initial,
    http: () => json(401, { errorCode: 'invalid_token' }),
  });
  assert.equal(expired.notifications[0].subtitle, '已过期');
  assert.match(text(expired), /自动领取时会尝试用刷新令牌续期/);
  assert.equal(expired.store[SESSION_KEY], initial[SESSION_KEY]);

  const unknown = await run('claim', {
    argument: 'status',
    store: initial,
    http: () => json(503, { errorMessage: 'PRIVATE_SERVER_DETAIL' }),
  });
  assert.equal(unknown.calls.length, 2, '只读验证最多重试一次');
  assert.equal(unknown.notifications[0].subtitle, '暂时无法判断');
  assert.equal(tokenRequestCount(unknown), 0);
  assert.equal(unknown.store[SESSION_KEY], initial[SESSION_KEY]);
});

test('未登录、无免费游戏与缺少会话时按预期提示或静默', async () => {
  const notLoggedIn = await run('claim', { argument: 'auto' });
  assert.equal(notLoggedIn.calls.length, 0);
  assert.equal(notLoggedIn.notifications[0].subtitle, '尚未登录');

  const noSessionStatus = await run('claim', { argument: 'status' });
  assert.equal(noSessionStatus.calls.length, 0);
  assert.equal(noSessionStatus.notifications[0].title, 'Epic 登录态');
  assert.equal(noSessionStatus.notifications[0].subtitle, '未保存');

  const manualEmpty = await run('claim', {
    argument: null,
    store: storeWithSession(),
    http: () => freeResponse([]),
  });
  assert.equal(manualEmpty.calls.length, 1);
  assert.equal(manualEmpty.notifications[0].subtitle, '暂无免费游戏');

  const autoEmpty = await run('claim', {
    argument: 'auto',
    store: storeWithSession(),
    http: () => freeResponse([]),
  });
  assert.equal(autoEmpty.calls.length, 1);
  assert.equal(autoEmpty.notifications.length, 0);
  assert.match(autoEmpty.logs.join('\n'), /暂无免费游戏/);
});

test('已记录领取按账号隔离，过期记录会被清理，换账号会重新领取', async () => {
  const oldAt = Date.now() - 31 * 24 * 3600000;
  const otherAccountCache = JSON.stringify({ accountId: 'another-account', offers: { a: Date.now() } });
  const switched = await run('claim', {
    argument: 'auto',
    store: storeWithSession({}, { [CLAIMED_KEY]: otherAccountCache }),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'Alpha')]);
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) return json(200, {});
      return { error: 'unexpected' };
    },
  });
  assert.equal(purchaseCalls(switched).length, 1);
  assert.equal(JSON.parse(switched.store[CLAIMED_KEY]).accountId, ACCOUNT);

  const staleCache = JSON.stringify({ accountId: ACCOUNT, offers: { a: oldAt } });
  const stale = await run('claim', {
    argument: 'auto',
    store: storeWithSession({}, { [CLAIMED_KEY]: staleCache }),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse([activeOffer('a', 'Alpha')]);
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) return json(200, {});
      return { error: 'unexpected' };
    },
  });
  assert.equal(purchaseCalls(stale).length, 1);
  assert.ok(JSON.parse(stale.store[CLAIMED_KEY]).offers.a > Date.now() - 10000);
});

test('标题清洗与列表上限：不注入换行，最多列六项并注明余下数量', async () => {
  const elements = Array.from({ length: 8 }, (_, index) => activeOffer(
    'g' + index,
    index === 0 ? 'Line\nBreak\u0000Title ' + 'X'.repeat(80) : 'Game ' + index,
  ));
  const result = await run('claim', {
    argument: 'auto',
    store: storeWithSession(),
    http(method, req) {
      if (method === 'GET' && req.url === LIST_URL) return freeResponse(elements);
      if (method === 'POST' && req.url.startsWith(PURCHASE_PREFIX)) return json(200, {});
      return { error: 'unexpected' };
    },
  });
  const body = result.notifications[0].message;
  assert.equal(purchaseCalls(result).length, 8);
  assert.ok(body.includes('Line Break Title'));
  assert.ok(body.includes('…'));
  assert.ok(!body.includes('\nBreak'));
  assert.ok(body.includes('另有 2 个未列出'));
  const detailLines = body.split('\n').slice(1).filter(line => !line.startsWith('另有'));
  assert.equal(detailLines.length, 6);
  for (const line of detailLines) {
    const title = line.split('：')[0];
    assert.ok(title.length <= 48, '标题不应超过 48 个字符');
  }
});

test('静态约束：领取脚本不读取请求响应，采集脚本不读本机会话，通知/日志不直接输出凭据或响应体', () => {
  assert.doesNotMatch(sources.capture, /\$persistentStore\.read|\$request\b|\$argument\b/);
  assert.doesNotMatch(sources.claim, /\$response\b|\$request\b/);
  const all = Object.values(sources).join('\n');
  assert.doesNotMatch(all, /\$notification\.post\([^\n]*(?:accessToken|refreshToken|access_token|refresh_token|authorizationCode|Authorization)/);
  assert.doesNotMatch(sources.claim, /console\.(?:log|error)\([^)]*\.body/);
  assert.doesNotMatch(sources.capture, /console\.(?:log|error)\([^)]*\.body/);
  assert.match(sources.capture, /finally\(\(\) => \{[\s\S]*\$done\(\{\}\)[\s\S]*\}\);/);
});
