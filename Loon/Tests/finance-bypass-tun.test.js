'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const root = join(__dirname, '..');
const plugin = readFileSync(join(root, 'Plugin/FinanceBypassTun.plugin'), 'utf8');

const expected = [
  '*.ecitic.com', '*.citicbank.com', '*.citicbank.cn',
  '*.bankcomm.com', '*.bankcomm.cn', '*.bocom.cn',
  '*.ccb.com', '*.ccb.cn',
  '*.spdbccc.com.cn', '*.spdbccc.cn', '*.spdb.com.cn',
  '*.cmbchina.com', '*.cmbimg.cn', '*.cmbimg.com',
  '*.abchina.com.cn'
];

test('金融App绕过TUN插件只声明 [General] 绕过项，不包含规则/脚本/MITM', () => {
  assert.match(plugin, /^#!name = 金融App绕过TUN$/m);
  assert.match(plugin, /^\[General\]$/m);
  assert.doesNotMatch(plugin, /^\[(Rule|Rewrite|Script|Mitm|Host)\]$/m);
  assert.doesNotMatch(plugin, /\$httpClient|\$config\.set|\$done|script\("/);
  assert.doesNotMatch(plugin, /^(cron|dns-server|doh-server|doh3-server|doq-server)\b/m);
});

test('bypass-tun 与 skip-proxy 使用同一组金融域名，均覆盖已实测 App', () => {
  const bypass = plugin.match(/^bypass-tun = (.+)$/m);
  const skip = plugin.match(/^skip-proxy = (.+)$/m);
  assert.ok(bypass && skip);
  const bypassList = bypass[1].split(',').map(s => s.trim());
  const skipList = skip[1].split(',').map(s => s.trim());
  assert.deepEqual(bypassList, expected);
  assert.deepEqual(skipList, expected);
});

test('绕过列表仅包含银行/信用卡官方域名，不包含通用域名或第三方域名', () => {
  const bypass = plugin.match(/^bypass-tun = (.+)$/m)[1].split(',').map(s => s.trim());
  for (const domain of bypass) {
    assert.ok(expected.includes(domain), domain);
  }
  for (const bad of ['*.com', '*.cn', '*', '*.com.cn', 'localhost']) {
    assert.ok(!bypass.includes(bad), bad);
  }
});
