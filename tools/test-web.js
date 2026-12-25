/* Web 端冒烟测试：通过本机 Chrome CDP 验证 5 个游戏加载、切换与无 JS 异常 */
'use strict';
const APP_URL = process.env.APP_URL || 'http://127.0.0.1:3000/';
const CDP = process.env.CDP || 'http://127.0.0.1:9222';
const wait = ms => new Promise(r => setTimeout(r, ms));
const errors = [];

async function main() {
  const res = await fetch(CDP + '/json/new?' + encodeURIComponent(APP_URL), { method: 'PUT' });
  const tab = await res.json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 1;
  const pending = new Map();
  const reqUrl = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    } else if (m.method === 'Network.requestWillBeSent') {
      reqUrl.set(m.params.requestId, m.params.request.url);
    } else if (m.method === 'Runtime.exceptionThrown') {
      errors.push('异常: ' + (m.params.exceptionDetails.text || '') + ' ' +
        (m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || ''));
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      /* 外部升级镜像不可达属于外部网络状况，不计入本地冒烟错误 */
      const u = m.params.entry.url || '';
      if (u && !u.startsWith('http://127.0.0.1') && !u.startsWith('http://localhost')) return;
      errors.push('日志: ' + m.params.entry.text + ' @ ' + u);
    } else if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) {
      if (!m.params.response.url.startsWith('http://127.0.0.1')) return;
      errors.push(`HTTP ${m.params.response.status}: ${m.params.response.url}`);
    } else if (m.method === 'Network.loadingFailed') {
      const u = reqUrl.get(m.params.requestId) || '';
      if (u && !u.startsWith('http://127.0.0.1') && !u.startsWith('http://localhost')) return;
      errors.push(`网络失败: ${m.params.errorText} (${u || m.params.requestId})`);
    }
  };
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = seq++; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  const evalJS = async expr => {
    const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) errors.push('求值: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result && r.result.value;
  };
  const check = (cond, label) => { console.log((cond ? 'OK: ' : 'FAIL: ') + label); if (!cond) process.exitCode = 1; };

  await call('Runtime.enable');
  await call('Log.enable');
  await call('Network.enable');
  await call('Page.enable');
  await call('Page.navigate', { url: APP_URL });
  await wait(800);
  await evalJS('["yiqi_manifest_url","yiqi_mirrors","yiqi_github_repo","yiqi_auto_update","yiqi_server"].forEach(k => localStorage.removeItem(k))');
  await call('Page.reload', { ignoreCache: true });
  await wait(900);

  const ids = await evalJS('GameRegistry.ids()');
  check(Array.isArray(ids) && ids.length === 5, '注册中心加载 5 个游戏: ' + (ids || []).join(','));
  check(await evalJS('document.querySelectorAll(".game-card").length') === 5, '游戏导航由注册中心生成 5 张卡');
  check(await evalJS('!!document.querySelector("#board-host canvas, #board-host .sudoku-grid")'), '默认棋盘已渲染');

  for (const id of ids || []) {
    await evalJS(`document.querySelector('.game-card[data-game="${id}"]').click()`);
    await wait(450);
    const ok = await evalJS('!!document.querySelector("#board-host canvas, #board-host .sudoku-grid")');
    check(ok, `切换到 ${id} 并渲染棋盘`);
  }
  await evalJS('document.querySelector("#btn-drawer").click()');
  await wait(200);
  check(await evalJS('document.querySelector("#drawer").classList.contains("open")'), '设置抽屉可打开');
  await evalJS('document.querySelector(".drawer-tabs button[data-tab=room]").click()');
  await wait(150);
  check(await evalJS('!document.querySelector("[data-panel=room]").hidden'), '联机与服务器配置面板可见');
  check(await evalJS('!!document.querySelector("#online-list") && Net.clientId > 0'), '在线棋友列表与客户端 ID 就绪');
  check(await evalJS('!!document.querySelector("#btn-server-scan")'), '局域网自动扫描按钮存在');
  const localVer = await evalJS('Platform.appVersion()');
  check(await evalJS('document.querySelector("#ver-badge").textContent.trim()') === 'v' + localVer, '顶栏显示版本号 v' + localVer);
  await evalJS('document.querySelector(".drawer-tabs button[data-tab=app]").click()');
  await wait(150);
  check(await evalJS('!!document.querySelector("#updater-body")'), '升级与镜像面板可见');
  check(await evalJS('!!document.querySelector("#chk-auto-update") && document.querySelector("#chk-auto-update").checked'), '自动下载更新默认开启');

  for (const vp of [{ name: '手机竖屏', w: 390, h: 844 }, { name: '平板竖屏', w: 768, h: 1024 }, { name: '手机横屏', w: 844, h: 390 }]) {
    await call('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: 2, mobile: true });
    await wait(350);
    const m = await evalJS(`({ sw: document.documentElement.scrollWidth, iw: innerWidth,
      bw: document.querySelector('#board-host').getBoundingClientRect().width,
      bh: document.querySelector('#board-host').getBoundingClientRect().height })`);
    check(m.sw <= m.iw + 2, `${vp.name} 无横向溢出 (${m.sw}/${m.iw})`);
    const minSide = vp.h < 500 ? 180 : 240;
    check(m.bw > minSide && m.bh > minSide, `${vp.name} 棋盘尺寸合理 (${Math.round(m.bw)}×${Math.round(m.bh)})`);
  }
  await call('Emulation.clearDeviceMetricsOverride');

  console.log('控制台错误数:', errors.length);
  errors.slice(0, 10).forEach(e => console.log('  ', e));
  if (errors.length) process.exitCode = 1;
  ws.close();
  await fetch(CDP + '/json/close/' + tab.id);
  console.log(process.exitCode ? '=== 测试未通过 ===' : '=== 全部通过 ===');
}
main().catch(e => { console.error(e); process.exit(1); });
