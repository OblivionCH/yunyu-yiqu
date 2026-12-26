/* 临时：截图验证精简后的升级面板状态（通过 Updater._debugSet 注入） */
'use strict';
const APP_URL = process.env.APP_URL || 'http://127.0.0.1:3000/';
const CDP = process.env.CDP || 'http://127.0.0.1:9333';
const fs = require('fs');
const wait = ms => new Promise(r => setTimeout(r, ms));

async function shoot(file, actions = []) {
  const res = await fetch(CDP + '/json/new?' + encodeURIComponent(APP_URL), { method: 'PUT' });
  const tab = await res.json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 1;
  const pending = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    }
  };
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = seq++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async expr => {
    const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval error');
    return r.result.value;
  };
  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(1200);
  for (let i = 0; i < actions.length; i++) {
    await evalJs(actions[i]);
    /* 首个动作（打开页签）后等启动自动检查完成，避免覆盖注入状态 */
    await wait(i === 0 ? 2600 : 500);
  }
  const shot = await call('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log('已保存', file);
  await call('Target.closeTarget', { targetId: tab.id });
  ws.close();
}

const M = {
  version: '9.9.9', code: 100999,
  notes: '新对战棋盘皮肤；修复联机断线重连；图标焕新',
  apk: { name: 'yunyu-yiqu-9.9.9.apk', size: 3523000, sha256: 'x' },
  _source: 'http://192.168.55.5:8787 · 云屿软件中心'
};

(async () => {
  const openAppTab = `(function(){
    if (!document.getElementById('drawer').classList.contains('open')) document.getElementById('btn-drawer').click();
    const t = document.querySelector('#drawer-tabs button[data-tab="app"]');
    if (t && !t.classList.contains('active')) t.click();
  })()`;
  /* 状态1：已是最新版 */
  await shoot('.e2e-shots/v3-latest.png', [openAppTab,
    `Updater._debugSet({state:'latest',mirror:'',percent:0,message:'当前已是最新版本 v1.0.8'}, null)`]);
  /* 状态2：发现新版本 */
  await shoot('.e2e-shots/v3-available.png', [openAppTab,
    `Updater._debugSet({state:'available',mirror:'',percent:0,message:'发现新版本 v9.9.9'}, ${JSON.stringify(M)})`]);
  /* 状态3：待续装（系统未授权） */
  await shoot('.e2e-shots/v3-ready.png', [openAppTab,
    `Updater._debugSet({state:'available',mirror:'',percent:0,message:'x'}, ${JSON.stringify(M)})`,
    `Updater._debugSet({state:'ready-install',mirror:'',percent:100,message:'安装包已下载并校验通过，但系统未允许本应用安装应用。请在设置页开启「允许安装未知应用」后返回，点击「继续安装」'}, ${JSON.stringify(M)})`]);
  /* 状态4：高级设置展开 */
  await shoot('.e2e-shots/v3-advanced.png', [openAppTab,
    `Updater._debugSet({state:'latest',mirror:'',percent:0,message:'当前已是最新版本 v1.0.8'}, null)`,
    `document.querySelector('.upd-adv').open = true`]);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
