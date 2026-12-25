/* 模拟 APK 原生环境：验证「无需填写地址」的局域网自动发现与真实原生版本号
 * 通过 CDP 在页面加载前注入假的 Capacitor/YiqiNative 插件，其余代码完全走真实前端
 */
'use strict';
const CDP = process.env.CDP || 'http://127.0.0.1:9333';
const APP_URL = process.env.APP_URL || 'http://127.0.0.1:3000/';
const wait = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
const check = (cond, label) => { console.log((cond ? 'OK: ' : 'FAIL: ') + label); if (!cond) failed++; };

(async () => {
  const tab = await (await fetch(CDP + '/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 1; const pending = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  };
  const call = (method, params) => new Promise(res => { const id = seq++; pending.set(id, res); ws.send(JSON.stringify({ id, method, params: params || {} })); });
  const evalJS = async expr => {
    const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) console.log('EVAL ERROR:', r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };

  await call('Page.enable');
  await call('Runtime.enable');
  /* 伪造 Android 原生插件：局域网发现返回 127.0.0.1:3000，原生版本 1.2.3 */
  await call('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.Capacitor = {
        isNativePlatform: function () { return true; },
        Plugins: {
          YiqiNative: {
            discoverServer: function () {
              window.__discoverCalls = (window.__discoverCalls || 0) + 1;
              return Promise.resolve({ servers: [{ host: '127.0.0.1', port: 3000, name: '测试棋社主机' }] });
            },
            getVersion: function () { return Promise.resolve({ version: '1.2.3', code: 123 }); },
            downloadAndInstall: function () { return Promise.resolve(); },
            keepAwake: function () { return Promise.resolve(); },
            allowSleep: function () { return Promise.resolve(); },
            openUnknownSources: function () { return Promise.resolve(); }
          }
        }
      };
    `
  });
  await call('Page.navigate', { url: APP_URL });
  await wait(1800);

  const st = await evalJS(`({
    connected: Net.connected,
    status: Net.status,
    source: Platform.serverSource(),
    url: Platform.wsUrl('/ws'),
    calls: window.__discoverCalls || 0,
    input: document.getElementById('input-server').value,
    tip: document.getElementById('server-tip').textContent,
    label: document.getElementById('net-label').textContent,
    version: Platform.appVersion(),
    code: Platform.appVersionCode(),
    badge: document.getElementById('ver-badge').textContent,
    about: document.getElementById('app-version').textContent
  })`);
  console.log('状态:', JSON.stringify(st));
  check(st.calls >= 1, '启动时自动发起局域网 UDP 发现');
  check(st.source === 'auto', '服务器来源为「局域网自动发现」');
  check(st.url === 'ws://127.0.0.1:3000/ws' && st.connected, '自动发现后直接连上棋社（无需填写地址）');
  check(st.input === '', '手动地址输入框保持为空');
  check(st.tip.includes('局域网自动发现') && st.tip.includes('127.0.0.1:3000'), '联机面板显示自动发现的服务器');
  check(st.label === '联机在线', '顶栏状态显示联机在线');
  check(st.version === '1.2.3' && st.code === 123, '读取到真实原生版本号 1.2.3 / code 123');
  check(st.badge === 'v1.2.3' && st.about === '1.2.3', '界面版本号取自 APK 原生版本');

  /* 「扫描局域网棋社」应再次触发发现并保持在线 */
  await evalJS('document.getElementById("btn-server-scan").click()');
  await wait(1200);
  const st2 = await evalJS('({ calls: window.__discoverCalls, connected: Net.connected, status: Net.status })');
  check(st2.calls > st.calls && st2.connected, '点击「扫描局域网棋社」重新发现并保持连接');

  ws.close();
  await fetch(CDP + '/json/close/' + tab.id);
  console.log(failed ? '=== 测试未通过 ===' : '=== 全部通过 ===');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
