'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
const plugin = readFileSync(join(root, 'Plugin/AdBlockSupplement.plugin'), 'utf8');
const script = readFileSync(join(root, 'Script/AdBlockSupplement/umetrip-native.js'), 'utf8');

test('补充插件只包含 MITM、URL 规则、Rewrite 和航旅脚本，不写 DNS/定时', () => {
  assert.match(plugin, /^#!name = /m);
  assert.match(plugin, /^#!loon_version = 3\.5\.1\(998\)$/m);
  assert.match(plugin, /^\[Mitm\]$/m);
  assert.doesNotMatch(plugin, /^\[(General|Host)\]$/m);
  assert.doesNotMatch(plugin, /^(cron|dns-server|doh-server|doh3-server|doq-server)\b/m);
  assert.doesNotMatch(plugin, /\$httpClient|\$config\.set/);
});

test('MITM 覆盖漏掉的汽水音乐与航旅纵横主机', () => {
  const m = plugin.match(/^hostname = (.+)$/m);
  assert.ok(m);
  const hosts = m[1].split(',').map(s => s.trim());
  for (const h of ['api5-hl.qishui.com', 'discardrp.umetrip.com', 'umestartup.umetrip.com', 'umerp.umetrip.com', 'umehome.umetrip.com']) {
    assert.ok(hosts.includes(h), h);
  }
});

test('航旅 URL-REGEX 同时匹配 http/https、discardrp/umestartup 和 native 路径，不误伤其它路径', () => {
  const m = plugin.match(/^URL-REGEX,\s*"(.+)",\s*REJECT$/m);
  assert.ok(m);
  const re = new RegExp(m[1]);
  for (const u of [
    'https://discardrp.umetrip.com/gateway/api/umetrip/native',
    'http://umestartup.umetrip.com/gateway/api/umetrip/native',
    'https://umestartup.umetrip.com/gateway/api/umetrip/native?x=1'
  ]) assert.ok(re.test(u), u);
  for (const u of [
    'https://umerp.umetrip.com/gateway/api/umetrip/native',
    'https://umehome.umetrip.com/gateway/api/umetrip/native',
    'https://umerp.umetrip.com/gateway/api/umetrip/native2',
    'https://umerp.umetrip.com/gateway/api/umetrip/other',
    'https://umerp.umetrip.com.evil.example/gateway/api/umetrip/native',
    'https://example.com/https://umerp.umetrip.com/gateway/api/umetrip/native'
  ]) assert.ok(!re.test(u), u);
});

test('汽水 Rewrite 只针对 api5-hl 的广告接口，不碰旧主机或内容接口', () => {
  const regexes = [...plugin.matchAll(/^request if \$\{url\} ~= \/(.+)\/i then reject_dict\(200\)$/gm)].map(m => new RegExp(m[1], 'i'));
  assert.equal(regexes.length, 7);
  for (const u of [
    'https://api5-hl.qishui.com/luna/ads/splash?x=1',
    'https://api5-hl.qishui.com/luna/media_ads?x=1',
    'https://api5-hl.qishui.com/luna/commerce/upsells_config?x=1',
    'https://api5-hl.qishui.com/luna/commerce/v2/commerce_info?x=1'
  ]) assert.ok(regexes.some(re => re.test(u)), u);
  for (const u of [
    'https://api5-lq.qishui.com/luna/ads/splash',
    'https://api5-hl.qishui.com/luna/adsx',
    'https://api5-hl.qishui.com/luna/feed/song-tab?x=1',
    'https://api5-hl.qishui.com/luna/me?x=1'
  ]) assert.ok(regexes.every(re => !re.test(u)), u);
});

test('航旅脚本沿用原插件 rpid 判断，返回 404 或放行且只 $done 一次', () => {
  function doneFor(headers) {
    const done = [];
    runInNewContext(script, { $request: { headers }, $done(r) { done.push(r); } });
    assert.equal(done.length, 1);
    return done[0];
  }
  assert.equal(doneFor({ rpid: '1000002' }).status, 'HTTP/1.1 404 Not Found');
  assert.equal(doneFor({ Rpid: '1000019' }).status, 'HTTP/1.1 404 Not Found');
  assert.equal(Object.keys(doneFor({ rpid: '1000017' })).length, 0);
  assert.equal(Object.keys(doneFor({})).length, 0);
});

test('插件脚本地址带版本且与脚本头部一致', () => {
  const m = plugin.match(/script\("([^"]*umetrip-native\.js\?v=([^"]+))"/);
  assert.ok(m);
  assert.equal(new URL(m[1]).pathname, '/DavisDing/public_file/main/Loon/Script/AdBlockSupplement/umetrip-native.js');
  assert.ok(script.startsWith('// 版本：' + m[2]));
});
