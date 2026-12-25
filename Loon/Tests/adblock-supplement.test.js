'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const root = join(__dirname, '..');
const plugin = readFileSync(join(root, 'Plugin/AdBlockSupplement.plugin'), 'utf8');

test('补充插件使用通用名称，只包含 MITM、URL 规则、Rewrite，不写 DNS/定时', () => {
  assert.match(plugin, /^#!name = 去广告补充规则$/m);
  assert.match(plugin, /^#!loon_version = 3\.5\.1\(998\)$/m);
  assert.match(plugin, /^\[Mitm\]$/m);
  assert.doesNotMatch(plugin, /^\[(General|Host|Script)\]$/m);
  assert.doesNotMatch(plugin, /^(cron|dns-server|doh-server|doh3-server|doq-server)\b/m);
  assert.doesNotMatch(plugin, /\$httpClient|\$config\.set|script\("/);
});

test('MITM 覆盖漏掉的汽水音乐与航旅纵横主机，不重新加入已回退的 umehome/umerp', () => {
  const m = plugin.match(/^hostname = (.+)$/m);
  assert.ok(m);
  const hosts = m[1].split(',').map(s => s.trim());
  for (const h of ['api5-hl.qishui.com', 'discardrp.umetrip.com', 'umestartup.umetrip.com']) {
    assert.ok(hosts.includes(h), h);
  }
  assert.ok(!hosts.includes('umehome.umetrip.com'));
  assert.ok(!hosts.includes('umerp.umetrip.com'));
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
