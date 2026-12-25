'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const read = file => readFileSync(join(__dirname, '..', file), 'utf8');
const plugin = read('Plugin/DNSQuality.plugin');
const script = read('Script/DNSQuality/dns-quality.js');
const historyKey = 'loon.dnsquality.history.v1';
const auto = { auto_enabled: true, rounds: 1, notify_auto: false };
const network = 'PRIVATE_WIFI';
const answer = { type: 'AAAA', value: '2001:db8::1' };
const flush = () => new Promise(resolve => setImmediate(resolve));

function start(arg, opts = {}) {
  const store = opts.store || {};
  const calls = [], notices = [], done = [], timers = [], logs = [];
  let pending = 0, peak = 0;
  class Clock extends Date {
    static now() { return opts.time || 1800000000000; }
  }
  const env = {
    Date: Clock, $argument: arg,
    console: { log(value) { logs.push(value); } },
    $config: { getConfig: () => JSON.stringify({ ssid: opts.ssid === undefined ? network : opts.ssid }) },
    $persistentStore: {
      read: k => store[k],
      write(v, k) {
        if (opts.fail === k) return false;
        store[k] = v;
        return true;
      }
    },
    $notification: { post(...args) { notices.push(args); if (opts.noNotify) throw Error('disabled'); } },
    $dns: opts.noDNS ? undefined : {
      query(q, callback) {
        calls.push(q);
        pending++;
        peak = Math.max(peak, pending);
        const reply = (err, extra) => {
          pending--;
          callback(err, { protocol: q.protocol, fromCache: false, answers: [answer], ...extra });
        };
        if (opts.respond) opts.respond(q, reply);
        else queueMicrotask(() => reply(null));
      }
    },
    setTimeout(fn, ms) { timers.push({ fn, ms }); },
    $done(result) { done.push(result); }
  };
  runInNewContext(script, env, { timeout: 500 });
  return { store, calls, notices, done, timers, logs, peak: () => peak, runs: () => JSON.parse(store[historyKey]).runs };
}

async function run(arg, options) {
  const result = start(arg, options);
  for (const timer of result.timers) if (timer.ms === 15000) timer.fn();
  await flush();
  assert.equal(result.done.length, 1);
  return result;
}

test('插件仅监听网络变化和手动入口，默认一轮，无定时、改写或 HTTP 上传', () => {
  assert.equal((plugin.match(/^network-changed /gm) || []).length, 1);
  assert.equal((plugin.match(/^generic /gm) || []).length, 2);
  assert.match(plugin, /"export".*查看并导出 DNS 报告/);
  assert.doesNotMatch(plugin, /"report"/);
  assert.match(plugin, /rounds = select,1,2,type=number/);
  assert.match(plugin, /enable=\$\{auto_enabled\}/);
  assert.doesNotMatch(plugin, /^(cron|\[(Host|General|Mitm|Rule)\])/im);
  assert.doesNotMatch(script, /\$httpClient|\$config\.set|\.remove\(/);
  const urls = [...plugin.matchAll(/script\("([^"]+)"/g)].map(m => m[1]);
  assert.equal(urls.length, 3);
  for (const url of urls) {
    const path = new URL(url);
    assert.equal(path.pathname, '/DavisDing/public_file/main/Loon/Script/DNSQuality/dns-quality.js');
    assert.ok(script.startsWith('// 版本：' + path.searchParams.get('v')));
  }
});

test('连续事件只运行最后一次，默认静默，手动测速和切换不同网络不被冷却阻挡', async () => {
  const store = {};
  const a = start(auto, { store }), b = start(auto, { store });
  assert.equal(b.calls.length, 0);
  a.timers[0].fn();
  b.timers[0].fn();
  await flush();
  assert.equal(a.calls.length, 0);
  assert.equal(a.done.length, 1);
  assert.equal(b.calls.length, 24);
  assert.equal(b.done.length, 1);
  assert.equal(b.peak(), 3);
  assert.equal(b.notices.length, 0);
  assert.match(b.logs.join(''), /阿里 DoQ/);
  assert.equal((await run(auto, { store })).calls.length, 0);
  assert.equal((await run({ rounds: 1 }, { store })).calls.length, 24);
  const other = await run({ ...auto, notify_auto: true }, { store, ssid: 'SECOND_PRIVATE' });
  assert.equal(other.notices.length, 1);
  assert.equal(other.calls.length, 24);
  const back = await run(auto, { store });
  assert.deepEqual(back.runs().map(r => r.id), [1, 1, 2, 1]);
  assert.equal((await run(auto, { store, time: 1800001800000 })).calls.length, 24);
});

test('两轮使用六个不同域名，包含当前配置、系统、普通和加密解析，完成后不再查询', async () => {
  const r = await run({ ...auto, rounds: 2 });
  assert.equal(r.calls.length, 48);
  assert.equal(new Set(r.calls.map(q => q.domain)).size, 6);
  assert.deepEqual(new Set(r.calls.map(q => q.protocol)), new Set(['auto','udp','doh','doh3','quic']));
  assert.ok(r.calls.some(q => q.server === 'system'));
  assert.ok(r.runs()[0].rows.every(row => row.length === 6));
  r.timers.find(t => t.ms === 90000).fn();
  assert.equal(r.done.length, 1);
  assert.equal(r.calls.length, 48);
});

test('不把缓存、超时、空响应、CNAME、协议不符或错误当作成功，保留失败记录', async () => {
  const r = await run({ rounds: 1 }, { respond(q, reply) {
    if (q.protocol === 'auto') return reply(null, { fromCache: true });
    if (q.server === 'system') return reply({ code: 'TIMEOUT', message: network });
    if (q.protocol === 'doh') return reply(null, { protocol: 'udp' });
    if (q.protocol === 'doh3') return reply(null, { answers: [] });
    if (q.protocol === 'quic') return reply(null, { answers: [{ type: 'CNAME', value: network }] });
    if (q.server === '223.5.5.5') throw Error(network);
    reply(null);
  }});
  assert.deepEqual(r.runs()[0].rows.map(row => row[0]), [-1,-2,-3,0,-3,-3,-3,-3]);
  assert.match(r.done[0].content, /完整样本不足/);
  assert.match(r.logs[0], /当前配置  全部缓存/);
  assert.match(r.logs[0], /系统  无成功响应  0\/3  \[超时 \/ 超时 \/ 超时\]/);
  assert.doesNotMatch(JSON.stringify([r.notices, r.store, r.logs]), /PRIVATE_WIFI|2001:db8/);
});

test('汇总显示中位数，慢但完整的样本优于不完整样本', async () => {
  const opts = { time: 1800000000000 };
  const delays = [400, 20, 30];
  opts.respond = (q, reply) => {
    if (q.protocol === 'auto') opts.time += delays.shift();
    else if (q.server === 'system') opts.time += 90;
    else if (q.domain === 'www.qq.com') return reply({ code: 'TIMEOUT' });
    reply(null);
  };
  const r = await run({ rounds: 1 }, opts);
  assert.match(r.notices[0][0], /最快 · 当前配置 30 ms/);
  assert.match(r.notices[0][1], /当前配置 30 ms · 成功 18\/24/);
  assert.equal(r.notices[0].length, 3);
  assert.ok(r.notices[0].every(s => !s.includes('\n')));
  assert.match(r.logs[0], /当前配置  30 ms  3\/3  \[400 \/ 20 \/ 30\]/);
  assert.match(r.done[0].content, /当前配置  30 ms/);
});

test('报告和导出不联网，最多十次且不暴露名称、散列字段、地址或原始响应', async () => {
  const store = {};
  assert.match((await run('report', { store })).done[0].title, /暂无记录/);
  for (let i = 0; i < 11; i++) await run({ rounds: 1 }, { store, ssid: i ? network : '' });
  const report = await run('report', { store });
  assert.equal(report.calls.length, 0);
  assert.equal(report.notices[0].length, 3);
  assert.match(report.done[0].content, /当前为网络 1/);
  assert.doesNotMatch(report.logs[0], /CSV 开始/);
  const r = await run('export', { store, noNotify: true });
  assert.equal(r.calls.length, 0);
  assert.ok(r.logs[0].includes(r.done[0].content));
  const [details, csv] = r.logs[0].split('--- CSV 开始 ---\n');
  assert.match(details, /共 11 次 · 最近 10 次/);
  assert.equal((details.match(/  3\/3  \[/g) || []).length, 8);
  assert.match(csv, /\n--- CSV 结束 ---$/);
  assert.equal(csv.split('\n--- CSV 结束 ---')[0].split('\n').length, 12);
  assert.doesNotMatch(JSON.stringify([r.done, r.notices, r.logs]), /PRIVATE_WIFI|2001:db8|seed|ssid|www\.|https:|223\.5/);
  assert.equal(r.runs()[0].id, 0);
  await run('report', { store, time: 1800000000000 + 31 * 86400000 });
  assert.equal(r.runs().length, 0);
});

test('历史最多 60 次，未识别网络不推定为蜂窝', async () => {
  const r = await run(auto, { ssid: null });
  const db = JSON.parse(r.store[historyKey]);
  db.runs = Array(60).fill(db.runs[0]);
  r.store[historyKey] = JSON.stringify(db);
  const again = await run(auto, { store: r.store, ssid: null, time: 1800000060000 });
  assert.equal(again.runs().length, 60);
  assert.match((await run('export', { store: r.store })).done[0].content, /,unknown,auto,/);
});

test('网络中途改变或超时不保存混合结果，迟到的回调不重复结束', async () => {
  const opts = { respond(q, reply) { opts.ssid = 'changed'; reply(null); } };
  const split = await run({ rounds: 1 }, opts);
  assert.equal(split.calls.length, 8);
  assert.equal(split.store[historyKey], undefined);
  const pending = [];
  const r = start({ rounds: 1 }, { respond(q, reply) { pending.push(reply); } });
  r.timers.find(t => t.ms === 90000).fn();
  for (const reply of pending) reply(null);
  await flush();
  assert.equal(r.store[historyKey], undefined);
  assert.equal(r.done.length, 1);
  assert.equal(r.calls.length, 3);
});

test('无效参数、禁用、缺失 API 和存储损坏不发请求，写入失败明确提示', async () => {
  for (const arg of [undefined, 'oops', { rounds: 3 }, { ...auto, auto_enabled: false }]) {
    assert.equal((await run(arg)).calls.length, 0);
  }
  assert.equal((await run({ rounds: 1 }, { noDNS: true })).calls.length, 0);
  const store = { [historyKey]: 'malformed' };
  assert.equal((await run({ rounds: 1 }, { store })).calls.length, 0);
  assert.equal(store[historyKey], 'malformed');
  const r = await run({ rounds: 1 }, { fail: historyKey, noNotify: true });
  assert.match(r.done[0].title, /未能完成/);
});
