# Third-party notice

`ithome.js` contains the CryptoJS bundle and the IT之家 request-signing logic taken from
`chavyleung/scripts` (`ithome/ithome.js`, Git blob `9b582f587b0aa8e6bafd4a76b57272d2395b39ed`).
That repository is distributed under GPL-3.0. CryptoJS is distributed under MIT. The GPL-3.0
license text for the upstream-derived scripts is included in `LICENSE`.

The B站/阿里云盘 protocol constants and request shapes were checked against:

- `chavyleung/scripts` (`bilibili/bilibili.js`, `ithome/ithome.js`)
- `lowking/Scripts` (`bilibili/privilegeReceive.js`, `ali/aliYunPanCheckIn.js`)
- `Stonewuu/aliyundrive_autosign` (`autoSign.js`, reward/task/VIP day claim shapes)
- `ZenmoFeiShi/Qx` (`pdddk.js`, v1.2.0, Pinduoduo sign-in request shapes and response fields)
- public community API documentation and independently maintained Baidu Netdisk scripts cited in `README.md`

`ZenmoFeiShi/Qx` states that its scripts are for personal study and use and must not be redistributed. The Pinduoduo Loon implementation here is an independent adaptation for this project; review the upstream terms and obtain permission before republishing it.

The project does not include real cookies, tokens, user hashes, request captures, or other account data.
