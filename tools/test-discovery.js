/* 局域网自动发现测试：向 UDP DISCOVERY_PORT 发送探测包，校验中继服务应答
 * 用法：node tools/test-discovery.js   （需先启动 server/index.js）
 */
'use strict';
const dgram = require('dgram');

const PORT = Number(process.env.PORT || 3000);
const DISCOVERY_PORT = Number(process.env.DISCOVERY_PORT || 3001);
const MAGIC = 'YUNYU_YIQU_DISCOVER';
let failed = 0;
const check = (cond, label) => { console.log((cond ? 'OK: ' : 'FAIL: ') + label); if (!cond) failed++; };

(async () => {
  const sock = dgram.createSocket('udp4');
  const replies = [];
  sock.on('message', (msg, rinfo) => {
    try { replies.push({ ...JSON.parse(msg.toString('utf8')), _from: rinfo.address }); } catch (_) {}
  });
  sock.bind(0, () => {
    sock.setBroadcast(true);
    const probe = Buffer.from(MAGIC);
    sock.send(probe, 0, probe.length, DISCOVERY_PORT, '127.0.0.1');
  });
  await new Promise(r => setTimeout(r, 900));
  check(replies.length >= 1, `收到发现应答（${replies.length} 条）`);
  const r = replies[0] || {};
  check(r.app === 'yunyu-yiqu', '应答标识为 yunyu-yiqu');
  check(Number(r.port) === PORT, `应答携带正确端口 ${r.port}`);
  check(r.protocol === 2, '应答携带协议版本 2');
  check(Array.isArray(r.addresses) && r.addresses.length > 0, '应答包含局域网地址列表');
  // 非探测包不应答
  replies.length = 0;
  const junk = Buffer.from('NOT_A_PROBE');
  sock.send(junk, 0, junk.length, DISCOVERY_PORT, '127.0.0.1');
  await new Promise(r => setTimeout(r, 300));
  check(replies.length === 0, '非探测包不应答');
  sock.close();
  console.log(failed ? '=== 测试未通过 ===' : '=== 全部通过 ===');
  process.exit(failed ? 1 : 0);
})();
