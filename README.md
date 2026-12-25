# 云屿弈趣（Yunyu Yiqu）

模块化棋牌小游戏集合：**五子棋、中国象棋、围棋、数独、跳棋**。同一套前端可运行于浏览器、Android APK，并为后续微信小程序 / 多人联网预留了平台适配层与中继协议。

## 目录结构

```
web/                    前端（原生 ES + Canvas，无重框架）
  index.html / app.js   应用壳：只认 GameRegistry，不硬编码任何游戏
  core/                 平台适配、网络、升级、音效、注册中心
  games/<id>/           每个游戏独立目录：engine.js（规则/AI/绘制）+ index.js（manifest）
  games/_template/      新游戏模板：复制目录 + 在 games/index.js 追加一行即可
server/index.js         Node.js + ws 局域网/公网房间中继 + UDP 自动发现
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

同一 Wi-Fi 下安装 APK 后**无需填写服务器地址**：应用启动会向局域网广播 UDP 探测包，棋社服务应答后自动连接并出现在「在线棋友」列表。若需要跨网段或公网联机，可在联机面板手动填写地址（如 `wss://your-domain/ws`）——手动地址优先于自动发现。

## Android APK

```bash
bash tools/build-apk.sh release   # 需要 .tools/jdk21 与 .tools/android-sdk，签名密钥 .tools/yiqi-release.jks
```

- 包名 `club.yunyu.yiqu`，应用名「云屿弈趣」
- 内置全部网页资源，离线可玩；联机时自动发现局域网棋社
- 原生插件 `YiqiNativePlugin`：UDP 广播发现、多镜像下载、SHA-256 校验、系统安装、读取真实版本号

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

## 测试

```bash
node tools/test-relay.js         # 联机中继协议（12 项）
node tools/test-presence.js      # 在线列表与邀请协议（13 项）
node tools/test-discovery.js     # UDP 局域网自动发现
CDP=http://127.0.0.1:9333 node tools/test-web.js           # Web 与手机/平板响应式（0 控制台错误）
CDP=http://127.0.0.1:9333 node tools/test-discovery-ui.js  # 模拟原生端自动发现流程
CDP=http://127.0.0.1:9333 node tools/test-updater.js       # 升级清单、镜像自动切换与 SHA-256 校验
CDP=http://127.0.0.1:9333 node tools/test-invite-ui.js     # 双端真实邀请与开局 UI
```
