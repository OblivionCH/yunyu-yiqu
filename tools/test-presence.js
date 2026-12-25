/* 在线用户列表 + 邀请对弈端到端自测 */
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
const find = (inbox, type, filter) => inbox.find(m => m.type === type && (!filter || filter(m)));
const latestPresence = inbox => [...inbox].reverse().find(m => m.type === 'presence');

(async () => {
  const A = [], B = [], C = [];
  const a = await client('A', A), b = await client('B', B), c = await client('C', C);
  await wait(150);
  const idA = find(A, 'welcome').id, idB = find(B, 'welcome').id, idC = find(C, 'welcome').id;
  assert(find(A, 'welcome').protocol >= 2, '协议版本已升级到 2');

  send(a, { type: 'hello', name: '云屿甲' });
  send(b, { type: 'hello', name: '云屿乙' });
  send(c, { type: 'hello', name: '云屿丙' });
  await wait(150);
  const users = (latestPresence(A) || {}).users || [];
  assert(users.length >= 3 && users.some(u => u.name === '云屿甲' && u.status === 'idle')
    && users.some(u => u.name === '云屿乙' && u.status === 'idle'), '在线列表包含全部在线用户且状态为空闲');

  /* A 邀请 B，B 拒绝 */
  send(a, { type: 'invite', to: idB, game: 'gomoku', difficulty: 2, name: '云屿甲' });
  await wait(120);
  assert(has(A, 'invite_sent', m => m.to === idB && m.toName === '云屿乙')
    && has(B, 'invite', m => m.from === idA && m.fromName === '云屿甲'), 'A 向 B 发出邀请，B 收到弹窗数据');
  assert((latestPresence(B).users.find(u => u.id === idA) || {}).status === 'inviting', '邀请中状态同步到在线列表');
  const invId = find(B, 'invite').id;
  send(b, { type: 'invite_decline', id: invId });
  await wait(120);
  assert(has(A, 'invite_declined', m => m.id === invId), 'B 拒绝后 A 收到通知');
  assert((latestPresence(A).users.find(u => u.id === idA) || {}).status === 'idle', '拒绝后双方恢复空闲');

  /* A 邀请 B，A 取消 */
  send(a, { type: 'invite', to: idB, game: 'xiangqi', name: '云屿甲' });
  await wait(100);
  const invId2 = find(A, 'invite_sent', m => m.game === 'xiangqi').id;
  send(a, { type: 'invite_cancel', id: invId2 });
  await wait(100);
  assert(has(B, 'invite_cancelled', m => m.id === invId2), 'A 取消邀请后 B 收到通知');

  /* A 邀请 B，B 接受 → 原子建房并实时对弈 */
  send(a, { type: 'invite', to: idB, game: 'gomoku', difficulty: 3, goSize: 9, name: '云屿甲' });
  await wait(100);
  const invId3 = [...B].reverse().find(m => m.type === 'invite' && m.game === 'gomoku').id;
  send(b, { type: 'invite_accept', id: invId3 });
  await wait(150);
  const ca = find(A, 'created', m => m.game === 'gomoku'), jb = find(B, 'joined');
  assert(!!ca && !!jb && ca.room === jb.room && ca.seat === 0 && jb.seat === 1, 'B 接受后服务端原子创建双人房间');
  assert(ca.difficulty === 3 && jb.opponentName === '云屿甲', '邀请参数（难度/对手昵称）带入房间');
  assert((latestPresence(C).users.find(u => u.id === idA) || {}).status === 'playing'
    && (latestPresence(C).users.find(u => u.id === idB) || {}).status === 'playing', '对局中状态广播给在线列表');

  send(b, { type: 'relay', payload: { kind: 'move', move: { x: 3, y: 3 }, notation: 'D6', side: 1 } });
  await wait(100);
  assert(has(A, 'relay', m => m.payload.notation === 'D6'), '邀请建立的对局可正常同步着法');

  /* 对局中不可再被邀请 */
  send(c, { type: 'invite', to: idA, game: 'go', name: '云屿丙' });
  await wait(100);
  assert(has(C, 'error', m => m.message.includes('正在对弈')), '对局中的用户不可被邀请');

  /* 离线后从在线列表移除 */
  c.close();
  await wait(150);
  assert(!(latestPresence(A).users || []).some(u => u.id === idC), '离线用户自动从在线列表移除');

  a.close(); b.close();
  console.log(process.exitCode ? '=== 测试未通过 ===' : '=== 全部通过 ===');
})().catch(e => { console.error(e); process.exit(1); });
