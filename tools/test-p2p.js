/* 无电脑联机（设备内置大厅 + 自动主机选举）自测
 *  1) 纯逻辑：选举规则（电脑棋社优先 / deviceId 最小者 / 自己唯一时自任主机 / 顺序无关）
 *  2) 模拟 APK 原生环境：本机大厅上线 → 附近设备出现后自动迁移大厅 → 对方出现在在线列表并邀请开局
 *     → 房间内锁定不迁移 → 主机离开后自动回落本机并清空旧房间
 * 依赖：主 server（127.0.0.1:3000）与 Chrome 调试端口（CDP，默认 9333）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');
const { spawn } = require('child_process');

const CDP = process.env.CDP || 'http://127.0.0.1:9333';
const APP_URL = process.env.APP_URL || 'http://127.0.0.1:3000/';
const SELF_PORT = 3200;
const SELF_URL = 'ws://127.0.0.1:' + SELF_PORT + '/ws';
const PEER_PORT = 3100;
const PEER_URL = 'ws://127.0.0.1:' + PEER_PORT + '/ws';
const ROOT = path.resolve(__dirname, '..');
const wait = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
const check = (cond, label) => { console.log((cond ? 'OK: ' : 'FAIL: ') + label); if (!cond) failed++; };

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let b = '';
      res.on('data', d => b += d);
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

/* ───────── 第一部分：选举规则纯逻辑 ───────── */
function testElectionUnit() {
  const listeners = {};
  const sandbox = {
    console,
    URLSearchParams,
    setTimeout, clearTimeout, setInterval, clearInterval,
    location: { search: '', protocol: 'http:', host: '127.0.0.1:3000', hostname: '127.0.0.1', port: '3000', pathname: '/' },
    navigator: {},
    localStorage: {
      _m: {},
      getItem(k) { return Object.prototype.hasOwnProperty.call(this._m, k) ? this._m[k] : null; },
      setItem(k, v) { this._m[k] = String(v); },
      removeItem(k) { delete this._m[k]; }
    }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'web', 'core', 'platform.js'), 'utf8'), sandbox);
  const P = sandbox.Platform;
  const info = { port: 3000, deviceId: 'dddd0000', name: '我的平板', lanIp: '192.168.1.5' };
  const peerA = { host: '192.168.1.8', port: 3000, deviceId: 'aaaa0000', embedded: true, desktop: false, name: '朋友的手机' };
  const peerSelf = { host: '192.168.1.5', port: 3000, deviceId: 'dddd0000', embedded: true, desktop: false, name: '我的平板' };
  const desktop = { host: '192.168.1.2', port: 3000, deviceId: '', embedded: false, desktop: true, name: '电脑棋社' };

  const c1 = P.buildCandidates(info, [peerA, peerSelf]);
  check(c1.length === 2 && c1.some(c => c.isSelf) && c1.filter(c => c.isSelf).length === 1, '候选列表包含本机且过滤掉发现列表里的自己');
  const h1 = P.chooseLobbyHost(c1);
  check(h1.host === '192.168.1.8:3000' && h1.deviceId === 'aaaa0000' && !h1.isSelf, '两台手机时选 deviceId 最小者当主机');
  const h1r = P.chooseLobbyHost(c1.slice().reverse());
  check(h1r.host === h1.host, '选举结果与候选顺序无关（各设备独立算出同一主机）');

  const c2 = P.buildCandidates(info, [{ host: '192.168.1.8', port: 3000, deviceId: '', embedded: false, desktop: true, name: '电脑棋社' }]);
  const h2 = P.chooseLobbyHost(c2);
  check(h2.desktop === true && h2.host === '192.168.1.8:3000', '电脑棋社服务优先于手机主机的候选');

  const c3 = P.buildCandidates(info, []);
  const h3 = P.chooseLobbyHost(c3);
  check(h3.isSelf && h3.host === '127.0.0.1:3000', '只有本机时自己担任大厅主机（连本机 127.0.0.1）');

  check(P.lobbyKey({ host: 'a:3000', deviceId: 'x', desktop: false }) !== P.lobbyKey({ host: 'a:3000', deviceId: 'x', desktop: true }),
    '大厅标识区分内置设备与电脑棋社（主机类型变化会触发切换）');
  check(P.chooseLobbyHost([]) === null, '空候选返回 null');
}

/* ───────── 第二部分：Chrome 模拟原生双端流程 ───────── */
async function openTab() {
  const tab = await (await fetch(CDP + '/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 1; const pending = new Map(); const errors = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  };
  const call = (method, params) => new Promise(res => { const id = seq++; pending.set(id, res); ws.send(JSON.stringify({ id, method, params: params || {} })); });
  const evalJS = async expr => {
    const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r && r.exceptionDetails) errors.push('EVAL: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r && r.result ? r.result.value : undefined;
  };
  return { tab, ws, call, evalJS, errors };
}

function waitHealth(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    (function poll() {
      getJson(url).then(() => resolve()).catch(() => {
        if (Date.now() > deadline) reject(new Error('服务未就绪: ' + url));
        else setTimeout(poll, 200);
      });
    })();
  });
}

(async () => {
  testElectionUnit();

  /* 启动「朋友的手机」的大厅（第二台 Node 中继，模拟另一台设备的内置大厅） */
  const peerProc = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { PORT: String(PEER_PORT), DISCOVERY_PORT: '3199' }),
    stdio: 'ignore'
  });
  /* 本机内置大厅用独立端口上的全新中继模拟（与主服务 3000 上可能存在的旧连接隔离） */
  const selfProc = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { PORT: String(SELF_PORT), DISCOVERY_PORT: '3198' }),
    stdio: 'ignore'
  });
  await waitHealth('http://127.0.0.1:' + PEER_PORT + '/health', 5000);
  await waitHealth('http://127.0.0.1:' + SELF_PORT + '/health', 5000);

  const T = await openTab();
  const call = T.call, evalJS = T.evalJS;
  await call('Page.enable');
  await call('Runtime.enable');
  /* 注入假的 Android 原生插件：startLanServer 返回本机大厅（指向真实 3000 端口，deviceId=ffff0000），getPeers 读取可变的 __peers */
  await call('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.__peers = [];
      window.__lanInfo = { port: ${SELF_PORT}, discoveryPort: 3001, deviceId: 'ffff0000', name: '我的平板', lanIp: '192.168.1.5', running: true };
      window.Capacitor = {
        isNativePlatform: function () { return true; },
        Plugins: {
          YiqiNative: {
            startLanServer: function () { return Promise.resolve(window.__lanInfo); },
            getPeers: function () { return Promise.resolve({ peers: window.__peers }); },
            discoverServer: function () { return Promise.resolve({ servers: [] }); },
            getVersion: function () { return Promise.resolve({ version: '1.3.0', code: 130 }); },
            downloadAndInstall: function () { return Promise.resolve(); },
            keepAwake: function () { return Promise.resolve(); },
            allowSleep: function () { return Promise.resolve(); },
            openUnknownSources: function () { return Promise.resolve(); }
          }
        }
      };
      try { localStorage.removeItem('yiqi_server'); localStorage.setItem('yiqi_name', '我的平板'); } catch (e) {}
    `
  });
  await call('Page.navigate', { url: APP_URL });
  await wait(2000);

  const snap = () => evalJS(`({
    connected: Net.connected,
    status: Net.status,
    url: Net.ws ? Net.ws.url : '',
    pinned: Net.pinned,
    source: Platform.serverSource(),
    lobby: Platform.lobbyInfo(),
    tip: document.getElementById('server-tip').textContent,
    label: document.getElementById('net-label').textContent,
    count: document.getElementById('online-count').textContent,
    empty: (document.getElementById('online-list').innerText || '').trim(),
    roomIdleHidden: document.getElementById('room-idle').hidden,
    roomActiveHidden: document.getElementById('room-active').hidden
  })`);

  let st = await snap();
  check(st.connected && st.source === 'elected' && st.url === SELF_URL, '启动即连上本机内置大厅（127.0.0.1:' + SELF_PORT + '），无需任何服务器地址');
  check(st.lobby && st.lobby.kind === 'self', '无附近设备时本机自动担任大厅主机');
  check(st.tip.includes('本机已自动成为大厅主机') && st.tip.includes('无需电脑'), '联机面板说明「本机自动成为主机、无需电脑」');
  check(st.label === '联机在线', '顶栏显示联机在线');
  check(st.empty.includes('暂未发现其他在线棋友') && st.empty.includes('同一 Wi-Fi'), '在线列表空态提示同一 Wi-Fi 下等待好友打开游戏');

  /* ── 附近设备出现（deviceId 更小）：应自动迁移到对方大厅 ── */
  await evalJS(`window.__peers = [{ host: '127.0.0.1', port: ${PEER_PORT}, deviceId: 'aaaa0000', embedded: true, desktop: false, name: '朋友的手机' }]`);
  await wait(3600);
  st = await snap();
  check(st.url === 'ws://127.0.0.1:' + PEER_PORT + '/ws' && st.connected, '发现更小的 deviceId 后自动迁移到「朋友的手机」大厅');
  check(st.lobby && st.lobby.kind === 'peer' && st.lobby.name === '朋友的手机', '大厅来源更新为附近设备「朋友的手机」');
  check(st.tip.includes('已自动互联到附近设备「朋友的手机」'), '联机面板展示已自动互联到附近设备');

  /* ── 「朋友的手机」上的 App 用户出现在在线列表 ── */
  const friendInbox = [];
  const friendWs = new WebSocket(PEER_URL);
  await new Promise((r, j) => { friendWs.onopen = r; friendWs.onerror = j; });
  friendWs.onmessage = e => friendInbox.push(JSON.parse(e.data));
  friendWs.send(JSON.stringify({ type: 'hello', name: '朋友的手机' }));
  await wait(700);
  st = await snap();
  check(st.empty.includes('朋友的手机') && st.empty.includes('空闲 · 可邀请') || st.empty.includes('朋友的手机'), '对方的设备昵称出现在本机「在线棋友」列表');
  check(Number((st.count.match(/\d+/) || [0])[0]) >= 2, '在线人数同步（含双方）');

  /* 点击列表中的对方发送邀请，对方接受 → 自动开局 */
  await evalJS('document.querySelector("#btn-drawer").click(); document.querySelector(".drawer-tabs button[data-tab=room]").click()');
  await wait(350);
  const clicked = await evalJS(`(() => {
    const btn = [...document.querySelectorAll('.online-item[data-uid]:not(:disabled)')].find(b => b.innerText.includes('朋友的手机'));
    if (!btn) return false; btn.click(); return true;
  })()`);
  check(clicked === true, '在线列表中的对方可点击邀请');
  await wait(450);
  const inviteMsg = friendInbox.find(m => m.type === 'invite');
  check(!!inviteMsg && inviteMsg.fromName === '我的平板' && inviteMsg.game === 'gomoku', '对方收到来自本机的对弈邀请（跨设备大厅中继）');
  friendWs.send(JSON.stringify({ type: 'invite_accept', id: inviteMsg.id }));
  await wait(800);
  st = await snap();
  const joined = friendInbox.find(m => m.type === 'joined');
  check(!!joined && st.roomIdleHidden === true && st.roomActiveHidden === false, '对方接受后双方进入同一房间，本机显示对局面板');
  check(st.pinned === true, '进入房间后锁定当前大厅主机（Net.pin）');
  const codeShown = await evalJS('document.getElementById("room-code").textContent');
  check(codeShown === joined.room, '本机显示的房间号与对方一致');
  check(await evalJS('!!document.querySelector("#board-host canvas")'), '房间内棋盘已渲染');

  /* ── 房间内出现更优候选（电脑棋社）：锁定期间不迁移 ── */
  await evalJS(`window.__peers = [
    { host: '127.0.0.1', port: ${PEER_PORT}, deviceId: 'aaaa0000', embedded: true, desktop: false, name: '朋友的手机' },
    { host: '127.0.0.1', port: 3190, deviceId: '', embedded: false, desktop: true, name: '电脑棋社' }
  ]`);
  await wait(3400);
  st = await snap();
  check(st.url === 'ws://127.0.0.1:' + PEER_PORT + '/ws' && st.connected && st.pinned === true, '对局中即使出现电脑棋社候选也保持当前大厅不掉线');

  /* ── 主机中途离开：断线后自动回落本机大厅，并清空旧房间状态 ── */
  await evalJS('window.__peers = []');
  peerProc.kill();
  try { friendWs.close(); } catch (_) {}
  await wait(3600);
  st = await snap();
  check(st.url === SELF_URL && st.connected, '大厅主机离开后自动回落到本机大厅并重连');
  check(st.lobby && st.lobby.kind === 'self', '回落为本机担任大厅主机');
  check(st.roomIdleHidden === false && st.roomActiveHidden === true, '主机离开后房间面板自动退出旧房间，回到可重新邀请状态');
  check(st.pinned === false, '退出旧房间后解除大厅锁定');
  check(st.empty.includes('暂未发现其他在线棋友'), '在线列表恢复空态等待新棋友');

  /* 扫描按钮：内置大厅模式下重新选举不应报错 */
  await evalJS('document.getElementById("btn-server-scan").click()');
  await wait(1600);
  st = await snap();
  check(st.connected && st.lobby && st.lobby.kind === 'self', '点击「扫描附近棋友」后保持在线并重新选举成功');

  console.log('页面异常数:', T.errors.length);
  T.errors.slice(0, 8).forEach(e => console.log('  ', e));
  if (T.errors.length) failed++;

  T.ws.close();
  await fetch(CDP + '/json/close/' + T.tab.id);
  try { peerProc.kill(); } catch (_) {}
  try { selfProc.kill(); } catch (_) {}
  console.log(failed ? `=== 无电脑联机测试未通过（${failed} 项失败）===` : '=== 无电脑联机测试全部通过 ===');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('测试异常:', e); process.exit(1); });
