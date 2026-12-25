// 版本：2026.12.26.1
// 修改时间：2026-12-26 00:30 +08:00
// 航旅纵横：umehome / umerp 的 native 接口，沿用原插件的 rpid 判断返回 404。
(function () {
  'use strict';
  var headers = ($request && $request.headers) || {};
  var rpid = String(headers.rpid || headers.Rpid || '');
  if (rpid.indexOf('1000002') !== -1 || rpid.indexOf('1000019') !== -1) {
    $done({ status: 'HTTP/1.1 404 Not Found' });
  } else {
    $done({});
  }
})();
