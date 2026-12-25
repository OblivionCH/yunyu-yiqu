/* 临时：截图验证新版界面（桌面 + 手机视口 + 象棋页） */
'use strict';
const APP_URL = process.env.APP_URL || 'http://127.0.0.1:3000/';
const CDP = process.env.CDP || 'http://127.0.0.1:9333';
const fs = require('fs');
const wait = ms => new Promise(r => setTimeout(r, ms));

async function shoot(viewport, file, actions = []) {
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
  const evalJs = async expr => (await call('Runtime.evaluate', { expression: expr, returnByValue: true })).result.value;
  await call('Emulation.setDeviceMetricsOverride', { width: viewport.w, height: viewport.h, deviceScaleFactor: 2, mobile: viewport.mobile });
  await wait(1200);
  for (const expr of actions) { await evalJs(expr); await wait(400); }
  const shot = await call('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log('已保存', file);
  await call('Target.closeTarget', { targetId: tab.id });
  ws.close();
}

(async () => {
  await shoot({ w: 1440, h: 960, mobile: false }, '.e2e-shots/ui-desktop.png');
  await shoot({ w: 390, h: 844, mobile: true }, '.e2e-shots/ui-phone.png');
  await shoot({ w: 390, h: 844, mobile: true }, '.e2e-shots/ui-phone-xiangqi.png',
    [`document.querySelector('[data-game="xiangqi"]').click()`, `startGameRef || 0`].slice(0, 1));
  await shoot({ w: 390, h: 844, mobile: true }, '.e2e-shots/ui-update-banner.png',
    [`window.onUpdateStatus({state:'available',mirror:'',percent:0,message:'发现新版本 v9.9.9'}, {version:'9.9.9',notes:'界面焕新：对阵色块 + VS 金章 + 彩色胶囊按钮',apk:{name:'a.apk',sha256:'x'}})`]);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
