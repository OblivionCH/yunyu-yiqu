'use strict';
/* 临时探针：验证更新横幅分支与 DOM 状态 */
const CDP = process.env.CDP || 'http://127.0.0.1:9333';
const APP = 'http://127.0.0.1:3000/';
(async () => {
  const tab = await (await fetch(CDP + '/json/new?' + encodeURIComponent(APP), { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 1; const pending = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } };
  const call = (method, params) => new Promise(res => { const id = seq++; pending.set(id, res); ws.send(JSON.stringify({ id, method, params: params || {} })); });
  const ev = async expr => {
    const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) console.log('EVAL-ERR:', r.exceptionDetails.exception && r.exceptionDetails.exception.description);
    return r.result && r.result.value;
  };
  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await new Promise(r => setTimeout(r, 1400));
  const manifest = { version: '9.9.9', notes: '测试更新说明', apk: { name: 'a.apk', sha256: 'x' } };
  console.log('forced hidden =', await ev('window.onUpdateStatus({state:"available",mirror:"",percent:0,message:"x"},' + JSON.stringify(manifest) + '); document.getElementById("upd-banner").hidden'));
  console.log(await ev('(() => { const b=document.getElementById("upd-banner"); const r=b.getBoundingClientRect(); return {hidden:b.hidden, top:r.top, left:r.left, w:r.width, h:r.height, disp:getComputedStyle(b).display}; })()'));
  const shot = await call('Page.captureScreenshot', { format: 'png' });
  require('fs').writeFileSync('.e2e-shots/banner-probe.png', Buffer.from(shot.data, 'base64'));
  ws.close(); await fetch(CDP + '/json/close/' + tab.id);
})().catch(e => { console.error(e); process.exit(1); });
