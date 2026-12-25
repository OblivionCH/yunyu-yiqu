/* 中继协议端到端自测：创建、加入、多人、中继、重开、离开、错误 */
'use strict';
const URL_WS = process.env.WS_URL || 'ws://127.0.0.1:3000/ws';
const wait = ms => new Promise(r => setTimeout(r, ms));
const assert = (cond, label) => {
  if (!cond) { console.error('FAIL:', label); process.exitCode = 1; }
  else console.log('OK:', label);
};

function client(tag, inbox) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL_WS);
    ws.onmessage = e => inbox.push(JSON.parse(e.data));
    ws.onerror = () => reject(new Error(tag + ' 连接失败'));
    ws.onopen = () => resolve(ws);
  });
}
const send = (ws, obj) => ws.send(JSON.stringify(obj));
const has = (inbox, type, filter) => inbox.some(m => m.type === type && (!filter || filter(m)));

(async () => {
  const A = [], B = [], C = [];
  const a = await client('A', A), b = await client('B', B), c = await client('C', C);
  await wait(150);
  assert(has(A, 'welcome') && has(B, 'welcome') && has(C, 'welcome'), 'welcome 消息');

  send(a, { type: 'join', room: 'ZZZZZZ', name: 'A' });
  await wait(120);
  assert(has(A, 'error', m => m.message.includes('不存在')), '加入不存在房间报错');

  send(a, { type: 'create', game: 'gomoku', difficulty: 2, goSize: 9, playerCount: 2, jumpRule: 'seesaw', name: 'Alice' });
  await wait(150);
  const created = A.find(m => m.type === 'created');
  assert(!!created && created.seat === 0 && created.seats[0] === 'Alice', '创建房间');
  const room = created.room;

  send(b, { type: 'join', room, name: 'Bob' });
  await wait(150);
  assert(has(B, 'joined', m => m.seat === 1 && m.opponentName === 'Alice'), '加入房间');
  assert(has(A, 'peer_joined', m => m.seat === 1 && m.opponentName === 'Bob'), '房主收到 peer_joined');

  send(b, { type: 'relay', payload: { kind: 'move', move: { x: 7, y: 7 }, notation: 'H8', side: 1 } });
  await wait(120);
  assert(has(A, 'relay', m => m.seat === 1 && m.payload.notation === 'H8'), '着法中继');
  assert(!has(B, 'relay'), '中继不回环给发送者');

  send(a, { type: 'rematch', payload: { difficulty: 3 } });
  await wait(120);
  assert(has(B, 'rematch', m => m.seat === 0 && m.payload.difficulty === 3), '房主重开同步');

  send(c, { type: 'join', room, name: 'Cara' });
  await wait(120);
  assert(has(C, 'error', m => m.message.includes('已满')), '满员拒绝');

  send(b, { type: 'leave' });
  await wait(120);
  assert(has(A, 'peer_left', m => m.seat === 1) && has(B, 'left'), '离开通知');

  send(a, { type: 'create', game: 'jump', playerCount: 3, name: 'Alice' });
  await wait(120);
  const code3 = A.filter(m => m.type === 'created').pop().room;
  send(b, { type: 'join', room: code3, name: 'Bob' });
  await wait(100);
  send(c, { type: 'join', room: code3, name: 'Cara' });
  await wait(150);
  assert(has(C, 'joined', m => m.seat === 2 && m.seats[2] === 'Cara'), '三人跳棋房间');
  assert(has(A, 'peer_joined', m => m.seat === 2), '三人房间广播');

  a.close(); b.close(); c.close();
  await wait(100);
  console.log(process.exitCode ? '=== 测试未通过 ===' : '=== 全部通过 ===');
})().catch(e => { console.error(e); process.exit(1); });
