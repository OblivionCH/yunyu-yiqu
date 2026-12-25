/* APK 内置大厅（Java LanServer）协议回归：在桌面 JVM 上直接启动它，用真实 WebSocket 客户端验证
 * 覆盖：在线列表 / 邀请（拒、取消、接受开局）/ 房间（建房、加入、中继、重赛、离开）/ UDP 发现应答 / 设备发现缓存
 * 用法：node tools/test-lanserver.js
 */
'use strict';
const { spawn } = require('child_process');
const dgram = require('dgram');
const http = require('http');
const path = require('path');

const { ensureLanTestEnv } = require('./prep-lan-test');
const WS_PORT = 3100, DISCOVERY_PORT = 3111, CONTROL_PORT = 3112;
const WS_URL = 'ws://127.0.0.1:' + WS_PORT + '/ws';

const wait = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
const assert = (cond, label) => {
  if (!cond) { console.error('FAIL:', label); failed++; }
  else console.log('OK:', label);
};
function client(tag, inbox) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    ws.onmessage = e => inbox.push(JSON.parse(e.data));
    ws.onerror = () => reject(new Error(tag + ' 连接失败'));
    ws.onopen = () => resolve(ws);
  });
}
const send = (ws, obj) => ws.send(JSON.stringify(obj));
const has = (inbox, type, filter) => inbox.some(m => m.type === type && (!filter || filter(m)));
const find = (inbox, type, filter) => inbox.find(m => m.type === type && (!filter || filter(m)));
const latestPresence = inbox => [...inbox].reverse().find(m => m.type === 'presence');
const getJson = url => new Promise((resolve, reject) => {
  http.get(url, res => {
    let body = '';
    res.on('data', d => body += d);
    res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
  }).on('error', reject);
});

(async () => {
  const env = await ensureLanTestEnv(msg => console.log(msg));
  const proc = spawn(env.javaBin, ['-cp', env.classpath, 'LanServerMain', String(WS_PORT), String(DISCOVERY_PORT),
    String(CONTROL_PORT), 'dev-aaaa', '测试设备A'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', d => { stderr += d.toString(); });
  const ready = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('Java 大厅启动超时: ' + stderr)), 8000);
    proc.stdout.on('data', d => {
      out += d.toString();
      if (out.includes('READY')) { clearTimeout(timer); resolve(out.trim()); }
    });
    proc.on('exit', code => { clearTimeout(timer); reject(new Error('Java 进程提前退出: ' + code + ' ' + stderr)); });
  });
  console.log('内置大厅已启动:', ready);

  try {
    const A = [], B = [], C = [];
    const a = await client('A', A), b = await client('B', B), c = await client('C', C);
    await wait(200);
    const idA = find(A, 'welcome').id, idB = find(B, 'welcome').id, idC = find(C, 'welcome').id;
    const wA = find(A, 'welcome');
    assert(wA.protocol === 2 && wA.port === WS_PORT && wA.embedded === true, 'welcome 携带协议版本 / 端口 / embedded 标记');
    assert(wA.deviceId === 'dev-aaaa' && Array.isArray(wA.addresses) && wA.addresses.length > 0, 'welcome 携带设备 ID 与局域网地址');

    send(a, { type: 'ping', t: 12345 });
    await wait(80);
    assert(find(A, 'pong', m => m.t === 12345), 'ping 返回 pong');

    send(a, { type: 'hello', name: '云屿甲' });
    send(b, { type: 'hello', name: '云屿乙' });
    send(c, { type: 'hello', name: '云屿丙' });
    await wait(150);
    const users = (latestPresence(A) || {}).users || [];
    assert(has(A, 'hello', m => m.name === '云屿甲'), 'hello 回执昵称');
    assert(users.length === 3 && users.every(u => u.status === 'idle')
      && users.some(u => u.name === '云屿乙'), '在线列表包含全部用户且状态为空闲');

    /* 邀请 → 拒绝 */
    send(a, { type: 'invite', to: idB, game: 'gomoku', difficulty: 2, name: '云屿甲' });
    await wait(120);
    assert(has(A, 'invite_sent', m => m.to === idB && m.toName === '云屿乙')
      && has(B, 'invite', m => m.from === idA && m.fromName === '云屿甲'), 'A 邀请 B，双方收到对应消息');
    assert((latestPresence(B).users.find(u => u.id === idA) || {}).status === 'inviting', '邀请中状态同步到在线列表');
    send(b, { type: 'invite_decline', id: find(B, 'invite').id });
    await wait(120);
    assert(has(A, 'invite_declined', m => m.peerName === '云屿乙'), 'B 拒绝后 A 收到通知');
    assert((latestPresence(A).users.find(u => u.id === idA) || {}).status === 'idle', '拒绝后恢复空闲');

    /* 邀请 → 取消 */
    send(a, { type: 'invite', to: idB, game: 'xiangqi', name: '云屿甲' });
    await wait(100);
    const invId2 = find(A, 'invite_sent', m => m.game === 'xiangqi').id;
    send(a, { type: 'invite_cancel', id: invId2 });
    await wait(100);
    assert(has(B, 'invite_cancelled', m => m.id === invId2), 'A 取消邀请后 B 收到通知');

    /* 邀请 → 接受 → 原子开局 + 中继 */
    send(a, { type: 'invite', to: idB, game: 'gomoku', difficulty: 3, goSize: 13, name: '云屿甲' });
    await wait(100);
    const invB = [...B].reverse().find(m => m.type === 'invite' && m.game === 'gomoku');
    assert(invB.difficulty === 3 && invB.goSize === 13 && invB.jumpRule === 'seesaw', '邀请参数被校验并下发');
    send(b, { type: 'invite_accept', id: invB.id });
    await wait(150);
    const ca = find(A, 'created', m => m.game === 'gomoku'), jb = find(B, 'joined');
    assert(!!ca && !!jb && ca.room === jb.room && ca.seat === 0 && jb.seat === 1, '接受邀请后原子创建双人房间');
    assert(ca.difficulty === 3 && ca.goSize === 13 && jb.opponentName === '云屿甲' && ca.peerOnline === true, '房间参数与对手昵称正确');
    assert((latestPresence(C).users.find(u => u.id === idA) || {}).status === 'playing'
      && (latestPresence(C).users.find(u => u.id === idB) || {}).status === 'playing', '对局状态广播');

    send(b, { type: 'relay', payload: { kind: 'move', move: { x: 3, y: 3 }, notation: 'D6', side: 1 } });
    await wait(100);
    assert(has(A, 'relay', m => m.seat === 1 && m.payload.notation === 'D6'), '中继着法到对手');
    assert(!has(B, 'relay', m => m.payload.notation === 'D6'), '中继不回显给发送者');

    send(c, { type: 'invite', to: idA, game: 'go', name: '云屿丙' });
    await wait(100);
    assert(has(C, 'error', m => m.message.includes('正在对弈')), '对局中的用户不可被邀请');

    /* 昵称变更同步给对手 */
    send(a, { type: 'hello', name: '云屿甲改' });
    await wait(100);
    assert(has(B, 'peer_name', m => m.seat === 0 && m.name === '云屿甲改'), '对局中改昵称同步给对手');
    assert((latestPresence(C).users.find(u => u.id === idA) || {}).name === '云屿甲改', '在线列表同步新昵称');
    send(a, { type: 'hello', name: '云屿甲' });
    await wait(80);

    /* 房主重赛 */
    send(a, { type: 'rematch', payload: { difficulty: 2, goSize: 9, jumpRule: 'adjacent' } });
    await wait(100);
    const rm = find(B, 'rematch');
    assert(!!rm && rm.seat === 0 && rm.payload.difficulty === 2 && rm.seats.length === 2, '重赛广播给双方');
    send(b, { type: 'rematch', payload: {} });
    await wait(80);
    assert(has(B, 'error', m => m.message.includes('只有房主')), '非房主不能重赛');

    /* 离开房间 */
    send(b, { type: 'leave' });
    await wait(100);
    assert(has(B, 'left') && has(A, 'peer_left', m => m.seat === 1), '离开房间通知双方');
    assert((latestPresence(A).users.find(u => u.id === idB) || {}).status === 'idle', '离开后恢复空闲');

    /* 建房 / 加入 / 房间号错误 / 满员 */
    send(a, { type: 'create', game: 'go', difficulty: 1, goSize: 19, playerCount: 2, name: '云屿甲' });
    await wait(100);
    const room = find(A, 'created', m => m.game === 'go');
    assert(!!room && room.room.length === 6 && room.seats[0] === '云屿甲', '创建房间返回 6 位房间号');
    send(c, { type: 'join', room: room.room.toLowerCase(), name: '云屿丙' });
    await wait(100);
    assert(has(C, 'joined', m => m.room === room.room && m.seat === 1)
      && has(A, 'peer_joined', m => m.seat === 1 && m.opponentName === '云屿丙'), '房间号大小写不敏感，加入成功并通知房主');
    send(b, { type: 'join', room: room.room, name: '云屿乙' });
    await wait(80);
    assert(has(B, 'error', m => m.message.includes('已满')), '房间满员时拒绝加入');
    send(b, { type: 'join', room: 'ZZZZZZ', name: '云屿乙' });
    await wait(80);
    assert(has(B, 'error', m => m.message.includes('房间不存在')), '房间号错误给出明确提示');
    send(c, { type: 'relay', payload: { kind: 'finish' } });
    await wait(80);
    assert(has(A, 'relay', m => m.seat === 1 && m.payload.kind === 'finish'), '房间中继正常');

    /* 离线清理：C 关连接，A 收到 peer_left 与 presence 更新 */
    c.close();
    await wait(200);
    assert(has(A, 'peer_left', m => m.seat === 1), '对方断线通知 peer_left');
    assert(!((latestPresence(A) || {}).users || []).some(u => u.id === idC), '断线用户从在线列表移除');

    /* 断线清理待处理邀请：先让 A 退出空房间恢复空闲 */
    send(a, { type: 'leave' });
    await wait(80);
    assert(has(A, 'left'), '房主离开房间');
    send(b, { type: 'invite', to: idA, game: 'jump', name: '云屿乙' });
    await wait(100);
    assert(has(A, 'invite', m => m.from === idB), 'B 邀请 A');
    b.close();
    await wait(200);
    assert(has(A, 'invite_cancelled', m => m.peerName === '云屿乙'), '邀请方断线后邀请自动取消');

    /* UDP 发现应答 */
    const reply = await new Promise((resolve, reject) => {
      const sock = dgram.createSocket('udp4');
      const timer = setTimeout(() => { sock.close(); reject(new Error('UDP 发现超时')); }, 2000);
      sock.on('message', msg => { clearTimeout(timer); sock.close(); resolve(JSON.parse(msg.toString())); });
      sock.send(Buffer.from('YUNYU_YIQU_DISCOVER'), DISCOVERY_PORT, '127.0.0.1');
    }).catch(e => ({ error: e.message }));
    assert(reply.app === 'yunyu-yiqu' && reply.port === WS_PORT && reply.embedded === true
      && reply.deviceId === 'dev-aaaa' && reply.name === '测试设备A' && reply.protocol === 2,
      'UDP 探测收到本机大厅应答（含设备 ID / 端口 / 名称）');

    /* 发现缓存：模拟另一台手机与电脑棋社服务向发现端口宣告 */
    const announcer = dgram.createSocket('udp4');
    await new Promise(r => announcer.bind(0, r));
    announcer.setBroadcast(true);
    /* 同时用真实广播与回环单播宣告，验证内置发现线程既收得到广播也收得到应答 */
    const sendAnnounce = (o) => {
      const buf = Buffer.from(JSON.stringify(o));
      announcer.send(buf, DISCOVERY_PORT, '255.255.255.255', () => {});
      announcer.send(buf, DISCOVERY_PORT, '127.0.0.1', () => {});
    };
    sendAnnounce({ app: 'yunyu-yiqu', protocol: 2, port: 3200, embedded: true, deviceId: 'dev-zzzz', name: '朋友的平板', addresses: ['192.168.1.8'] });
    sendAnnounce({ app: 'yunyu-yiqu', protocol: 2, port: 3000, name: '电脑棋社', addresses: ['192.168.1.2'] });
    await wait(1500);   // 等待内置发现线程至少一次广播周期并处理缓存
    const peersRes = await getJson('http://127.0.0.1:' + CONTROL_PORT + '/peers');
    const peers = peersRes.peers || (peersRes.peers && peersRes.peers.peers) || peersRes;
    const list = Array.isArray(peers) ? peers : (peersRes.peers || []);
    assert(list.some(p => p.deviceId === 'dev-zzzz' && p.embedded === true && p.desktop === false && p.port === 3200), '缓存发现另一台手机的大厅（embedded / 设备ID）');
    assert(list.some(p => p.desktop === true && p.port === 3000 && p.name === '电脑棋社'), '缓存发现电脑棋社服务（desktop 优先候选）');
    assert(!list.some(p => p.deviceId === 'dev-aaaa'), '不会把自己算作附近设备');
    announcer.close();

    a.close(); b.close();
    await wait(120);
  } finally {
    proc.kill();
  }
  console.log(failed ? `=== 内置大厅协议测试未通过（${failed} 项失败）===` : '=== 内置大厅协议测试全部通过 ===');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('测试异常:', e); process.exit(1); });
