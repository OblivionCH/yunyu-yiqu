/* 双浏览器标签端到端 UI 测试：在线列表 → 发送邀请 → 接受 → 自动开局 */
'use strict';
const APP_URL = process.env.APP_URL || 'http://127.0.0.1:3000/';
const CDP = process.env.CDP || 'http://127.0.0.1:9333';
const wait = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
const check = (cond, label) => { console.log((cond ? 'OK: ' : 'FAIL: ') + label); if (!cond) process.exitCode = 1; };

async function openTab(name) {
  const tab = await (await fetch(CDP + '/json/new?' + encodeURIComponent(APP_URL), { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 1;
  const pending = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      errors.push(name + ': ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    }
  };
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = seq++; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  const evalJS = async expr => {
    const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) errors.push(name + ' 求值: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result && r.result.value;
  };
  await call('Runtime.enable');
  return { tab, ws, call, evalJS };
}

(async () => {
  const A = await openTab('A'), B = await openTab('B');
  await A.call('Page.reload', { ignoreCache: true });
  await B.call('Page.reload', { ignoreCache: true });
  await wait(900);
  await A.evalJS('(()=>{const i=document.querySelector("#input-name");i.value="云屿甲";i.dispatchEvent(new Event("change"))})()');
  await B.evalJS('(()=>{const i=document.querySelector("#input-name");i.value="云屿乙";i.dispatchEvent(new Event("change"))})()');
  await wait(300);

  await A.evalJS('document.querySelector("#btn-drawer").click(); document.querySelector(".drawer-tabs button[data-tab=room]").click()');
  await B.evalJS('document.querySelector("#btn-drawer").click(); document.querySelector(".drawer-tabs button[data-tab=room]").click()');
  await wait(500);

  const listA = await A.evalJS('document.querySelector("#online-list").innerText');
  check(listA.includes('云屿乙') && listA.includes('空闲 · 可邀请'), 'A 的在线列表显示空闲的「云屿乙」');
  const listB = await B.evalJS('document.querySelector("#online-list").innerText');
  check(listB.includes('云屿甲'), 'B 的在线列表显示「云屿甲」');

  await A.evalJS('[...document.querySelectorAll(".online-item[data-uid]:not(:disabled)")].find(b=>b.innerText.includes("云屿乙")).click()');
  await wait(350);
  check(await A.evalJS('!document.querySelector("#invite-pending").hidden && document.querySelector("#invite-pending-text").innerText.includes("云屿乙")'), 'A 显示「已邀请云屿乙，等待接受」');
  check(await B.evalJS('!document.querySelector("#invite-overlay").hidden && document.querySelector("#invite-detail").innerText.includes("云屿甲")'), 'B 弹出「云屿甲」的对弈邀请');

  await B.evalJS('document.querySelector("#btn-invite-accept").click()');
  await wait(600);
  const roomA = await A.evalJS('document.querySelector("#room-code").textContent');
  const roomB = await B.evalJS('document.querySelector("#room-code").textContent');
  check(/^[A-Z0-9]{6}$/.test(roomA) && roomA === roomB, `接受邀请后双方进入同一房间 ${roomA}`);
  check(await A.evalJS('!!document.querySelector("#board-host canvas")') &&
    await B.evalJS('!!document.querySelector("#board-host canvas")'), '双方棋盘已渲染，可开始对弈');
  check(await A.evalJS('Number(document.querySelector("#online-count").innerText.match(/\\d+/)[0]) >= 2'), '在线人数同步更新（≥2 人）');

  console.log('页面异常数:', errors.length);
  errors.slice(0, 8).forEach(e => console.log('  ', e));
  if (errors.length) process.exitCode = 1;
  A.ws.close(); B.ws.close();
  await fetch(CDP + '/json/close/' + A.tab.id);
  await fetch(CDP + '/json/close/' + B.tab.id);
  console.log(process.exitCode ? '=== 测试未通过 ===' : '=== 全部通过 ===');
})().catch(e => { console.error(e); process.exit(1); });
