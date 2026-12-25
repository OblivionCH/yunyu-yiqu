/* 升级与多镜像自动切换端到端测试
 * 本地模拟：坏镜像(404) → 故障镜像(SHA256不符) → 正常镜像，验证自动切换与校验
 */
'use strict';
const http = require('http');
const crypto = require('crypto');
const CDP = process.env.CDP || 'http://127.0.0.1:9333';
const APP_URL = process.env.APP_URL || 'http://127.0.0.1:3000/';
const wait = ms => new Promise(r => setTimeout(r, ms));
const check = (cond, label) => { console.log((cond ? 'OK: ' : 'FAIL: ') + label); if (!cond) process.exitCode = 1; };

(async () => {
  const payload = Buffer.from('YIQI-FAKE-APK-PAYLOAD-FOR-UPDATE-TEST');
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
  const manifest = { version: '9.9.9', code: 999, minAndroid: 8, notes: '测试更新',
    apk: { name: 'yiqi-9.9.9.apk', size: payload.length, sha256 } };

  const mock = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (req.url === '/version.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(manifest));
    }
    if (req.url === '/bad-hash/yiqi-9.9.9.apk') { res.writeHead(200); return res.end('corrupted'); }
    if (req.url === '/good/yiqi-9.9.9.apk') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': payload.length });
      return res.end(payload);
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + mock.address().port;

  const tab = await (await fetch(CDP + '/json/new?' + encodeURIComponent(APP_URL), { method: 'PUT' })).json();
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

  await call('Runtime.enable');
  await call('Page.enable');
  await evalJS(`(() => {
    localStorage.setItem('yiqi_github_repo', 'test/yiqi');
    localStorage.setItem('yiqi_manifest_url', '${base}/version.json');
    localStorage.setItem('yiqi_auto_update', '0');
    localStorage.setItem('yiqi_mirrors', JSON.stringify([
      { name: '故障镜像404', url: '${base}/missing/{file}' },
      { name: '校验失败镜像', url: '${base}/bad-hash/{file}' },
      { name: '正常镜像', url: '${base}/good/{file}' }
    ]));
  })()`);
  await call('Page.reload', { ignoreCache: true });
  await wait(900);

  const m = await evalJS('Updater.check(false).then(x => x && x.version)');
  check(m === '9.9.9', '从 GitHub 清单源读取版本 9.9.9');
  await wait(2000);
  const text = await evalJS('document.getElementById("updater-body").innerText');
  console.log('--- updater-body ---\n' + text + '\n--------------------');
  check(text.includes('下载校验通过') && text.includes('正常镜像'), '点击检查更新后自动走镜像下载，跳过 404 与校验失败镜像并通过 SHA-256 校验');
  await evalJS('localStorage.removeItem("yiqi_auto_update")');

  ws.close(); await fetch(CDP + '/json/close/' + tab.id);
  mock.closeAllConnections && mock.closeAllConnections();
  mock.close();
  console.log(process.exitCode ? '=== 测试未通过 ===' : '=== 全部通过 ===');
})().catch(e => { console.error(e); process.exit(1); });
