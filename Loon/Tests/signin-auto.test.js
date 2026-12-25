'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const crypto = require('node:crypto');

const AUTO = join(__dirname, '../Script/SignIn');
const read = name => readFileSync(join(AUTO, name), 'utf8');
const pluginRaw = readFileSync(join(__dirname, '../Plugin/SignInAuto.plugin'), 'utf8');
const plugin = pluginRaw.replace(/\?v=2026\.12\.25\.2/g, '');
const sources = {
  bilibili: read('bilibili.js'),
  ithome: read('ithome.js'),
  baidupan: read('baidupan.js'),
  aliyundrive: read('aliyundrive.js'),
  pinduoduo: read('pinduoduo.js'),
  loginStatus: read('login-status.js'),
};
const cookieSources = {
  bilibili: read('cookie-bilibili.js'),
  ithome: read('cookie-ithome.js'),
  baidupan: read('cookie-baidupan.js'),
  aliyundrive: read('cookie-aliyundrive.js'),
  pinduoduo: read('cookie-pinduoduo.js'),
};
const BILI_COOKIE_KEY = 'loon.signin.bili.cookie';
const ITHOME_HASH_KEY = 'senku_ithome_userHash';
const BAIDU_COOKIE_KEY = 'loon.signin.baidu.cookie';
const ALI_REFRESH_KEY = 'loon.signin.ali.refreshToken';
const PDD_SESSION_KEY = 'loon.signin.pdd.session';

// 极简 Loon 运行时。测试只提供脱敏响应，不访问网络，也不保存测试值。
async function run(service, options = {}) {
  const notifications = [];
  const calls = [];
  const logs = [];
  const store = Object.assign(Object.create(null), options.store || {});
  let doneCount = 0;
  const doneCalls = [];
  const handler = options.handler || (() => ({ status: 500, body: '' }));
  function request(method, req) {
    calls.push({ method, options: req });
    const response = options.http
      ? options.http(method, req, calls)
      : handler(method, req, calls);
    return response || { error: 'PRIVATE_FIXTURE' };
  }
  const context = {
    $argument: options.argument,
    $persistentStore: {
      read(key) { return store[key] || ''; },
      write(value, key) { if (options.failWrite) return false; store[key] = value; return true; },
    },
    $notification: {
      post(title, subtitle, message) {
        notifications.push({ title, subtitle, message, text: [title, subtitle, message].join('\n') });
        if (options.throwNotification) throw Error('fixture');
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
  if (Object.prototype.hasOwnProperty.call(options, 'request')) context.$request = options.request;
  if (Object.prototype.hasOwnProperty.call(options, 'response')) context.$response = options.response;
  if (typeof options.onBiliCrypto === 'function') {
    context.__BILI_SIGNIN_TEST__ = { capture: options.onBiliCrypto };
  }
  runInNewContext((options.cookie ? cookieSources : sources)[service], context, { timeout: 500 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(doneCount, 1, service + ' must finish exactly once');
  if (options.cookie) {
    assert.equal(doneCalls[0].length, 1, 'HTTP capture must pass an object to $done');
    assert.notEqual(doneCalls[0][0], null);
    assert.equal(typeof doneCalls[0][0], 'object');
    assert.equal(Object.keys(doneCalls[0][0]).length, 0, 'HTTP capture must leave the original request/response unchanged');
  } else {
    assert.equal(doneCalls[0].length, 0, 'Cron task must call $done() without arguments');
  }
  const leaks = JSON.stringify(notifications) + '\n' + logs.join('\n');
  for (const secret of options.secrets || []) {
    assert.ok(!leaks.includes(secret), 'credential-like fixture leaked to notification or log');
  }
  return { notifications, calls, logs, store, doneCount, doneCalls, context };
}

function json(status, body) {
  return { status, body: typeof body === 'string' ? body : JSON.stringify(body) };
}

function lastText(result) {
  return result.notifications.map(item => item.text).join('\n');
}

function biliStore(cookie = 'SESSDATA=sess; bili_jct=jct; DedeUserID=42') {
  return { [BILI_COOKIE_KEY]: cookie };
}

function biliRefreshStore(cookie = 'SESSDATA=PRIVATE_BILI_OLD_SESS; bili_jct=PRIVATE_BILI_OLD_JCT; DedeUserID=42; buvid3=PRIVATE_BILI_OLD_B3; ac_time_value=PRIVATE_BILI_OLD_RT') {
  return { [BILI_COOKIE_KEY]: cookie };
}

function biliRefreshExchange(options = {}) {
  const counts = { info: 0, correspond: 0, refresh: 0, confirm: 0, reward: 0 };
  const seen = { correspondPaths: [], refreshBody: '', confirmBody: '', rewardCookies: [] };
  function http(method, req) {
    const url = req.url;
    if (url.startsWith('https://passport.bilibili.com/x/passport-login/web/cookie/info')) {
      counts.info++;
      if (options.info) return options.info(counts.info, req);
      return json(200, { code: 0, data: { refresh: true } });
    }
    if (url.startsWith('https://www.bilibili.com/correspond/1/')) {
      counts.correspond++;
      seen.correspondPaths.push(url);
      if (options.correspond) return options.correspond(counts.correspond, req);
      return json(200, '<html><body><div id="1-name">PRIVATE_BILI_REFRESH_CSRF</div></body></html>');
    }
    if (url === 'https://passport.bilibili.com/x/passport-login/web/cookie/refresh') {
      counts.refresh++;
      seen.refreshBody = req.body;
      if (options.refresh) return options.refresh(counts.refresh, req);
      return {
        status: 200,
        headers: { 'set-cookie': [
          'SESSDATA=PRIVATE_BILI_NEW_SESS; Path=/; Domain=.bilibili.com; HttpOnly',
          'bili_jct=PRIVATE_BILI_NEW_JCT; Path=/; Domain=.bilibili.com',
          'DedeUserID=42; Path=/',
          'DedeUserID__ckMd5=PRIVATE_BILI_NEW_CK; Path=/',
        ] },
        body: JSON.stringify({ code: 0, data: { refresh_token: 'PRIVATE_BILI_NEW_RT' } }),
      };
    }
    if (url === 'https://passport.bilibili.com/x/passport-login/web/confirm/refresh') {
      counts.confirm++;
      seen.confirmBody = req.body;
      if (options.confirm) return options.confirm(counts.confirm, req);
      return json(200, { code: 0, data: null });
    }
    if (url.endsWith('/x/member/web/exp/reward')) {
      counts.reward++;
      seen.rewardCookies.push(req.headers.Cookie);
      if (options.reward) return options.reward(counts.reward, req);
      return json(200, { code: 0, data: { login: true } });
    }
    if (options.other) return options.other(method, req, counts);
    throw new Error('unexpected request ' + url);
  }
  return { http, counts, seen };
}

const BILI_REFRESH_SECRETS = [
  'PRIVATE_BILI_OLD_SESS', 'PRIVATE_BILI_OLD_JCT', 'PRIVATE_BILI_OLD_RT', 'PRIVATE_BILI_OLD_B3',
  'PRIVATE_BILI_REFRESH_CSRF', 'PRIVATE_BILI_NEW_SESS', 'PRIVATE_BILI_NEW_JCT', 'PRIVATE_BILI_NEW_RT',
  'PRIVATE_BILI_NEW_CK',
];

function pddStore(overrides = {}) {
  const state = Object.assign({
    token: 'PRIVATE_PDD_TOKEN',
    uid: '42',
    cookies: {
      pdd_user_id: '42',
      pdd_user_uin: 'PRIVATE_PDD_UIN',
      PDDAccessToken: 'PRIVATE_PDD_TOKEN',
      pdd_vds: 'PRIVATE_PDD_VDS',
    },
    antiToken: 'PRIVATE_PDD_ANTI_TOKEN_1234567890',
    etag: '"etag-1"',
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148',
    pageUrl: 'https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing',
  }, overrides);
  return { [PDD_SESSION_KEY]: JSON.stringify(state) };
}

function pddIndex(status, options = {}) {
  return {
    success: true,
    result: {
      point: options.point === undefined ? 100 : options.point,
      signIn: {
        signInStatus: options.days === undefined ? 3 : options.days,
        signBtnStatus: options.button === undefined ? (status === 1 ? 1 : 0) : options.button,
        sevenSignItemList: [{ todayItem: true, status, isDraw: options.isDraw === true }],
      },
    },
  };
}

function loginStatusStore(overrides = {}) {
  return Object.assign({
    [BILI_COOKIE_KEY]: 'SESSDATA=PRIVATE_BILI_SESS; bili_jct=PRIVATE_BILI_JCT',
    [ITHOME_HASH_KEY]: 'PRIVATE_ITHOME_HASH',
    [BAIDU_COOKIE_KEY]: 'PRIVATE_BAIDU_BDUSS',
    [ALI_REFRESH_KEY]: 'PRIVATE_ALI_RT',
  }, pddStore(), overrides);
}

test('插件的 12 处 Raw 引用与 Script/SignIn 下的脚本一一核对', () => {
  const base = 'https://raw.githubusercontent.com/DavisDing/public_file/main/Loon/Script/SignIn/';
  const urls = Array.from(plugin.matchAll(/script\("([^"]+)"/g), match => match[1]);
  const files = readdirSync(AUTO).filter(name => name.endsWith('.js'));
  assert.equal(urls.length, 12);
  assert.equal(files.length, 11);
  assert.deepEqual(new Set(urls), new Set(files.map(name => base + name)));
});

test('单插件含六条签到任务、五条受采集开关控制的窄 URL 规则，并声明 Argument 与 MITM', () => {
  assert.match(plugin, /^#!desc = v2026\.12\.25\.2 /m);
  assert.equal((pluginRaw.match(/\?v=2026\.12\.25\.2/g) || []).length, 12);
  const crons = plugin.split(/\r?\n/).filter(line => line.startsWith('cron '));
  assert.equal(crons.length, 6);
  const expected = [
    ['0 8 * * *', 'bilibili.js', 'home', 'B站主站每日登录'],
    ['4 8 1,15 * *', 'bilibili.js', 'vip', 'B站大会员特权领取'],
    ['6 8 * * *', 'ithome.js', 'signin', 'IT之家签到'],
    ['8 8 * * *', 'baidupan.js', 'signin', '百度网盘会员成长值及积分签到'],
    ['10 8 * * *', 'aliyundrive.js', 'signin', '阿里云盘签到'],
    ['12 8 * * *', 'pinduoduo.js', 'signin', '拼多多签到'],
  ];
  for (const [expression, file, argument, tag] of expected) {
    const line = crons.find(item => item.includes('cron "' + expression + '"'));
    assert.ok(line, 'missing cron ' + expression);
    assert.match(line, new RegExp('script\\("https://raw\\.githubusercontent\\.com/DavisDing/public_file/main/Loon/Script/SignIn/' + file + '", "' + argument + '"\\)'));
    assert.ok(line.includes('with tag="' + tag + '"'));
    assert.ok(!line.includes('enable=${capture_enabled}'), '签到任务不应受采集开关控制');
    assert.ok(sources[file.replace('.js', '')].includes("'" + argument + "'"));
  }
  assert.ok(!crons.some(line => line.includes('"live"')), '已下线的直播签到不应再安排定时任务');
  assert.doesNotMatch(sources.bilibili, /DoSign|直播签到|function live\(|MODE === 'live'/);
  const captures = plugin.split(/\r?\n/).filter(line => line.startsWith('request if ') || line.startsWith('response if '));
  assert.equal(captures.length, 5);
  for (const line of captures) {
    assert.ok(line.includes('enable=${capture_enabled}'), '采集规则必须受采集开关控制');
  }
  assert.ok(captures.some(line => line.startsWith('request if ') && line.includes('/cookie-bilibili.js")')));
  assert.ok(captures.some(line => line.startsWith('request if ') && line.includes('/cookie-ithome.js")')));
  assert.ok(captures.some(line => line.startsWith('request if ') && line.includes('/cookie-baidupan.js")')));
  assert.ok(captures.some(line => line.startsWith('response if ') && line.includes('/cookie-aliyundrive.js")') && line.includes('requires_body=true')));
  assert.ok(captures.some(line => line.startsWith('request if ') && line.includes('/cookie-pinduoduo.js")')));
  assert.match(plugin, /\[Argument\][\s\S]*capture_enabled = switch,false,type=boolean/);
  assert.match(plugin, /check_auto_refresh = switch,false,type=boolean/);
  const generics = plugin.split(/\r?\n/).filter(line => line.startsWith('generic '));
  assert.equal(generics.length, 1);
  assert.ok(generics[0].includes('/login-status.js", {${check_auto_refresh}})'));
  assert.ok(generics[0].includes('tag="查看登录态获取状态"'));
  assert.match(sources.loginStatus, /登录态获取状态/);
  for (const file of ['bilibili', 'ithome', 'baidupan', 'aliyundrive', 'pinduoduo']) {
    assert.doesNotMatch(sources[file], /MODE === 'capture'|function capture\(/);
    assert.doesNotMatch(sources[file], /\$request|\$response/, '签到脚本不应读取或改写 HTTP 请求/响应');
    assert.match(cookieSources[file], /\$done\(\{\}\)/, '采集脚本必须原样放行');
    assert.doesNotMatch(cookieSources[file], /\$httpClient|\$argument|\bMODE\b/, '采集脚本只处理已命中的官方请求');
  }
  assert.match(plugin, /\[Mitm\][\s\S]*hostname = api\.bilibili\.com, napi\.ithome\.com, pan\.baidu\.com, auth\.alipan\.com, auth\.aliyundrive\.com, m\.pinduoduo\.net, api\.pinduoduo\.com, mobile\.yangkeduo\.com/);
  assert.match(plugin, /api\\\.bilibili\\\.com\\\/x\\\/web-interface\\\/nav/);
  assert.match(plugin, /pan\\\.baidu\\\.com\\\/\(\?:api\\\/user\\\/getinfo\|rest\\\/2\\\.0\\\/xpan\\\/nas\|rest\\\/2\\\.0\\\/membership\\\/user\)/);
  assert.match(plugin, /pinduoduo\\\.net|pinduoduo\\\.com/);
});

test('自动签到脚本头部包含可核对的版本与修改时间', () => {
  const all = [...Object.values(sources), ...Object.values(cookieSources)];
  assert.equal(all.length, 11);
  for (const source of all) {
    assert.match(source, /^\/\/ 版本：2026\.12\.25\.2\n\/\/ 修改时间：2026-12-25 15:41 \+08:00/);
  }
});

test('实现不包含非目标动作、凭据回显或组队入口', () => {
  assert.doesNotMatch(sources.bilibili, /like\(|share\(|sendMsg\(|getMedalList\(|fansMedal|coin\/add|share\/add/);
  assert.doesNotMatch(sources.baidupan, /getdailyquestion|answerquestion|taskcenter|suppsignin/i);
  assert.doesNotMatch(sources.aliyundrive, /sign_in_team|joinTeam/i);
  assert.match(sources.aliyundrive, /sign_in_reward/);
  assert.match(sources.aliyundrive, /sign_in_task_reward/);
  assert.doesNotMatch(sources.pinduoduo, /special-sale-coupon|light-up|is_draw\s*:\s*true/);
  assert.doesNotMatch([...Object.values(sources), ...Object.values(cookieSources)].join('\n'), /\$notification\.post\([^\n]*(?:cookie|token|password)|console\.(?:log|error)\([^)]*(?:cookie|token|password|\$request|\$response|\.body|headers)/i);
});

test('B站登录态采集只保留白名单字段，失败不覆盖，重复采集不刷通知', async () => {
  const cookie = 'foo=drop; SESSDATA=sess; bili_jct=jct; DedeUserID=42; STOKEN=drop; buvid3=b3; ac_time_value=PRIVATE_BILI_CAPTURE_RT';
  const first = await run('bilibili', {
    cookie: true, request: { headers: { cookie } },
    secrets: ['SESSDATA=sess', 'bili_jct=jct', 'STOKEN=drop', 'PRIVATE_BILI_CAPTURE_RT'],
  });
  assert.equal(first.store[BILI_COOKIE_KEY],
    'SESSDATA=sess; bili_jct=jct; DedeUserID=42; buvid3=b3; ac_time_value=PRIVATE_BILI_CAPTURE_RT');
  assert.match(first.store['loon.signin.capturedAt.bilibili'], /^\d+$/);
  assert.equal(first.notifications[0].subtitle, '登录态已保存');
  assert.equal(first.calls.length, 0);
  const second = await run('bilibili', {
    cookie: true, store: first.store, request: { headers: { Cookie: cookie } }, secrets: ['STOKEN=drop'],
  });
  assert.equal(second.notifications.length, 0);
  assert.equal(second.store['loon.signin.capturedAt.bilibili'], first.store['loon.signin.capturedAt.bilibili']);
  const failed = await run('bilibili', {
    cookie: true, store: { [BILI_COOKIE_KEY]: 'SESSDATA=keep; bili_jct=keep' },
    request: { headers: { Cookie: 'SESSDATA=PRIVATE_FIXTURE; foo=bar' } }, secrets: ['PRIVATE_FIXTURE'],
  });
  assert.equal(failed.store[BILI_COOKIE_KEY], 'SESSDATA=keep; bili_jct=keep');
  assert.equal(failed.store['loon.signin.capturedAt.bilibili'], undefined);
  assert.match(lastText(failed), /失败/);
  assert.equal(failed.calls.length, 0);

  const writeFailed = await run('bilibili', {
    cookie: true, request: { headers: { Cookie: cookie } }, failWrite: true,
    secrets: ['SESSDATA=sess', 'STOKEN=drop'],
  });
  assert.equal(writeFailed.store[BILI_COOKIE_KEY], undefined);
  assert.match(lastText(writeFailed), /登录态保存失败/);
});

test('登录态状态入口显示采集时间并联网检查有效性，无凭据时不请求', async () => {
  const capturedAt = new Date(2026, 11, 23, 16, 20).getTime();
  const result = await run('loginStatus', {
    argument: { check_auto_refresh: false },
    store: {
      [BILI_COOKIE_KEY]: 'SESSDATA=PRIVATE_SESS; bili_jct=PRIVATE_JCT',
      [ITHOME_HASH_KEY]: 'PRIVATE_HASH',
      'loon.signin.capturedAt.bilibili': String(capturedAt),
    },
    secrets: ['PRIVATE_SESS', 'PRIVATE_JCT', 'PRIVATE_HASH'],
    http: (_method, req) => {
      if (req.url.includes('api.bilibili.com/x/member/web/exp/reward')) return json(200, { code: 0, data: { login: true } });
      if (req.url.includes('napi.ithome.com/api/usersign/getsigninfo')) return json(200, { cdays: 1, mdays: 2, totalcoin: 3 });
      throw new Error('unexpected request');
    },
  });
  assert.equal(result.calls.length, 2);
  const text = lastText(result);
  assert.match(text, /2 有效 · 0 失效/);
  assert.match(text, /B站：有效 · 采集于 2026-12-23 16:20/);
  assert.match(text, /IT之家：有效 · 采集时间未知/);
  assert.match(text, /百度网盘：未保存/);
  assert.match(text, /阿里云盘：未保存/);
  assert.match(text, /拼多多：未保存/);
  assert.match(text, /v2026\.12\.25\.2/);

  const empty = await run('loginStatus', {
    argument: { check_auto_refresh: false },
    http: () => { throw new Error('missing credentials must not request'); },
  });
  assert.equal(empty.calls.length, 0);
  assert.match(lastText(empty), /0 有效 · 0 失效/);
  assert.equal((lastText(empty).match(/未保存/g) || []).length, 5);

  const legacyAli = await run('loginStatus', {
    argument: { check_auto_refresh: false },
    store: { lkAliYunPanRefreshTokenKey: 'PRIVATE_OLD_TOKEN' },
    secrets: ['PRIVATE_OLD_TOKEN'],
  });
  assert.equal(legacyAli.calls.length, 0);
  assert.match(lastText(legacyAli), /0 有效 · 0 失效/);
  assert.match(lastText(legacyAli), /阿里云盘：未检查（自动刷新关闭） · 采集时间未知/);
});

test('有效性检查按平台调用只读接口，开启开关时刷新阿里云盘授权', async () => {
  const secrets = [
    'PRIVATE_BILI_SESS', 'PRIVATE_BILI_JCT', 'PRIVATE_ITHOME_HASH', 'PRIVATE_BAIDU_BDUSS',
    'PRIVATE_ALI_RT', 'PRIVATE_ALI_RT_2', 'PRIVATE_AT', 'PRIVATE_PDD_TOKEN',
  ];
  const result = await run('loginStatus', {
    argument: { check_auto_refresh: true }, store: loginStatusStore(), secrets,
    http: (_method, req) => {
      if (req.url.includes('api.bilibili.com/x/member/web/exp/reward')) return json(200, { code: 0, data: { login: true } });
      if (req.url.includes('napi.ithome.com/api/usersign/getsigninfo')) return json(200, { cdays: 1, mdays: 2, totalcoin: 3 });
      if (req.url.includes('pan.baidu.com/rest/2.0/membership/level')) return json(200, { error_code: 0, data: { today_signed: false, signed_cnt: 0 } });
      if (req.url.includes('auth.alipan.com/v2/account/token')) return json(200, { access_token: 'PRIVATE_AT', refresh_token: 'PRIVATE_ALI_RT_2' });
      if (req.url.includes('m.pinduoduo.net/proxy/api/api/brand-burberry/bybt_point/index')) return json(200, { success: true, result: { point: 1 } });
      throw new Error('unexpected request');
    },
  });
  assert.equal(result.calls.length, 5);
  assert.equal(result.store[ALI_REFRESH_KEY], 'PRIVATE_ALI_RT_2');
  const text = lastText(result);
  assert.match(text, /5 有效 · 0 失效/);
  assert.match(text, /B站：有效/);
  assert.match(text, /IT之家：有效/);
  assert.match(text, /百度网盘：有效/);
  assert.match(text, /阿里云盘：有效（已刷新）/);
  assert.match(text, /拼多多：有效/);
});

test('有效性检查默认不刷新阿里云盘，缺少登录态时不请求网络', async () => {
  let aliCalled = 0;
  const result = await run('loginStatus', {
    argument: { check_auto_refresh: false }, store: loginStatusStore(),
    http: (_method, req) => {
      if (req.url.includes('auth.alipan.com/v2/account/token')) { aliCalled++; return json(200, {}); }
      if (req.url.includes('api.bilibili.com/x/member/web/exp/reward')) return json(200, { code: 0, data: { login: true } });
      if (req.url.includes('napi.ithome.com/api/usersign/getsigninfo')) return json(200, { cdays: 1, mdays: 2, totalcoin: 3 });
      if (req.url.includes('pan.baidu.com/rest/2.0/membership/level')) return json(200, { error_code: 0, data: { today_signed: false, signed_cnt: 0 } });
      if (req.url.includes('m.pinduoduo.net/proxy/api/api/brand-burberry/bybt_point/index')) return json(200, { success: true, result: {} });
      throw new Error('unexpected request');
    },
  });
  assert.equal(aliCalled, 0);
  assert.equal(result.calls.length, 4);
  assert.match(lastText(result), /4 有效 · 0 失效/);
  assert.match(lastText(result), /阿里云盘：未检查（自动刷新关闭）/);

  const empty = await run('loginStatus', {
    argument: { check_auto_refresh: true },
    http: () => { throw new Error('missing credentials must not request'); },
  });
  assert.equal(empty.calls.length, 0);
  assert.match(lastText(empty), /0 有效 · 0 失效/);
  assert.equal((lastText(empty).match(/未保存/g) || []).length, 5);
});

test('有效性检查区分已失效和暂时无法判断，不把风控或网络错误误报为失效', async () => {
  const secrets = ['PRIVATE_FIXTURE', 'PRIVATE_BILI_SESS', 'PRIVATE_BILI_JCT', 'PRIVATE_ITHOME_HASH', 'PRIVATE_BAIDU_BDUSS', 'PRIVATE_ALI_RT', 'PRIVATE_PDD_TOKEN'];
  const invalid = await run('loginStatus', {
    argument: { check_auto_refresh: true }, store: loginStatusStore(), secrets,
    http: (_method, req) => {
      if (req.url.includes('api.bilibili.com/x/member/web/exp/reward')) return json(200, { code: -101 });
      if (req.url.includes('napi.ithome.com/api/usersign/getsigninfo')) return json(200, { ok: 0, msg: '请先登录' });
      if (req.url.includes('pan.baidu.com/rest/2.0/membership/level')) return json(200, { error_code: -6, error_msg: 'PRIVATE_FIXTURE' });
      if (req.url.includes('auth.alipan.com/v2/account/token')) return json(400, { code: 'RefreshTokenExpired', message: 'PRIVATE_FIXTURE' });
      if (req.url.includes('m.pinduoduo.net/proxy/api/api/brand-burberry/bybt_point/index')) return json(200, { success: false, error_code: 40001, error_msg: 'PRIVATE_FIXTURE' });
      throw new Error('unexpected request');
    },
  });
  assert.match(lastText(invalid), /0 有效 · 5 失效/);
  assert.doesNotMatch(lastText(invalid), /PRIVATE_FIXTURE/);

  const unknown = await run('loginStatus', {
    argument: { check_auto_refresh: true }, store: loginStatusStore(), secrets,
    http: (_method, req) => {
      if (req.url.includes('api.bilibili.com/x/member/web/exp/reward')) return json(412, {});
      if (req.url.includes('napi.ithome.com/api/usersign/getsigninfo')) return { error: 'PRIVATE_FIXTURE' };
      if (req.url.includes('pan.baidu.com/rest/2.0/membership/level')) return json(503, {});
      if (req.url.includes('auth.alipan.com/v2/account/token')) return { error: 'PRIVATE_FIXTURE' };
      if (req.url.includes('m.pinduoduo.net/proxy/api/api/brand-burberry/bybt_point/index')) return json(200, { success: false, error_code: 54001 });
      throw new Error('unexpected request');
    },
  });
  assert.match(lastText(unknown), /0 有效 · 0 失效/);
  assert.match(lastText(unknown), /B站：暂时无法判断（HTTP 412）/);
  assert.match(lastText(unknown), /IT之家：暂时无法判断（网络异常）/);
  assert.match(lastText(unknown), /百度网盘：暂时无法判断（HTTP 503）/);
  assert.match(lastText(unknown), /阿里云盘：暂时无法判断（网络异常）/);
  assert.match(lastText(unknown), /拼多多：暂时无法判断（风控）/);
  assert.doesNotMatch(lastText(unknown), /已失效/);
});

test('B站主站已登录只查询状态，不访问主页；未登录时访问后复查', async () => {
  const already = await run('bilibili', {
    argument: 'home', store: biliStore(), secrets: ['sess', 'jct'],
    http: () => json(200, { code: 0, data: { login: true } }),
  });
  assert.equal(already.calls.length, 1);
  assert.match(lastText(already), /今日已登录/);
  assert.doesNotMatch(lastText(already), /签到成功/);

  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  let rewardCalls = 0;
  const triggered = await run('bilibili', {
    argument: 'home', store: biliStore(), secrets: ['sess', 'jct'],
    http: (_method, req) => {
      if (req.url === 'https://www.bilibili.com/') return json(200, '<html>ok</html>');
      if (req.url.endsWith('/x/member/web/exp/reward')) {
        rewardCalls++;
        return json(200, { code: 0, data: { login: rewardCalls > 1 } });
      }
      if (req.url.endsWith('/x/member/web/exp/log')) {
        return json(200, { code: 0, data: { list: rewardCalls > 1
          ? [{ time: today + ' 08:00:00', reason: '登录奖励', delta: 5 }] : [] } });
      }
      if (req.url.endsWith('/x/web-interface/nav/stat')) return json(200, { code: 0, data: {} });
      if (req.url.endsWith('/x/member/web/account')) return json(200, { code: 0, data: {} });
      throw new Error('unexpected request ' + req.url);
    },
  });
  assert.deepEqual(triggered.calls.map(call => call.options.url), [
    'https://api.bilibili.com/x/member/web/exp/reward',
    'https://api.bilibili.com/x/member/web/exp/log',
    'https://www.bilibili.com/',
    'https://api.bilibili.com/x/web-interface/nav/stat',
    'https://api.bilibili.com/x/member/web/account',
    'https://api.bilibili.com/x/member/web/exp/reward',
    'https://api.bilibili.com/x/member/web/exp/log',
  ]);
  assert.match(lastText(triggered), /奖励已到账/);
  assert.match(triggered.calls[0].options.headers.Cookie, /SESSDATA=sess/);
  assert.equal(triggered.calls[0].options.headers.Origin, 'https://www.bilibili.com');
  assert.match(triggered.calls[0].options.headers['Accept-Language'], /^zh-CN/);
});

test('B站主站复查仍未完成时不报成功；网络、响应、登录失效分别处理', async () => {
  const yesterday = new Date(Date.now() + 8 * 60 * 60 * 1000 - 86400000).toISOString().slice(0, 10);
  const stillTodo = await run('bilibili', {
    argument: 'home', store: biliStore(),
    http: (_method, req) => {
      if (req.url === 'https://www.bilibili.com/') return json(200, 'ok');
      if (req.url.endsWith('/x/member/web/exp/log')) {
        return json(200, { code: 0, data: { list: [
          { time: yesterday + ' 12:00:00', reason: '登录奖励', delta: 5 },
        ] } });
      }
      if (req.url.endsWith('/x/member/web/exp/reward')) return json(200, { code: 0, data: { login: false } });
      return json(200, { code: 0, data: {} });
    },
  });
  assert.match(stillTodo.notifications.at(-1).subtitle, /未确认/);
  assert.doesNotMatch(stillTodo.notifications.at(-1).subtitle, /成功|已登录/);
  assert.equal(stillTodo.calls.length, 7);
  assert.match(lastText(stillTodo), /经验明细仍无今日登录奖励/);

  for (const [kind, response, expected] of [
    ['network', { error: 'PRIVATE_FIXTURE' }, '网络异常'],
    ['invalid', json(200, 'PRIVATE_FIXTURE'), '响应异常'],
    ['auth', json(200, { code: -101 }), '登录失效'],
  ]) {
    const result = await run('bilibili', {
      argument: 'home', store: biliStore(), secrets: ['PRIVATE_FIXTURE', 'sess'], http: () => response,
    });
    assert.match(lastText(result), new RegExp(expected), kind);
    assert.equal(result.calls.length, kind === 'network' ? 2 : 1);
  }

  let limitedCalls = 0;
  const limited = await run('bilibili', {
    argument: 'home', store: biliStore(),
    http: () => { limitedCalls++; return json(412, { code: -412 }); },
  });
  assert.equal(limitedCalls, 1, 'HTTP 412 不自动重试');
  assert.equal(limited.notifications.at(-1).subtitle, '请求受限');
  assert.match(lastText(limited), /HTTP 412（可能为风控拦截）/);
});

test('B站主站用经验明细交叉核验登录奖励，避免 login 布尔滞后误报', async () => {
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const result = await run('bilibili', {
    argument: 'home', store: biliStore(),
    http: (_method, req) => {
      if (req.url.endsWith('/x/member/web/exp/reward')) return json(200, { code: 0, data: { login: false } });
      if (req.url.endsWith('/x/member/web/exp/log')) {
        return json(200, { code: 0, data: { list: [
          { time: today + ' 08:00:00', reason: '登录奖励', delta: 5 },
        ] } });
      }
      throw new Error('unexpected request ' + req.url);
    },
  });
  assert.equal(result.calls.length, 2, '经验明细已到账时不再触发主页访问');
  assert.equal(result.notifications.at(-1).subtitle, '今日已登录');
  assert.match(lastText(result), /经验明细显示今日登录奖励已到账/);
});

test('B站刷新参数使用与 Node 一致的 SHA-256 和 RSA-OAEP-SHA256', async () => {
  let api = null;
  await run('bilibili', { argument: 'crypto-test', onBiliCrypto(value) { api = value; } });
  assert.ok(api, '测试入口应收到纯函数');
  for (const text of ['', 'abc', 'refresh_1766640000000']) {
    assert.equal(Buffer.from(api.sha256(Buffer.from(text))).toString('hex'),
      crypto.createHash('sha256').update(text).digest('hex'));
  }
  for (let round = 0; round < 2; round++) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });
    const jwk = publicKey.export({ format: 'jwk' });
    const nHex = Buffer.from(jwk.n, 'base64url').toString('hex');
    const exponent = BigInt('0x' + Buffer.from(jwk.e, 'base64url').toString('hex'));
    const text = 'refresh_' + Date.now();
    const encrypted = api.rsaOaepSha256Encrypt(Buffer.from(text), nHex, exponent);
    assert.equal(encrypted.length, 128);
    const decrypted = crypto.privateDecrypt({
      key: privateKey,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    }, Buffer.from(encrypted));
    assert.equal(decrypted.toString(), text);
  }
  assert.match(api.bilibiliCorrespondPath(1766640000000), /^[0-9a-f]{256}$/);
});

test('B站Cookie按需自动刷新：检查、获取refresh_csrf、刷新并确认，保存后继续签到', async () => {
  const flow = biliRefreshExchange();
  const result = await run('bilibili', {
    argument: 'home', store: biliRefreshStore(), http: flow.http, secrets: BILI_REFRESH_SECRETS,
  });
  assert.deepEqual(flow.counts, { info: 1, correspond: 1, refresh: 1, confirm: 1, reward: 1 });
  assert.equal(result.calls.length, 5);
  assert.match(result.calls[0].options.url,
    /^https:\/\/passport\.bilibili\.com\/x\/passport-login\/web\/cookie\/info\?csrf=PRIVATE_BILI_OLD_JCT$/);
  assert.match(result.calls[0].options.headers.Cookie, /ac_time_value=PRIVATE_BILI_OLD_RT/);
  assert.match(flow.seen.correspondPaths[0], /^https:\/\/www\.bilibili\.com\/correspond\/1\/[0-9a-f]{256}$/);
  assert.equal(flow.seen.refreshBody,
    'csrf=PRIVATE_BILI_OLD_JCT&refresh_csrf=PRIVATE_BILI_REFRESH_CSRF&source=main_web&refresh_token=PRIVATE_BILI_OLD_RT');
  assert.equal(flow.seen.confirmBody, 'csrf=PRIVATE_BILI_NEW_JCT&refresh_token=PRIVATE_BILI_OLD_RT');
  for (let index = 0; index < 4; index++) {
    assert.equal(result.calls[index].options['auto-cookie'], false);
  }
  assert.equal(result.store[BILI_COOKIE_KEY],
    'SESSDATA=PRIVATE_BILI_NEW_SESS; bili_jct=PRIVATE_BILI_NEW_JCT; DedeUserID=42; '
    + 'DedeUserID__ckMd5=PRIVATE_BILI_NEW_CK; buvid3=PRIVATE_BILI_OLD_B3; ac_time_value=PRIVATE_BILI_NEW_RT');
  assert.doesNotMatch(result.store[BILI_COOKIE_KEY], /PRIVATE_BILI_OLD_SESS|PRIVATE_BILI_OLD_JCT|PRIVATE_BILI_OLD_RT/);
  assert.equal(flow.seen.rewardCookies[0], result.store[BILI_COOKIE_KEY]);
  assert.deepEqual(result.notifications.map(item => item.subtitle), ['已自动刷新', '今日已登录']);
});

test('B站Cookie无需刷新时只读检查，不改写登录态', async () => {
  const flow = biliRefreshExchange({ info: () => json(200, { code: 0, data: { refresh: false } }) });
  const initial = biliRefreshStore();
  const result = await run('bilibili', {
    argument: 'home', store: initial, http: flow.http, secrets: BILI_REFRESH_SECRETS,
  });
  assert.deepEqual(flow.counts, { info: 1, correspond: 0, refresh: 0, confirm: 0, reward: 1 });
  assert.equal(result.calls.length, 2);
  assert.equal(result.store[BILI_COOKIE_KEY], initial[BILI_COOKIE_KEY]);
  assert.deepEqual(result.notifications.map(item => item.subtitle), ['今日已登录']);
});

test('B站Cookie刷新检查网络异常时重试一次，随后沿用旧登录态继续签到', async () => {
  const flow = biliRefreshExchange({
    info: attempt => (attempt <= 2 ? { error: 'PRIVATE_NETWORK' } : json(200, { code: 0, data: { refresh: true } })),
  });
  const initial = biliRefreshStore();
  const result = await run('bilibili', {
    argument: 'home', store: initial, http: flow.http, secrets: BILI_REFRESH_SECRETS,
  });
  assert.deepEqual(flow.counts, { info: 2, correspond: 0, refresh: 0, confirm: 0, reward: 1 });
  assert.equal(result.calls.length, 3);
  assert.equal(result.store[BILI_COOKIE_KEY], initial[BILI_COOKIE_KEY]);
  assert.match(lastText(result), /自动刷新未完成/);
  assert.match(lastText(result), /检查网络异常，继续使用现有登录态/);
  assert.equal(result.notifications.at(-1).subtitle, '今日已登录');
  assert.match(flow.seen.rewardCookies[0], /SESSDATA=PRIVATE_BILI_OLD_SESS/);
});

test('B站Cookie刷新参数获取异常时沿用旧登录态继续签到', async () => {
  const flow = biliRefreshExchange({ correspond: () => ({ error: 'PRIVATE_NETWORK' }) });
  const initial = biliRefreshStore();
  const result = await run('bilibili', {
    argument: 'home', store: initial, http: flow.http, secrets: BILI_REFRESH_SECRETS,
  });
  assert.deepEqual(flow.counts, { info: 1, correspond: 2, refresh: 0, confirm: 0, reward: 1 });
  assert.equal(result.calls.length, 4);
  assert.equal(result.store[BILI_COOKIE_KEY], initial[BILI_COOKIE_KEY]);
  assert.match(lastText(result), /获取刷新参数时网络异常，继续使用现有登录态/);
  assert.equal(result.notifications.at(-1).subtitle, '今日已登录');
});

test('B站Cookie刷新写请求网络异常不自动重试，本次不继续签到', async () => {
  const flow = biliRefreshExchange({ refresh: () => ({ error: 'PRIVATE_NETWORK' }) });
  const initial = biliRefreshStore();
  const result = await run('bilibili', {
    argument: 'home', store: initial, http: flow.http, secrets: BILI_REFRESH_SECRETS,
  });
  assert.deepEqual(flow.counts, { info: 1, correspond: 1, refresh: 1, confirm: 0, reward: 0 });
  assert.equal(result.calls.length, 3);
  assert.equal(result.store[BILI_COOKIE_KEY], initial[BILI_COOKIE_KEY]);
  assert.equal(result.notifications.at(-1).title, 'B站主站签到');
  assert.equal(result.notifications.at(-1).subtitle, '刷新未确认');
  assert.match(lastText(result), /结果未确认/);
});

test('B站Cookie刷新后保存失败时不确认、不签到', async () => {
  const flow = biliRefreshExchange();
  const initial = biliRefreshStore();
  const result = await run('bilibili', {
    argument: 'home', store: initial, http: flow.http, failWrite: true, secrets: BILI_REFRESH_SECRETS,
  });
  assert.deepEqual(flow.counts, { info: 1, correspond: 1, refresh: 1, confirm: 0, reward: 0 });
  assert.equal(result.calls.length, 3);
  assert.equal(result.store[BILI_COOKIE_KEY], initial[BILI_COOKIE_KEY]);
  assert.equal(result.notifications.at(-1).subtitle, '保存失败');
});

test('B站Cookie刷新确认失败不重试，保留新授权并继续签到', async () => {
  const flow = biliRefreshExchange({ confirm: () => ({ error: 'PRIVATE_NETWORK' }) });
  const result = await run('bilibili', {
    argument: 'home', store: biliRefreshStore(), http: flow.http, secrets: BILI_REFRESH_SECRETS,
  });
  assert.deepEqual(flow.counts, { info: 1, correspond: 1, refresh: 1, confirm: 1, reward: 1 });
  assert.equal(result.calls.length, 5);
  assert.match(result.store[BILI_COOKIE_KEY], /ac_time_value=PRIVATE_BILI_NEW_RT$/);
  assert.match(flow.seen.rewardCookies[0], /SESSDATA=PRIVATE_BILI_NEW_SESS/);
  assert.deepEqual(result.notifications.map(item => item.subtitle), ['自动刷新已保存，确认未完成', '今日已登录']);
  assert.match(lastText(result), /确认步骤网络异常/);
});

test('B站Cookie刷新检查明确登录失效时保留旧值且不继续签到', async () => {
  const flow = biliRefreshExchange({ info: () => json(200, { code: -101 }) });
  const initial = biliRefreshStore();
  const result = await run('bilibili', {
    argument: 'home', store: initial, http: flow.http, secrets: BILI_REFRESH_SECRETS,
  });
  assert.deepEqual(flow.counts, { info: 1, correspond: 0, refresh: 0, confirm: 0, reward: 0 });
  assert.equal(result.calls.length, 1);
  assert.equal(result.store[BILI_COOKIE_KEY], initial[BILI_COOKIE_KEY]);
  assert.equal(result.notifications.at(-1).title, 'B站主站签到');
  assert.equal(result.notifications.at(-1).subtitle, '登录失效');
});

test('B站Cookie刷新兼容合并为字符串的 Set-Cookie 响应头', async () => {
  const flow = biliRefreshExchange({
    refresh: () => ({
      status: 200,
      headers: { 'Set-Cookie':
        'SESSDATA=PRIVATE_BILI_NEW_SESS; Path=/; Expires=Wed, 25 Dec 2030 08:00:00 GMT, '
        + 'bili_jct=PRIVATE_BILI_NEW_JCT; Path=/, DedeUserID=42; Path=/, '
        + 'DedeUserID__ckMd5=PRIVATE_BILI_NEW_CK; Path=/' },
      body: JSON.stringify({ code: 0, data: { refresh_token: 'PRIVATE_BILI_NEW_RT' } }),
    }),
  });
  const result = await run('bilibili', {
    argument: 'home', store: biliRefreshStore(), http: flow.http, secrets: BILI_REFRESH_SECRETS,
  });
  assert.match(result.store[BILI_COOKIE_KEY], /^SESSDATA=PRIVATE_BILI_NEW_SESS;/);
  assert.match(result.store[BILI_COOKIE_KEY], /bili_jct=PRIVATE_BILI_NEW_JCT/);
  assert.match(result.store[BILI_COOKIE_KEY], /DedeUserID__ckMd5=PRIVATE_BILI_NEW_CK/);
  assert.match(flow.seen.rewardCookies[0], /SESSDATA=PRIVATE_BILI_NEW_SESS/);
});

test('B站大会员任务也使用自动刷新后的新登录态', async () => {
  const flow = biliRefreshExchange({
    other: (_method, req) => {
      if (req.url === 'https://api.bilibili.com/x/vip/privilege/my') {
        return json(200, { code: 0, data: { is_vip: true, list: [{ type: 1, state: 1 }, { type: 2, state: 1 }] } });
      }
      throw new Error('unexpected request ' + req.url);
    },
  });
  const result = await run('bilibili', {
    argument: 'vip', store: biliRefreshStore(), http: flow.http, secrets: BILI_REFRESH_SECRETS,
  });
  assert.equal(flow.counts.info, 1);
  assert.equal(flow.counts.refresh, 1);
  assert.equal(flow.counts.confirm, 1);
  assert.equal(flow.counts.reward, 0);
  assert.equal(result.calls.length, 5);
  assert.match(result.calls.at(-1).options.headers.Cookie, /SESSDATA=PRIVATE_BILI_NEW_SESS/);
  assert.equal(result.notifications.at(-1).subtitle, '无需领取');
});

test('只读状态查询遇到瞬时网络错误会重试一次，写入失败不自动重试', async () => {
  let attempts = 0;
  const retried = await run('bilibili', {
    argument: 'home', store: biliStore(),
    http: () => {
      attempts++;
      return attempts === 1 ? { error: 'PRIVATE_FIXTURE' } : json(200, { code: 0, data: { login: true } });
    },
  });
  assert.equal(attempts, 2);
  assert.match(lastText(retried), /今日已登录/);

  let posts = 0;
  const writeFailed = await run('bilibili', {
    argument: 'vip', store: biliStore(),
    http: (method) => {
      if (method === 'POST') {
        posts++;
        return { error: 'PRIVATE_FIXTURE' };
      }
      return json(200, { code: 0, data: { list: [{ type: 1, state: 0 }] } });
    },
  });
  assert.equal(posts, 1);
  assert.match(lastText(writeFailed), /部分未确认/);
});

test('B站大会员先查状态、只领取 type 1/2，逐项区分已领、无资格和异常', async () => {
  const first = await run('bilibili', {
    argument: 'vip', store: biliStore(), secrets: ['sess', 'jct'],
    http: (method) => method === 'GET'
      ? json(200, { code: 0, data: { list: [{ type: 1, state: 0 }, { type: 2, state: 1 }] } })
      : json(200, { code: 0 }),
  });
  assert.equal(first.calls.length, 2);
  assert.equal(first.calls[1].method, 'POST');
  assert.equal(first.calls[1].options.body, 'csrf=jct&type=1');
  assert.match(first.notifications.at(-1).text, /领取完成/);
  assert.match(first.notifications.at(-1).text, /B币券：已领取/);
  assert.match(first.notifications.at(-1).text, /会员购优惠券：已领取/);

  const second = await run('bilibili', {
    argument: 'vip', store: biliStore(),
    http: (method) => method === 'GET'
      ? json(200, { code: 0, data: { list: [{ type: 1, state: 1 }, { type: 2, state: 0 }] } })
      : json(200, { code: 69801 }),
  });
  assert.equal(second.calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(second.calls[1].options.body, 'csrf=jct&type=2');
  assert.match(lastText(second), /会员购优惠券：已领取/);

  const noWrite = await run('bilibili', {
    argument: 'vip', store: biliStore(),
    http: () => json(200, { code: 0, data: { list: [{ type: 1, state: 2 }, { type: 2, state: 1 }] } }),
  });
  assert.equal(noWrite.calls.length, 1);
  assert.match(lastText(noWrite), /B币券：无资格/);
  assert.match(lastText(noWrite), /会员购优惠券：已领取/);

  const missing = await run('bilibili', {
    argument: 'vip', store: biliStore(), http: () => json(200, { code: 0, data: { list: [] } }),
  });
  assert.equal(missing.calls.length, 1);
  assert.match(lastText(missing), /B币券：未返回/);

  const notVip = await run('bilibili', {
    argument: 'vip', store: biliStore(), http: () => json(200, { code: 0, data: { is_vip: false, list: [] } }),
  });
  assert.match(lastText(notVip), /无大会员资格/);
  assert.equal(notVip.calls.length, 1);
});

test('B站大会员首个请求异常时跳过第二项；响应异常不报领取成功', async () => {
  const skipped = await run('bilibili', {
    argument: 'vip', store: biliStore(),
    http: (method) => method === 'GET'
      ? json(200, { code: 0, data: { list: [{ type: 1, state: 0 }, { type: 2, state: 0 }] } })
      : { error: 'PRIVATE_FIXTURE' },
    secrets: ['PRIVATE_FIXTURE'],
  });
  assert.equal(skipped.calls.filter(call => call.method === 'POST').length, 1);
  assert.match(lastText(skipped), /B币券：网络异常/);
  assert.match(lastText(skipped), /已跳过：会员购优惠券/);
  assert.doesNotMatch(lastText(skipped), /已领取/);

  const bad = await run('bilibili', {
    argument: 'vip', store: biliStore(),
    http: (method) => method === 'GET'
      ? json(200, { code: 0, data: { list: [{ type: 1, state: 0 }] } })
      : json(200, 'PRIVATE_FIXTURE'),
    secrets: ['PRIVATE_FIXTURE'],
  });
  assert.match(lastText(bad), /B币券：响应异常/);
  assert.doesNotMatch(lastText(bad), /已领取/);
});

test('IT之家采集 userHash，签名请求能运行并在通知中显示经校验的统计', async () => {
  const capture = await run('ithome', {
    cookie: true, request: { url: 'https://napi.ithome.com/api/usersign/getsigninfo?userHash=abc%2B123&x=1' },
    secrets: ['abc+123'],
  });
  assert.equal(capture.store[ITHOME_HASH_KEY], 'abc+123');
  assert.match(capture.store['loon.signin.capturedAt.ithome'], /^\d+$/);
  assert.equal(capture.calls.length, 0);
  const same = await run('ithome', {
    cookie: true, store: capture.store,
    request: { url: 'https://napi.ithome.com/api/usersign/getsigninfo?userHash=abc%2B123' },
  });
  assert.equal(same.notifications.length, 0);
  assert.equal(same.store['loon.signin.capturedAt.ithome'], capture.store['loon.signin.capturedAt.ithome']);

  const signed = await run('ithome', {
    argument: 'signin', store: { [ITHOME_HASH_KEY]: 'abc+123' }, secrets: ['abc+123'],
    http: (_method, req) => req.url.includes('/usersign/sign?')
      ? json(200, { ok: 1, title: 'PRIVATE_FIXTURE' })
      : json(200, { cdays: '3', mdays: 10, totalcoin: 99 }),
  });
  assert.equal(signed.calls.length, 2);
  const signUrl = signed.calls[0].options.url;
  assert.match(signUrl, /^https:\/\/napi\.ithome\.com\/api\/usersign\/sign\?userHash=abc%2B123&type=0&timestamp=\d+&k[0-9a-f]+=[0-9a-f]+$/);
  assert.match(lastText(signed), /已处理/);
  assert.match(lastText(signed), /连续 3 天 · 累计 10 天 · 金币 99/);
  assert.doesNotMatch(lastText(signed), /PRIVATE_FIXTURE/);
});

test('IT之家签名参数可复算，并且不落盘、不通知凭据', async () => {
  const first = await run('ithome', {
    argument: 'signin', store: { [ITHOME_HASH_KEY]: 'hash' },
    http: (_method, req) => req.url.includes('/usersign/sign?')
      ? json(200, { ok: 0, msg: '您今日已签到！' }) : json(200, { cdays: 1, mdays: 1, totalcoin: 0 }),
  });
  const url = new URL(first.calls[0].options.url);
  const fixed = Number(url.searchParams.get('timestamp'));
  const timestampSeconds = new Date(fixed + 8 * 60 * 60 * 1000);
  const src = sources.ithome;
  const match = src.match(/const SKEY = '([^']+)';/);
  assert.ok(match);
  const skey = match[1];
  const today = timestampSeconds.getUTCDate();
  const value = Math.round(fixed / 50000) * today * 3;
  function key(length) {
    const divisors = length === 3 ? [1000, 100, 10] : [10000000, 1000000, 100000, 10000, 1000, 100, 10, 1];
    return divisors.map(d => skey[Math.trunc((value % (d * 10)) / d) * today]).join('');
  }
  const p2 = n => String(n).padStart(2, '0');
  const date = new Date(fixed + 8 * 60 * 60 * 1000);
  const time = date.getUTCFullYear() + '-' + p2(date.getUTCMonth() + 1) + '-' + p2(date.getUTCDate())
    + ' ' + p2(date.getUTCHours()) + ':' + p2(date.getUTCMinutes()) + ':' + p2(date.getUTCSeconds());
  function triple(text, shortKey) {
    try {
      const key = Buffer.from(shortKey + shortKey + shortKey, 'utf8');
      const cipher = crypto.createCipheriv('des-ede3-ecb', key, null);
      cipher.setAutoPadding(false);
      const input = Buffer.from(text, 'utf8');
      const padded = Buffer.alloc(Math.ceil(input.length / 8) * 8);
      input.copy(padded);
      return Buffer.concat([cipher.update(padded), cipher.final()]).toString('hex');
    } catch {
      return null;
    }
  }
  const key8 = key(8);
  const expectedName = 'k' + (triple(key(3), key8) || 'UNAVAILABLE');
  const expectedValue = triple(time, key8) || 'UNAVAILABLE';
  assert.equal(url.searchParams.get(expectedName), expectedValue);
  assert.match(lastText(first), /今日已签到/);
});

test('IT之家区分重复、普通失败、登录失效、未知响应与统计缺失，不回显原始内容', async () => {
  const cases = [
    [[json(200, { ok: 0, msg: '您今日已签到！' }), json(200, { cdays: 1, mdays: 2, totalcoin: 3 })], /今日已签到/],
    [[json(200, { ok: 0, msg: '今天已经签到过了' }), json(200, { cdays: 1, mdays: 2, totalcoin: 3 })], /今日已签到/],
    [[json(200, { ok: 0, msg: '今天签到过了' }), json(200, { cdays: 1, mdays: 2, totalcoin: 3 })], /今日已签到/],
    [[json(200, { ok: 0, msg: '签到成功' }), json(200, { cdays: 1, mdays: 2, totalcoin: 3 })], /签到成功/],
    [[json(200, { ok: 0, msg: '未签到' }), json(200, { cdays: 1, mdays: 2, totalcoin: 3 })], /未成功/],
    [[json(200, { ok: 0, msg: '请先登录' })], /登录失效/],
    [[json(200, { ok: 2 })], /未确认/],
    [[{ error: 'PRIVATE_FIXTURE' }], /网络异常/],
    [[json(200, 'PRIVATE_FIXTURE')], /响应异常/],
    [[json(200, { ok: 1 }), json(200, { cdays: 1 })], /未取得签到统计/],
  ];
  for (const [responses, expected] of cases) {
    let index = 0;
    const result = await run('ithome', {
      argument: 'signin', store: { [ITHOME_HASH_KEY]: 'PRIVATE_FIXTURE_HASH' },
      secrets: ['PRIVATE_FIXTURE'], http: () => responses[Math.min(index++, responses.length - 1)],
    });
    assert.match(lastText(result), expected);
    if (expected.source.includes('登录失效')) assert.equal(result.calls.length, 1);
    if (expected.source.includes('网络异常')) assert.equal(result.calls.length, 1);
    assert.equal(result.store[ITHOME_HASH_KEY], 'PRIVATE_FIXTURE_HASH');
  }
});

test('阿里云盘采集 refresh_token；签到后读取奖励明细，领取可领取的签到奖励并复查', async () => {
  const captured = await run('aliyundrive', {
    cookie: true, response: { body: JSON.stringify({ access_token: 'PRIVATE_AT', refresh_token: 'rt1' }) },
    secrets: ['rt1', 'PRIVATE_AT'],
  });
  assert.equal(captured.store[ALI_REFRESH_KEY], 'rt1');
  assert.match(captured.store['loon.signin.capturedAt.ali'], /^\d+$/);
  const missing = await run('aliyundrive', {
    cookie: true, response: { body: JSON.stringify({ code: 'PRIVATE_FIXTURE' }) }, secrets: ['PRIVATE_FIXTURE'],
  });
  assert.equal(missing.store[ALI_REFRESH_KEY], undefined);
  assert.match(lastText(missing), /授权获取失败/);

  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCDate();
  const signInDay = 3;
  let rewardClaimed = false;
  let rewardBody = null;
  const signed = await run('aliyundrive', {
    argument: 'signin', store: { [ALI_REFRESH_KEY]: 'rt1' }, secrets: ['rt1', 'rt2', 'at1'],
    http: (method, req) => {
      assert.equal(method, 'POST');
      if (req.url.includes('/account/token')) {
        assert.equal(JSON.parse(req.body).refresh_token, 'rt1');
        return json(200, { access_token: 'at1', refresh_token: 'rt2' });
      }
      assert.equal(req.headers.Authorization, 'at1');
      if (req.url.includes('/v2/activity/sign_in_list')) {
        assert.deepEqual(JSON.parse(req.body), { isReward: false });
        return json(200, { success: true, result: { signInCount: signInDay, signInInfos: [{ day: signInDay, date: String(today), status: 'normal', rewards: [{ type: 'dailySignIn', status: rewardClaimed ? 'verification' : 'finished' }] }] } });
      }
      if (req.url.includes('/v1/activity/sign_in_reward')) {
        rewardBody = JSON.parse(req.body);
        rewardClaimed = true;
        return json(200, { success: true, result: { name: 'PRIVATE_FIXTURE' } });
      }
      throw new Error('unexpected request');
    },
  });
  assert.equal(signed.store[ALI_REFRESH_KEY], 'rt2');
  assert.equal(signed.calls.length, 4);
  assert.match(signed.calls[1].options.url, /\/v2\/activity\/sign_in_list\?_rx-s=mobile$/);
  assert.match(signed.calls[2].options.url, /\/v1\/activity\/sign_in_reward/);
  assert.match(signed.calls[3].options.url, /\/v2\/activity\/sign_in_list/);
  assert.deepEqual(rewardBody, { signInDay });
  assert.doesNotMatch(JSON.stringify(signed.calls), /sign_in_team|joinTeam/);
  assert.match(lastText(signed), /已签到/);
  assert.match(lastText(signed), /签到奖励：已领取/);
  assert.match(lastText(signed), new RegExp('本月累计 ' + signInDay + ' 天'));
});

test('阿里云盘已领取或未完成的奖励不重复领取；VIP 日奖励先查会员资格', async () => {
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCDate();
  const signInDay = 3;
  const detail = rewards => json(200, { success: true, result: { signInCount: signInDay, signInInfos: [{ day: signInDay, date: String(today), status: 'normal', rewards }] } });

  const skipped = await run('aliyundrive', {
    argument: 'signin', store: { [ALI_REFRESH_KEY]: 'rt1' },
    http: (_method, req) => {
      if (req.url.includes('/account/token')) return json(200, { access_token: 'at1', refresh_token: 'rt2' });
      if (req.url.includes('/v2/activity/sign_in_list')) {
        return detail([
          { type: 'dailySignIn', status: 'verification' },
          { type: 'dailyTask', status: 'unfinished' },
          { type: 'vipDay', status: 'unfinished' },
        ]);
      }
      if (req.url.includes('/v2/activity/vip_day_info')) return json(200, { success: true, result: { isVip: false } });
      throw new Error('unexpected request');
    },
  });
  assert.equal(skipped.calls.length, 3);
  assert.ok(!skipped.calls.some(call => /reward/.test(call.options.url)));
  assert.match(lastText(skipped), /签到奖励：已领取/);
  assert.match(lastText(skipped), /任务奖励：未达成/);
  assert.match(lastText(skipped), /VIP日奖励：未达成/);
});

test('阿里云盘领取已完成的任务奖励，并在会员资格确认后领取 VIP 日奖励', async () => {
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCDate();
  const signInDay = 3;
  let taskClaimed = false;
  let vipClaimed = false;
  const result = await run('aliyundrive', {
    argument: 'signin', store: { [ALI_REFRESH_KEY]: 'rt1' }, secrets: ['rt1', 'rt2', 'at1'],
    http: (_method, req) => {
      if (req.url.includes('/account/token')) return json(200, { access_token: 'at1', refresh_token: 'rt2' });
      if (req.url.includes('/v2/activity/sign_in_list')) {
        return json(200, { success: true, result: { signInCount: signInDay, signInInfos: [{ day: signInDay, date: String(today), status: 'normal', rewards: [
          { type: 'dailySignIn', status: 'verification' },
          { type: 'dailyTask', status: taskClaimed ? 'verification' : 'finished' },
          { type: 'vipDay', status: vipClaimed ? 'verification' : 'unfinished' },
        ] }] } });
      }
      if (req.url.includes('/v2/activity/sign_in_task_reward')) {
        assert.deepEqual(JSON.parse(req.body), { signInDay });
        taskClaimed = true;
        return json(200, { success: true, result: {} });
      }
      if (req.url.includes('/v2/activity/vip_day_info')) {
        assert.deepEqual(JSON.parse(req.body), { signInDay });
        return json(200, { success: true, result: { isVip: true } });
      }
      if (req.url.includes('/v2/activity/vip_day_reward')) {
        assert.deepEqual(JSON.parse(req.body), { signInDay });
        vipClaimed = true;
        return json(200, { success: true, result: {} });
      }
      throw new Error('unexpected request');
    },
  });
  assert.equal(result.calls.length, 6);
  assert.match(lastText(result), /签到奖励：已领取/);
  assert.match(lastText(result), /任务奖励：已领取/);
  assert.match(lastText(result), /VIP日奖励：已领取/);
  assert.equal(result.notifications.at(-1).subtitle, '已签到');
});

test('阿里云盘奖励领取失败时停止后续领取且不报成功，复查未确认也不算领取成功', async () => {
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCDate();
  const signInDay = 3;
  const detail = rewards => json(200, { success: true, result: { signInCount: signInDay, signInInfos: [{ day: signInDay, date: String(today), status: 'normal', rewards }] } });
  const base = { argument: 'signin', store: { [ALI_REFRESH_KEY]: 'rt1' } };

  let taskRewardCalls = 0;
  const stopped = await run('aliyundrive', {
    ...base,
    http: (_method, req) => {
      if (req.url.includes('/account/token')) return json(200, { access_token: 'at1', refresh_token: 'rt2' });
      if (req.url.includes('/v2/activity/sign_in_list')) return detail([
        { type: 'dailySignIn', status: 'finished' }, { type: 'dailyTask', status: 'finished' },
      ]);
      if (req.url.includes('/v1/activity/sign_in_reward')) return json(200, { success: false });
      if (req.url.includes('/v2/activity/sign_in_task_reward')) { taskRewardCalls++; return json(200, { success: true }); }
      throw new Error('unexpected request');
    },
  });
  assert.equal(taskRewardCalls, 0);
  assert.equal(stopped.calls.length, 3);
  assert.match(lastText(stopped), /签到奖励：未确认（服务端未成功）/);
  assert.match(lastText(stopped), /已跳过：任务奖励/);
  assert.notEqual(stopped.notifications.at(-1).subtitle, '已签到');

  let attempts = 0;
  let listCalls = 0;
  const unverified = await run('aliyundrive', {
    ...base,
    http: (_method, req) => {
      if (req.url.includes('/account/token')) return json(200, { access_token: 'at1', refresh_token: 'rt2' });
      if (req.url.includes('/v2/activity/sign_in_list')) {
        listCalls++;
        return detail([{ type: 'dailySignIn', status: 'finished' }]);
      }
      if (req.url.includes('/v1/activity/sign_in_reward')) { attempts++; return json(200, { success: true }); }
      throw new Error('unexpected request');
    },
  });
  assert.equal(attempts, 1);
  assert.equal(listCalls, 2);
  assert.match(lastText(unverified), /签到奖励：未确认/);
  assert.doesNotMatch(lastText(unverified), /签到奖励：已领取/);
});

test('阿里云盘领奖接口 HTTP 403 时提示到官方 App 领取并停止后续领取', async () => {
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCDate();
  const signInDay = 3;
  let taskRewardCalls = 0;
  const result = await run('aliyundrive', {
    argument: 'signin', store: { [ALI_REFRESH_KEY]: 'rt1' },
    http: (_method, req) => {
      if (req.url.includes('/account/token')) return json(200, { access_token: 'at1', refresh_token: 'rt2' });
      if (req.url.includes('/v2/activity/sign_in_list')) {
        return json(200, { success: true, result: { signInCount: signInDay, signInInfos: [{ day: signInDay, date: String(today), status: 'normal', rewards: [
          { type: 'dailySignIn', status: 'finished' }, { type: 'dailyTask', status: 'finished' },
        ] }] } });
      }
      if (req.url.includes('/v1/activity/sign_in_reward')) return json(403, { code: 'Forbidden', message: 'PRIVATE_FIXTURE' });
      if (req.url.includes('/v2/activity/sign_in_task_reward')) { taskRewardCalls++; return json(200, { success: true }); }
      throw new Error('unexpected request');
    },
  });
  assert.equal(taskRewardCalls, 0);
  assert.equal(result.calls.length, 3);
  assert.match(lastText(result), /签到奖励：未确认（HTTP 403，需在阿里云盘 App 领取）/);
  assert.match(lastText(result), /已跳过：任务奖励/);
  assert.notEqual(result.notifications.at(-1).subtitle, '已签到');
  assert.doesNotMatch(lastText(result), /PRIVATE_FIXTURE/);
});

test('阿里云盘奖励明细获取失败时只报告已签到，不盲领', async () => {
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCDate();
  const signInDay = 3;
  let rewardCalls = 0;
  let listCalls = 0;
  const result = await run('aliyundrive', {
    argument: 'signin', store: { [ALI_REFRESH_KEY]: 'rt1' },
    http: (_method, req) => {
      if (req.url.includes('/account/token')) return json(200, { access_token: 'at1', refresh_token: 'rt2' });
      if (req.url.includes('/v2/activity/sign_in_list')) {
        listCalls++;
        return listCalls === 1
          ? json(200, { success: true, result: { signInCount: signInDay, signInInfos: [{ day: signInDay, date: String(today), status: 'normal' }] } })
          : { error: 'PRIVATE_FIXTURE' };
      }
      if (req.url.includes('reward')) { rewardCalls++; return json(200, { success: true }); }
      throw new Error('unexpected request');
    },
  });
  assert.equal(rewardCalls, 0);
  assert.equal(listCalls, 2);
  assert.match(lastText(result), /已签到/);
  assert.match(lastText(result), /奖励明细未取得，未发起领取/);
});

test('阿里云盘不把 success=false、缺失明细或未入账当成成功；授权失败不发签到', async () => {
  const base = { argument: 'signin', store: { [ALI_REFRESH_KEY]: 'rt1' } };
  const authOk = () => json(200, { access_token: 'PRIVATE_AT', refresh_token: 'rt2' });
  const invalidCases = [
    [json(200, { success: false }), /未成功/],
    [json(200, { success: 'false' }), /未确认/],
    [json(200, { success: true }), /未确认/],
    [json(200, { success: true, result: { signInInfos: [{ day: 1, status: 'miss' }] } }), /未确认/],
    [json(200, 'PRIVATE_FIXTURE'), /响应异常/],
    [{ error: 'PRIVATE_FIXTURE' }, /网络异常/],
  ];
  for (const [failure, expected] of invalidCases) {
    let index = 0;
    const result = await run('aliyundrive', {
      ...base, secrets: ['rt1', 'PRIVATE_FIXTURE', 'PRIVATE_AT', 'rt2'],
      http: () => index++ === 0 ? authOk() : failure,
    });
    assert.match(lastText(result), expected);
    assert.notEqual(result.notifications.at(-1).subtitle, '已签到');
  }

  let calls = 0;
  const authFail = await run('aliyundrive', {
    ...base, secrets: ['rt1', 'PRIVATE_FIXTURE'],
    http: () => { calls++; return json(400, { code: 'RefreshTokenExpired', message: 'PRIVATE_FIXTURE' }); },
  });
  assert.equal(calls, 1);
  assert.match(lastText(authFail), /授权失效/);
  assert.doesNotMatch(lastText(authFail), /PRIVATE_FIXTURE/);

  const noAuth = await run('aliyundrive', { argument: 'signin' });
  assert.equal(noAuth.calls.length, 0);
  assert.match(lastText(noAuth), /缺少授权/);

  const saveFailed = await run('aliyundrive', {
    ...base, secrets: ['rt1', 'PRIVATE_AT', 'rt2'], failWrite: true,
    http: () => json(200, { access_token: 'PRIVATE_AT', refresh_token: 'rt2' }),
  });
  assert.equal(saveFailed.calls.length, 1);
  assert.equal(saveFailed.store[ALI_REFRESH_KEY], 'rt1');
  assert.match(lastText(saveFailed), /保存失败/);
});

test('阿里云盘按 date 匹配今日记录，领取时仍用活动 day', async () => {
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCDate();
  let claimedDay = null;
  let claimed = false;
  const result = await run('aliyundrive', {
    argument: 'signin', store: { [ALI_REFRESH_KEY]: 'rt1' },
    http: (_method, req) => {
      if (req.url.includes('/account/token')) return json(200, { access_token: 'at1', refresh_token: 'rt2' });
      if (req.url.includes('/v2/activity/sign_in_list')) {
        return json(200, { success: true, result: { signInCount: 3, signInInfos: [
          { day: '25', date: '24', status: 'normal', rewards: [{ type: 'dailySignIn', status: 'verification' }] },
          { day: '3', date: String(today), status: 'normal', rewards: [{ type: 'dailySignIn', status: claimed ? 'verification' : 'finished' }] },
        ] } });
      }
      if (req.url.includes('/v1/activity/sign_in_reward')) {
        claimedDay = JSON.parse(req.body).signInDay;
        claimed = true;
        return json(200, { success: true, result: {} });
      }
      throw new Error('unexpected request');
    },
  });
  assert.equal(claimedDay, 3, 'signInDay 必须是活动第几天，而不是当月日期');
  assert.match(lastText(result), /签到奖励：已领取/);
  assert.equal(result.notifications.at(-1).subtitle, '已签到');

  let claims = 0;
  const noMatch = await run('aliyundrive', {
    argument: 'signin', store: { [ALI_REFRESH_KEY]: 'rt1' },
    http: (_method, req) => {
      if (req.url.includes('/account/token')) return json(200, { access_token: 'at1', refresh_token: 'rt2' });
      if (req.url.includes('/v2/activity/sign_in_list')) {
        return json(200, { success: true, result: { signInCount: 3, signInInfos: [
          { day: '25', date: '24', status: 'normal', rewards: [{ type: 'dailySignIn', status: 'finished' }] },
        ] } });
      }
      if (req.url.includes('reward')) { claims++; return json(200, { success: true }); }
      throw new Error('unexpected request');
    },
  });
  assert.equal(claims, 0, '有 date 字段但今天不在列表中时不应回退到按 day 匹配');
  assert.match(lastText(noMatch), /未确认/);
});

test('阿里云盘旧响应没有 date 字段时退回按 day 匹配', async () => {
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCDate();
  const result = await run('aliyundrive', {
    argument: 'signin', store: { [ALI_REFRESH_KEY]: 'rt1' },
    http: (_method, req) => {
      if (req.url.includes('/account/token')) return json(200, { access_token: 'at1', refresh_token: 'rt2' });
      if (req.url.includes('/v2/activity/sign_in_list')) {
        return json(200, { success: true, result: { signInCount: today, signInInfos: [
          { day: today, status: 'normal', rewards: [{ type: 'dailySignIn', status: 'verification' }] },
        ] } });
      }
      throw new Error('unexpected request');
    },
  });
  assert.match(lastText(result), /已签到/);
  assert.match(lastText(result), /签到奖励：已领取/);
  assert.equal(result.calls.length, 2);
});

test('百度网盘采集只保存 BDUSS；先查后签成长值，再单独查签积分', async () => {
  const captured = await run('baidupan', {
    cookie: true, request: { headers: { Cookie: 'foo=drop; BDUSS=bduss-secret; STOKEN=stoken-secret' } },
    secrets: ['bduss-secret', 'stoken-secret'],
  });
  assert.equal(captured.store[BAIDU_COOKIE_KEY], 'bduss-secret');
  assert.match(captured.store['loon.signin.capturedAt.baidu'], /^\d+$/);
  const failed = await run('baidupan', {
    cookie: true, store: { [BAIDU_COOKIE_KEY]: 'keep' },
    request: { headers: { Cookie: 'FOO=1' } },
  });
  assert.equal(failed.store[BAIDU_COOKIE_KEY], 'keep');
  assert.match(lastText(failed), /登录态获取失败/);

  let growthSigned = false;
  let pointsSigned = false;
  const signed = await run('baidupan', {
    argument: 'signin', store: { [BAIDU_COOKIE_KEY]: 'bduss-secret' }, secrets: ['bduss-secret'],
    http: (_method, req) => {
      assert.equal(req.headers.Cookie, 'BDUSS=bduss-secret');
      if (req.url.includes('/membership/level?')) {
        if (req.url.endsWith('method=signin')) { growthSigned = true; return json(200, { error_code: 0, result: { points: 2 } }); }
        return json(200, { error_code: 0, data: { today_signed: growthSigned, signed_cnt: growthSigned ? 2 : 1 } });
      }
      if (req.url === 'https://pan.baidu.com/coins/pc/signin') { pointsSigned = true; return json(200, { errno: 0 }); }
      return json(200, { errno: 0, data: { signed_today: pointsSigned, points_balance: pointsSigned ? 16 : 10 } });
    },
  });
  assert.equal(growthSigned, true);
  assert.equal(pointsSigned, true);
  assert.deepEqual(signed.calls.map(call => call.options.url), [
    'https://pan.baidu.com/rest/2.0/membership/level?app_id=250528&web=1&clienttype=5&clientinfo=wap&method=signinlist',
    'https://pan.baidu.com/rest/2.0/membership/level?app_id=250528&web=1&clienttype=5&clientinfo=wap&method=signin',
    'https://pan.baidu.com/rest/2.0/membership/level?app_id=250528&web=1&clienttype=5&clientinfo=wap&method=signinlist',
    'https://pan.baidu.com/coins/pc/signinlist?clienttype=8&win64=1&vip=2',
    'https://pan.baidu.com/coins/pc/signin',
    'https://pan.baidu.com/coins/pc/signinlist?clienttype=8&win64=1&vip=2',
  ]);
  assert.match(lastText(signed), /成长值：已签（\+2） · 连续 2 天/);
  assert.match(lastText(signed), /积分：已签 · 余额 16/);
  assert.doesNotMatch(JSON.stringify(signed.calls), /question|taskcenter|supp/i);
});

test('百度网盘今日已签走只读路径；登录失效立即停止，异常响应不报成功', async () => {
  const already = await run('baidupan', {
    argument: 'signin', store: { [BAIDU_COOKIE_KEY]: 'bduss-secret' },
    http: (_method, req) => req.url.includes('/membership/level?')
      ? json(200, { error_code: 0, data: { today_signed: true, signed_cnt: 7 } })
      : json(200, { errno: 0, data: { signed_today: true, points_balance: 123 } }),
  });
  assert.equal(already.calls.length, 2);
  assert.equal(already.calls.filter(call => call.options.url.endsWith('method=signin')).length, 0);
  assert.equal(already.calls.filter(call => call.options.url.endsWith('/coins/pc/signin')).length, 0);
  assert.match(lastText(already), /成长值：已签 · 连续 7 天/);
  assert.match(lastText(already), /积分：已签 · 余额 123/);

  const expired = await run('baidupan', {
    argument: 'signin', store: { [BAIDU_COOKIE_KEY]: 'bduss-secret' },
    http: () => json(200, { error_code: -6, error_msg: 'PRIVATE_FIXTURE' }), secrets: ['PRIVATE_FIXTURE'],
  });
  assert.equal(expired.calls.length, 1);
  assert.match(lastText(expired), /登录失效/);

  const invalid = await run('baidupan', {
    argument: 'signin', store: { [BAIDU_COOKIE_KEY]: 'bduss-secret' },
    http: (_method, req) => req.url.includes('/membership/level?')
      ? json(200, { error_code: 0, data: { today_signed: false, signed_cnt: 1 } })
      : json(200, { errno: 0, data: { signed_today: 'yes' } }),
  });
  assert.equal(invalid.calls.length, 4);
  assert.doesNotMatch(lastText(invalid), /成长值：已签|积分：已签/);
  assert.match(lastText(invalid), /积分：响应异常/);
});

test('百度网盘签到接口成功但复查未确认时不报成功，网络异常也不泄漏响应', async () => {
  let growthSigns = 0;
  const result = await run('baidupan', {
    argument: 'signin', store: { [BAIDU_COOKIE_KEY]: 'bduss-secret' },
    http: (_method, req) => {
      if (req.url.includes('/membership/level?')) {
        if (req.url.endsWith('method=signin')) { growthSigns++; return json(200, { error_code: 0, result: { points: 2 } }); }
        return json(200, { error_code: 0, data: { today_signed: false, signed_cnt: 1 } });
      }
      if (req.url.includes('/coins/pc/signinlist')) return json(200, { errno: 0, data: { signed_today: false, points_balance: 1 } });
      if (req.url === 'https://pan.baidu.com/coins/pc/signin') return { error: 'PRIVATE_FIXTURE' };
      return json(200, { errno: 0 });
    },
    secrets: ['bduss-secret', 'PRIVATE_FIXTURE'],
  });
  assert.equal(growthSigns, 1);
  assert.match(lastText(result), /成长值：未确认/);
  assert.match(lastText(result), /积分：未确认/);
  assert.notEqual(result.notifications.at(-1).subtitle, '今日已签');
});

test('百度网盘兼容字符串/数字布尔，错误码不携带服务端自由文本', async () => {
  // signed_today / today_signed 以字符串 "false"、"1" 等形式返回时也能正确判定。
  let growthSigned = false;
  const stringFalse = await run('baidupan', {
    argument: 'signin', store: { [BAIDU_COOKIE_KEY]: 'bduss-secret' },
    http: (_method, req) => {
      if (req.url.includes('/membership/level?')) {
        if (req.url.endsWith('method=signin')) { growthSigned = true; return json(200, { error_code: 0, result: { points: 2 } }); }
        return json(200, { error_code: 0, data: { today_signed: growthSigned ? 'true' : 'false', signed_cnt: growthSigned ? 2 : 1 } });
      }
      if (req.url.includes('/coins/pc/signinlist')) return json(200, { errno: 0, data: { signed_today: '1', points_balance: 20 } });
      return json(200, { errno: 0 });
    },
  });
  assert.match(lastText(stringFalse), /成长值：已签/);
  assert.match(lastText(stringFalse), /积分：已签/);
  assert.doesNotMatch(lastText(stringFalse), /响应异常/);

  // 未知错误码只保留数字状态码，服务端自由文本不进入通知或日志。
  const unknownCode = await run('baidupan', {
    argument: 'signin', store: { [BAIDU_COOKIE_KEY]: 'bduss-secret' },
    secrets: ['bduss-secret', 'PRIVATE_FIXTURE'],
    http: (_method, req) => req.url.includes('/membership/level?')
      ? (req.url.endsWith('method=signin')
        ? json(200, { error_code: 421003, error_msg: 'PRIVATE_FIXTURE' })
        : json(200, { error_code: 0, data: { today_signed: false, signed_cnt: 0 } }))
      : json(200, { errno: 0, data: { signed_today: '1', points_balance: 9 } }),
  });
  assert.match(lastText(unknownCode), /成长值：未允许（421003）/);
  assert.equal(unknownCode.notifications.at(-1).subtitle, '部分完成');
  assert.doesNotMatch(lastText(unknownCode), /PRIVATE_FIXTURE/);
  assert.match(lastText(unknownCode), /积分：已签 · 余额 9/);
});

test('百度网盘成长值 421003 且账号未开通会员时按不适用处理，不影响积分结果', async () => {
  function handler(tag) {
    return (_method, req) => {
      if (req.url.includes('/membership/level?')) {
        if (req.url.endsWith('method=signin')) return json(200, { error_code: 421003, error_msg: 'PRIVATE_FIXTURE' });
        return json(200, { error_code: 0, data: { today_signed: false, signed_cnt: 0 } });
      }
      if (req.url.includes('/membership/user?')) {
        return json(200, { error_code: 0, user_tag: JSON.stringify(tag) });
      }
      if (req.url.includes('/coins/pc/signinlist')) return json(200, { errno: 0, data: { signed_today: 1, points_balance: 11 } });
      throw new Error('unexpected request ' + req.url);
    };
  }

  const nonMember = await run('baidupan', {
    argument: 'signin', store: { [BAIDU_COOKIE_KEY]: 'bduss-secret' },
    secrets: ['bduss-secret', 'PRIVATE_FIXTURE'],
    http: handler({ is_vip: 0, is_svip: 0, is_vipv2: 0, is_vip_v2: 0 }),
  });
  assert.match(lastText(nonMember), /成长值：未开通会员，不适用/);
  assert.match(lastText(nonMember), /积分：已签 · 余额 11/);
  assert.equal(nonMember.notifications.at(-1).subtitle, '今日已签');
  assert.doesNotMatch(lastText(nonMember), /PRIVATE_FIXTURE/);
  assert.ok(nonMember.calls.some(call => call.options.url.includes('/membership/user?')), '421003 后核对会员状态');

  const member = await run('baidupan', {
    argument: 'signin', store: { [BAIDU_COOKIE_KEY]: 'bduss-secret' },
    http: handler({ is_vip: 1, is_svip: 0 }),
  });
  assert.match(lastText(member), /成长值：未允许（421003）/);
  assert.equal(member.notifications.at(-1).subtitle, '部分完成');
});

test('拼多多采集保存登录所需字段，凭据不变时不刷新采集时间', async () => {
  const url = 'https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing&pdduid=42&access_from=home';
  const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148';
  const headers = {
    Cookie: 'pdd_user_id=42; pdd_user_uin=PRIVATE_PDD_UIN; PDDAccessToken=PRIVATE_PDD_TOKEN; pdd_vds=PRIVATE_PDD_VDS',
    accesstoken: 'PRIVATE_PDD_TOKEN',
    'anti-token': 'PRIVATE_PDD_ANTI_TOKEN_1234567890',
    etag: '"etag-1"',
    'User-Agent': ua,
    Referer: 'https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing',
  };
  const secrets = ['PRIVATE_PDD_TOKEN', 'PRIVATE_PDD_TOKEN_2', 'PRIVATE_PDD_UIN', 'PRIVATE_PDD_VDS', 'PRIVATE_PDD_ANTI_TOKEN'];
  const captured = await run('pinduoduo', {
    cookie: true, request: { url, headers }, secrets,
  });
  assert.equal(captured.calls.length, 0);
  const state = JSON.parse(captured.store[PDD_SESSION_KEY]);
  assert.equal(state.token, 'PRIVATE_PDD_TOKEN');
  assert.equal(state.uid, '42');
  assert.equal(state.cookies.pdd_user_id, '42');
  assert.equal(state.cookies.pdd_user_uin, 'PRIVATE_PDD_UIN');
  assert.equal(state.cookies.pdd_vds, 'PRIVATE_PDD_VDS');
  assert.equal(state.antiToken, 'PRIVATE_PDD_ANTI_TOKEN_1234567890');
  assert.equal(state.etag, '"etag-1"');
  assert.equal(state.ua, ua);
  assert.match(state.pageUrl, /xbrand_points_landing/);
  assert.match(captured.store['loon.signin.capturedAt.pdd'], /^\d+$/);
  assert.match(lastText(captured), /登录态已保存/);

  const same = await run('pinduoduo', {
    cookie: true, store: captured.store, request: { url, headers }, secrets,
  });
  assert.equal(same.notifications.length, 0);
  assert.equal(same.store['loon.signin.capturedAt.pdd'], captured.store['loon.signin.capturedAt.pdd']);

  const updatedStore = Object.assign({}, captured.store, { 'loon.signin.capturedAt.pdd': '1' });
  const updated = await run('pinduoduo', {
    cookie: true, store: updatedStore,
    request: {
      url,
      headers: Object.assign({}, headers, {
        Cookie: headers.Cookie.replace('PRIVATE_PDD_TOKEN', 'PRIVATE_PDD_TOKEN_2'),
        accesstoken: 'PRIVATE_PDD_TOKEN_2',
      }),
    },
    secrets,
  });
  assert.match(lastText(updated), /登录态已更新/);
  assert.notEqual(updated.store['loon.signin.capturedAt.pdd'], '1');

  const partial = await run('pinduoduo', {
    cookie: true, request: { url, headers: { Cookie: 'pdd_user_id=42; pdd_user_uin=PRIVATE_PDD_UIN' } }, secrets,
  });
  assert.equal(partial.store['loon.signin.capturedAt.pdd'], undefined);
  assert.equal(partial.notifications.length, 0);
  const incompleteStatus = await run('loginStatus', {
    argument: { check_auto_refresh: false }, store: partial.store,
    http: () => { throw new Error('incomplete session must not request'); },
  });
  assert.equal(incompleteStatus.calls.length, 0);
  assert.match(lastText(incompleteStatus), /0 有效 · 0 失效/);
  assert.match(lastText(incompleteStatus), /拼多多：未保存/);

  const completeStatus = await run('loginStatus', {
    argument: { check_auto_refresh: false }, store: captured.store, secrets,
    http: (_method, req) => {
      assert.match(req.url, /\/brand-burberry\/bybt_point\/index\?pdduid=42$/);
      return json(200, { success: true, result: { point: 1 } });
    },
  });
  assert.equal(completeStatus.calls.length, 1);
  assert.match(lastText(completeStatus), /1 有效 · 0 失效/);
  assert.match(lastText(completeStatus), /拼多多：有效 · 采集于 /);
  const malformedStatus = await run('loginStatus', {
    argument: { check_auto_refresh: false },
    store: { [PDD_SESSION_KEY]: 'PRIVATE_FIXTURE' }, secrets: ['PRIVATE_FIXTURE'],
    http: () => { throw new Error('malformed session must not request'); },
  });
  assert.equal(malformedStatus.calls.length, 0);
  assert.match(lastText(malformedStatus), /0 有效 · 0 失效/);
  assert.match(lastText(malformedStatus), /拼多多：未保存/);
});

test('拼多多先查后签并复查，不自动抽奖或点亮消费券', async () => {
  const secrets = ['PRIVATE_PDD_TOKEN', 'PRIVATE_PDD_UIN', 'PRIVATE_PDD_VDS', 'PRIVATE_PDD_ANTI_TOKEN', 'PRIVATE_FIXTURE'];
  const already = await run('pinduoduo', {
    argument: 'signin', store: pddStore(), secrets,
    http: () => json(200, pddIndex(1, { point: 123 })),
  });
  assert.equal(already.calls.length, 1);
  const indexRequest = already.calls[0].options;
  assert.match(indexRequest.url, /^https:\/\/m\.pinduoduo\.net\/proxy\/api\/api\/brand-burberry\/bybt_point\/index\?pdduid=42$/);
  assert.deepEqual(JSON.parse(indexRequest.body), { access_from: 'home', isPostRisk: true });
  assert.match(indexRequest.headers.Cookie, /PDDAccessToken=PRIVATE_PDD_TOKEN/);
  assert.match(indexRequest.headers.Cookie, /pdd_user_id=42/);
  assert.match(indexRequest.headers.Cookie, /pdd_user_uin=PRIVATE_PDD_UIN/);
  assert.equal(indexRequest.headers['anti-token'], 'PRIVATE_PDD_ANTI_TOKEN_1234567890');
  assert.equal(indexRequest.headers.ETag, '"etag-1"');
  assert.match(lastText(already), /今日已打卡/);
  assert.match(lastText(already), /积分 123/);

  let signed = false;
  const result = await run('pinduoduo', {
    argument: 'signin', store: pddStore(), secrets,
    http: (_method, req) => {
      if (req.url.includes('/manual_sign')) {
        assert.deepEqual(JSON.parse(req.body), { is_draw: false, isPostRisk: true });
        signed = true;
        return json(200, { success: true, result: { toast: 'PRIVATE_FIXTURE' } });
      }
      if (req.url.includes('/bybt_point/index')) {
        return json(200, pddIndex(signed ? 1 : 0, { point: signed ? 105 : 100 }));
      }
      throw new Error('unexpected request');
    },
  });
  assert.equal(result.calls.length, 3);
  assert.match(result.calls[1].options.url, /\/brand-burberry\/bybt_point\/manual_sign\?pdduid=42$/);
  assert.match(lastText(result), /打卡成功/);
  assert.match(lastText(result), /积分 100 → 105（\+5）/);
  assert.match(lastText(result), /连续 3 天/);
  assert.doesNotMatch(lastText(result), /PRIVATE_FIXTURE/);
  assert.doesNotMatch(JSON.stringify(result.calls), /special-sale-coupon|light-up/);

  const draw = await run('pinduoduo', {
    argument: 'signin', store: pddStore(), secrets,
    http: () => json(200, pddIndex(3, { isDraw: true })),
  });
  assert.equal(draw.calls.length, 1);
  assert.match(lastText(draw), /抽奖日/);
  assert.match(lastText(draw), /已跳过，不自动抽奖/);

  const missing = await run('pinduoduo', {
    argument: 'signin', store: pddStore(),
    http: () => json(200, { success: true, result: { point: 1 } }),
  });
  assert.equal(missing.calls.length, 1);
  assert.match(lastText(missing), /无打卡模块/);
});

test('拼多多区分登录失效、风控、网络错误和未确认结果', async () => {
  const secrets = ['PRIVATE_PDD_TOKEN', 'PRIVATE_PDD_UIN', 'PRIVATE_PDD_VDS', 'PRIVATE_PDD_ANTI_TOKEN', 'PRIVATE_FIXTURE'];
  for (const [code, expected] of [[40001, /登录失效/], [54001, /风控拦截/]]) {
    const result = await run('pinduoduo', {
      argument: 'signin', store: pddStore(), secrets,
      http: () => json(200, { success: false, error_code: code, error_msg: 'PRIVATE_FIXTURE' }),
    });
    assert.equal(result.calls.length, 1);
    assert.match(lastText(result), expected);
    assert.doesNotMatch(lastText(result), /PRIVATE_FIXTURE/);
  }

  const offline = await run('pinduoduo', {
    argument: 'signin', store: pddStore(), secrets,
    http: () => ({ error: 'PRIVATE_FIXTURE' }),
  });
  assert.equal(offline.calls.length, 2);
  assert.match(lastText(offline), /网络异常/);

  let count = 0;
  const writeOffline = await run('pinduoduo', {
    argument: 'signin', store: pddStore(), secrets,
    http: () => {
      count++;
      return count === 1 ? json(200, pddIndex(0)) : { error: 'PRIVATE_FIXTURE' };
    },
  });
  assert.equal(count, 2);
  assert.match(lastText(writeOffline), /网络异常/);
  assert.doesNotMatch(lastText(writeOffline), /打卡成功/);

  const unconfirmed = await run('pinduoduo', {
    argument: 'signin', store: pddStore(), secrets,
    http: (_method, req) => req.url.includes('/manual_sign')
      ? json(200, { success: true, result: {} })
      : json(200, pddIndex(0)),
  });
  assert.equal(unconfirmed.calls.length, 3);
  assert.equal(unconfirmed.notifications.at(-1).subtitle, '未确认');
  assert.doesNotMatch(lastText(unconfirmed), /打卡成功/);

  let signAttempts = 0;
  const already = await run('pinduoduo', {
    argument: 'signin', store: pddStore(), secrets,
    http: () => {
      signAttempts++;
      return signAttempts === 1
        ? json(200, pddIndex(0))
        : json(200, { success: false, error_msg: 'PRIVATE_FIXTURE 已打卡' });
    },
  });
  assert.equal(signAttempts, 2);
  assert.match(lastText(already), /今日已打卡/);
  assert.doesNotMatch(lastText(already), /PRIVATE_FIXTURE/);

  const noState = await run('pinduoduo', { argument: 'signin' });
  assert.equal(noState.calls.length, 0);
  assert.match(lastText(noState), /缺少登录态/);
});

test('无效任务参数不请求网络；通知抛错时每条规则仍结束一次', async () => {
  for (const [service, argument] of [
    ['bilibili', 'constructor'], ['bilibili', 'live'], ['ithome', 'https://example.org'],
    ['baidupan', 'vip'], ['aliyundrive', '__proto__'], ['pinduoduo', '__proto__'],
  ]) {
    const result = await run(service, { argument });
    assert.equal(result.calls.length, 0);
    assert.match(lastText(result), /未指定有效任务/);
  }
  const thrown = await run('bilibili', {
    argument: 'home', store: biliStore(), throwNotification: true,
    http: () => json(200, { code: 0, data: { login: true } }),
  });
  assert.equal(thrown.calls.length, 1);
});
