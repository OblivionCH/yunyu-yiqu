# 云屿弈趣（Yunyu Yiqu）

模块化棋牌小游戏集合：**五子棋、中国象棋、围棋、数独、跳棋**。同一套前端可运行于浏览器、Android APK，并为后续微信小程序 / 多人联网预留了平台适配层与中继协议。

## 目录结构

```
web/                    前端（原生 ES + Canvas，无重框架）
  index.html / app.js   应用壳：只认 GameRegistry，不硬编码任何游戏
  core/                 平台适配、网络、升级、音效、注册中心
  games/<id>/           每个游戏独立目录：engine.js（规则/AI/绘制）+ index.js（manifest）
  games/_template/      新游戏模板：复制目录 + 在 games/index.js 追加一行即可
android/…/LanServer.java  APK 内置局域网大厅（协议 v2 + UDP 发现，纯 Java 可 JVM 回归测试）
server/index.js         Node.js + ws 房间中继 + UDP 自动发现（网页版/电脑棋社/公网；手机之间不再必需）
android/                Capacitor Android 工程（含原生升级插件 YiqiNativePlugin）
tools/                  构建、发版、图标与端到端测试脚本
releases/version.json   GitHub 版本清单（含 SHA-256 与大小）
releases/notes/         各版本更新说明
.github/workflows/      打 v* tag 自动构建签名 APK、发布 Release、更新清单
```

## 本地运行

```bash
# 1. 启动棋社服务（同时提供网页版与 WebSocket 联机；UDP 3001 用于局域网自动发现）
cd server && npm install && npm start

# 2. 浏览器打开
http://本机局域网IP:3000/
```

### 让手机发现电脑棋社（防火墙放行，可选但推荐）

电脑开局时，手机默认通过 UDP 广播/探测发现电脑棋社；Windows 防火墙默认会拦截局域网发来的入站 UDP 探测包，导致手机「扫描附近棋友」找不到电脑（但手动输入 IP 仍可用，因为单播 TCP 不受影响）。以管理员身份运行一次 `tools/add-firewall-rules.ps1` 即可放行（TCP 3000 + UDP 3001，仅专用/域网络）。即使不放行，v1.0.5 起手机端会在 UDP 发现无果时自动做 HTTP 单播子网扫描兜底（用本机 IP 推导 /24 网段探测各主机 3000 端口的 `/health`），约 3–20 秒内也能自动找到电脑棋社。

### 手机之间直接联机（不需要电脑）

从 v1.0.3 起，每台安装 APK 的手机 / 平板**自带局域网大厅**：打开游戏后原生层就在本机启动 WebSocket 大厅（默认 TCP 3000）与 UDP 发现（3001），同网段设备互相发现后按固定规则自动选出「大厅主机」并让其余设备连过来：

1. 局域网内有电脑棋社服务（`server/index.js`）时优先连它，兼容原来的电脑开局方式；
2. 否则在包括本机在内的所有设备里，选 `deviceId` 字典序最小的一台当主机；只有一台设备时自己就是主机。

所以同一 Wi-Fi（或同一手机热点）下，两台设备都打开「云屿弈趣」，几秒内就会在彼此的「在线棋友」列表里出现，点一下即可邀请，对方接受直接开局；对局中锁定主机不会中途迁移，主机离开后其余设备会自动重选主机并回到可重新邀请的状态。无需电脑、无需填写任何地址。若路由器开启了 AP 隔离（访客 Wi-Fi 常见），设备之间无法互通，可改用其中一台开手机热点让另一台连接。

浏览器网页版与跨网段 / 公网联机仍可运行 Node 服务：`cd server && npm install && npm start`，浏览器打开 `http://本机局域网IP:3000/`；APK 联机面板也保留「手动指定电脑棋社」用于跨网段（如 `wss://your-domain/ws`）。注意 v1.0.3 首次启动会清理旧版遗留的手动地址，避免覆盖自动互联。

## Android APK

```bash
bash tools/build-apk.sh release   # 需要 .tools/jdk21 与 .tools/android-sdk，签名密钥 .tools/yiqi-release.jks
```

- 包名 `club.yunyu.yiqu`，应用名「云屿弈趣」
- 内置全部网页资源，离线可玩；**联机时每台设备内置大厅（`LanServer.java`：Java-WebSocket + UDP 发现），同一 Wi-Fi 下手机/平板自动发现并选举主机，无需电脑**
- 原生插件 `YiqiNativePlugin`：启动内置大厅、缓存同网段设备、旧版 UDP 探测兼容、多镜像下载、SHA-256 校验、系统安装、读取真实版本号
- 依赖：`org.java-websocket:Java-WebSocket:1.5.7`（构建时经阿里云 / Maven Central 拉取）

## 版本与升级（GitHub 自动维护）

发布新版本只需三步：

```bash
npm run bump -- 1.0.1 --notes "本次更新说明"   # 同步 package.json / versionCode / versionName / updater.config.js，写入更新说明
git add -A && git commit -m "release: v1.0.1"
git tag v1.0.1 && git push origin main --tags
```

GitHub Actions（`Release APK`）随后自动完成：

1. 从仓库 Secrets 恢复签名密钥，构建已签名的 release APK
2. 生成 `releases/version.json`（版本号、versionCode、大小、SHA-256、更新说明）
3. 创建 GitHub Release：上传 `yunyu-yiqu-<版本>.apk` 与 `version.json`
4. 把 `version.json` 提交回 `main` 分支

客户端升级逻辑：

- 启动静默检查 + 手动点击「检查更新」；版本用原生 `versionCode`（优先）与 `versionName` 判断
- 版本清单优先走镜像的 `releases/latest/download/version.json`，GitHub raw 仅兜底
- 发现新版本自动（或点击检查后立即）按镜像顺序 HEAD 测速、下载、校验 SHA-256 与大小，失败自动切换下一个镜像
- 支持用户添加自定义镜像模板（`{repo} {version} {tag} {file}`），可在「版本与升级」面板管理
- 下载完成后调起系统安装器；首次安装需允许「安装未知来源应用」

### 仓库 Secrets（已配置）

| Secret | 说明 |
| --- | --- |
| `YIQI_KEYSTORE_BASE64` | `.tools/yiqi-release.jks` 的 Base64 |
| `YIQI_STORE_PASSWORD` | 密钥库密码 |
| `YIQI_KEY_ALIAS` | 密钥别名（`yiqi`） |
| `YIQI_KEY_PASSWORD` | 密钥密码 |

> 所有升级版本必须沿用同一把签名密钥，否则 Android 会拒绝覆盖安装。

### 同步到「云屿」软件中心（本机 8787）

除 GitHub Release 外，「云屿弈趣」也上架在本机资源站「云屿」（`F:/文件服务器`，端口 8787）的软件中心，包名 `club.yunyu.yiqu`，渠道 `stable`：

- 应用落地页：`http://127.0.0.1:8787/a/club.yunyu.yiqu`
- 更新日志：`http://127.0.0.1:8787/apps/changelog?pkg=club.yunyu.yiqu`
- 更新器契约（公开只读）：`GET /api/apps/club.yunyu.yiqu/latest?channel=stable&versionCode=103`、`GET /api/apps/club.yunyu.yiqu/download/<releaseId>`、Atom `/feed/apps/club.yunyu.yiqu.xml`

每次 GitHub 发布完成后，把新版本同步上架到软件中心只需一条命令：

```bash
npm run publish:mchub            # 默认上传 dist/yunyu-yiqu-<版本>.apk（CI 产物），自动读取版本号与更新说明
npm run publish:mchub -- --dry-run   # 先看计划；--force 允许强制重传；--json 输出机器可读结果
```

脚本 `tools/publish-mchub.mjs` 的行为：读取 `android/app/build.gradle` 的 `versionName`/`versionCode` 与 `releases/version.json` 的更新说明 → 首次运行时创建应用并上传印章图标 → 上传 APK 生成草稿 → 上架 → 回读 `/latest` 校验版本与 SHA-256。幂等：软件中心已上架版本号不低于本次版本时直接跳过（退出码 0）。发布账号从 `~/.mchub-android/sync.env` 读取（`MCHUB_API_URL` / `MCHUB_ADMIN_USER` / `MCHUB_ADMIN_PASS`，即云屿发布账号 `apk-sync`），也可用环境变量或 `--api/--username/--password` 覆盖；`--no-env-file` 可忽略该文件。其它参数：`--apk`、`--changelog`、`--icon`、`--no-icon`、`--channel`、`--no-publish`、`--update-info`（同步名称/简介）、`--icon-only`（只更新图标/信息，不上传 APK）。云屿服务需处于运行状态（`F:/文件服务器` 的 `scripts\start-hidden.bat`）。

> 图标由 `tools/make-icons.py` 生成。注意不要用 `simsunb.ttf`（SimSun-ExtB 只含扩展 B 区汉字，会把「弈」画成方框）——脚本已改用微软雅黑粗体等含常用汉字的字体；v1.0.3 的 APK 内启动图/桌面图标仍是旧字体产物，将在下一个版本（重新构建）中修复，软件中心里的应用图标已先行修正。

> 版本号约束：软件中心要求同一应用同一渠道内新版本 `versionCode` 严格递增；`npm run bump` 每次 +1，天然满足。若想发布后自动同步（类似云屿客户端的定时同步），可再为本仓库加一个本机计划任务，按 `releases/version.json` 拉取 GitHub 新版本并调用 `npm run publish:mchub`。

## 测试

```bash
node tools/test-relay.js         # 联机中继协议（12 项）
node tools/test-presence.js      # 在线列表与邀请协议（13 项）
node tools/test-discovery.js     # UDP 局域网自动发现（电脑棋社服务）
node tools/test-lanserver.js     # APK 内置大厅（Java LanServer）协议 + UDP 发现缓存（38 项，自动下载依赖并编译）
CDP=http://127.0.0.1:9333 node tools/test-p2p.js           # 无电脑联机：选举规则 + 模拟原生双端迁移/邀请/锁定/主机离线回落（30 项）
CDP=http://127.0.0.1:9333 node tools/test-web.js           # Web 与手机/平板响应式（0 控制台错误）
CDP=http://127.0.0.1:9333 node tools/test-discovery-ui.js  # 模拟原生端自动发现流程（旧版电脑棋社兼容）
CDP=http://127.0.0.1:9333 node tools/test-updater.js       # 升级清单、镜像自动切换与 SHA-256 校验
CDP=http://127.0.0.1:9333 node tools/test-invite-ui.js     # 双端真实邀请与开局 UI
```
