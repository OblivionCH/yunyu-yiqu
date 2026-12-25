/* 云屿弈趣 — 局域网 / 公网 WebSocket 房间中继服务
 * 协议兼容原站：welcome / create / join / leave / rematch / relay / error
 * 扩展：hello / presence / invite / invite_accept / invite_decline / invite_cancel
 * 公网预留：AUTH_TOKEN 鉴权、PROXY_PROTOCOL、协议版本字段、消息校验与限流
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const dgram = require('dgram');
const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DISCOVERY_PORT = Number(process.env.DISCOVERY_PORT || 3001);   // 局域网 UDP 自动发现端口
const DISCOVERY_MAGIC = 'YUNYU_YIQU_DISCOVER';
const WEB_ROOT = path.resolve(process.env.WEB_ROOT || path.join(__dirname, '..', 'web'));
const AUTH_TOKEN = process.env.AUTH_TOKEN || '';           // 公网部署时设置，客户端 ws://host/ws?token=xxx
const PROTOCOL_VERSION = 2;
const MAX_PLAYERS = 6;
const MAX_MESSAGE_BYTES = 64 * 1024;
const HEARTBEAT_MS = 30000;
const ROOM_IDLE_MS = 2 * 60 * 60 * 1000;
const INVITE_TTL_MS = 60 * 1000;
const GAMES = new Set(['gomoku', 'xiangqi', 'go', 'sudoku', 'jump']);
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

const rooms = new Map();
const clients = new Map();   // client.id -> client（在线用户目录）
const invites = new Map();   // invite.id -> { id, from, to, game, settings, timer }
let nextClientId = 1;
let nextInviteId = 1;

function send(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify(obj)); } catch (_) {}
  }
}
function sendError(ws, message) { send(ws, { type: 'error', message }); }
function cleanName(v) { return String(v || '').trim().slice(0, 12) || '棋友'; }
function clampInt(v, min, max, fallback) {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}
function lanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) out.push({ interface: name, address: item.address });
    }
  }
  if (!out.length) out.push({ interface: 'localhost', address: '127.0.0.1' });
  return out;
}
function makeRoomCode() {
  for (let i = 0; i < 50; i++) {
    let code = '';
    const buf = crypto.randomBytes(6);
    for (let j = 0; j < 6; j++) code += ROOM_CHARS[buf[j] % ROOM_CHARS.length];
    if (!rooms.has(code)) return code;
  }
  return null;
}
function roomSettings(room) {
  return {
    game: room.game,
    difficulty: room.difficulty,
    goSize: room.goSize,
    playerCount: room.playerCount,
    jumpRule: room.jumpRule,
    seats: room.seats.slice()
  };
}
function broadcast(room, obj, exceptSeat) {
  for (const [seat, ws] of room.clients) {
    if (seat !== exceptSeat) send(ws, obj);
  }
}
function leaveRoom(client) {
  const room = client.room;
  if (!room) return;
  const seat = client.seat;
  client.room = null;
  client.seat = -1;
  room.clients.delete(seat);
  room.seats[seat] = '';
  room.lastActive = Date.now();
  broadcast(room, { type: 'peer_left', seat });
  send(client.ws, { type: 'left' });
  if (room.clients.size === 0) rooms.delete(room.code);
  broadcastPresence();
}

/* ── 在线用户列表与邀请 ── */
function isBusy(client) {
  return !!(client.room || client.inviteTo || client.inviteFrom);
}
function presenceList() {
  const users = [];
  for (const c of clients.values()) {
    users.push({
      id: c.id,
      name: c.name,
      status: c.room ? 'playing' : (c.inviteTo || c.inviteFrom ? 'inviting' : 'idle'),
      room: c.room ? c.room.code : ''
    });
  }
  return users;
}
function broadcastPresence() {
  const msg = { type: 'presence', users: presenceList() };
  for (const c of clients.values()) send(c.ws, msg);
}
function clearInvite(inviteId, reason, notify = true) {
  const inv = invites.get(inviteId);
  if (!inv) return;
  invites.delete(inviteId);
  clearTimeout(inv.timer);
  const from = clients.get(inv.from), to = clients.get(inv.to);
  if (from) from.inviteTo = null;
  if (to) to.inviteFrom = null;
  if (notify) {
    if (from) send(from.ws, { type: reason, id: inv.id, peerId: inv.to, peerName: to ? to.name : '' });
    if (to) send(to.ws, { type: reason, id: inv.id, peerId: inv.from, peerName: from ? from.name : '' });
  }
  broadcastPresence();
}
function clearClientInvites(client, reason) {
  for (const [id, inv] of invites) {
    if (inv.from === client.id || inv.to === client.id) clearInvite(id, reason);
  }
}
function createRoomWith(host, guest, opts) {
  const code = makeRoomCode();
  if (!code) { sendError(host.ws, '房间创建失败，请重试'); return; }
  const playerCount = 2;
  const now = Date.now();
  const room = {
    code,
    game: opts.game,
    difficulty: clampInt(opts.difficulty, 1, 3, 1),
    goSize: [9, 13, 19].includes(Number(opts.goSize)) ? Number(opts.goSize) : 9,
    playerCount,
    jumpRule: opts.jumpRule === 'adjacent' ? 'adjacent' : 'seesaw',
    seats: ['', ''],
    clients: new Map(),
    createdAt: now,
    lastActive: now
  };
  host.room = room; host.seat = 0; room.seats[0] = host.name; room.clients.set(0, host.ws);
  guest.room = room; guest.seat = 1; room.seats[1] = guest.name; room.clients.set(1, guest.ws);
  rooms.set(code, room);
  send(host.ws, { type: 'created', room: code, seat: 0, name: host.name, opponentName: guest.name, peerOnline: true, ...roomSettings(room) });
  send(guest.ws, { type: 'joined', room: code, seat: 1, name: guest.name, opponentName: host.name, ...roomSettings(room) });
  broadcastPresence();
}

const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch (_) { res.writeHead(400); return res.end('Bad Request'); }
  if (pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    /* app/embedded/desktop/name 供手机端 HTTP 单播子网扫描识别「电脑棋社」（UDP 广播被路由器
     * 过滤或电脑防火墙拦入站探测时的兜底发现通道，见 web/core/platform.js scanHttpSubnet） */
    return res.end(JSON.stringify({ ok: true, app: 'yunyu-yiqu', embedded: false, desktop: true,
      name: os.hostname() || '电脑棋社', protocol: PROTOCOL_VERSION, rooms: rooms.size,
      users: clients.size, port: PORT, discoveryPort: DISCOVERY_PORT }));
  }
  if (pathname === '/config') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({
      protocol: PROTOCOL_VERSION, port: PORT, addresses: lanAddresses(),
      authRequired: !!AUTH_TOKEN, publicReady: true
    }));
  }
  let filePath = path.join(WEB_ROOT, pathname === '/' ? 'index.html' : pathname);
  const relative = path.relative(WEB_ROOT, filePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not Found'); }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(filePath).pipe(res);
  });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MESSAGE_BYTES });

wss.on('connection', (ws, req) => {
  const client = {
    ws, id: nextClientId++, room: null, seat: -1, name: '棋友',
    alive: true, lastMsg: 0, hits: 0, inviteTo: null, inviteFrom: null
  };
  if (AUTH_TOKEN) {
    const token = new URL(req.url, 'http://localhost').searchParams.get('token');
    if (token !== AUTH_TOKEN) { sendError(ws, '需要有效的访问令牌'); ws.close(4001); return; }
  }
  clients.set(client.id, client);
  send(ws, { type: 'welcome', id: client.id, clientId: client.id, port: PORT, protocol: PROTOCOL_VERSION, addresses: lanAddresses() });
  broadcastPresence();

  ws.on('pong', () => { client.alive = true; });
  ws.on('close', () => disconnect(client));
  ws.on('error', () => disconnect(client));
  ws.on('message', raw => {
    const now = Date.now();
    if (now - client.lastMsg < 30 && ++client.hits > 40) { sendError(ws, '操作过于频繁'); return; }
    if (now - client.lastMsg > 1000) client.hits = 0;
    client.lastMsg = now;
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (_) { return sendError(ws, '消息格式错误'); }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'ping':
        send(ws, { type: 'pong', t: msg.t });
        break;

      case 'hello': {
        const name = cleanName(msg.name);
        if (name !== client.name) {
          client.name = name;
          for (const [seat, peerWs] of (client.room ? client.room.clients : [])) {
            if (seat !== client.seat) send(peerWs, { type: 'peer_name', seat: client.seat, name });
          }
          broadcastPresence();
        }
        send(ws, { type: 'hello', id: client.id, name: client.name });
        send(ws, { type: 'presence', users: presenceList() });
        break;
      }

      case 'invite': {
        if (isBusy(client)) return sendError(ws, '你当前正在对局或有待处理的邀请');
        const to = clients.get(Number(msg.to));
        if (!to || to.id === client.id) return sendError(ws, '对方已离线');
        if (isBusy(to)) return sendError(ws, '对方正在对弈或有待处理的邀请');
        if (!GAMES.has(msg.game)) return sendError(ws, '不支持的游戏');
        const id = nextInviteId++;
        const settings = {
          game: msg.game,
          difficulty: clampInt(msg.difficulty, 1, 3, 1),
          goSize: [9, 13, 19].includes(Number(msg.goSize)) ? Number(msg.goSize) : 9,
          jumpRule: msg.jumpRule === 'adjacent' ? 'adjacent' : 'seesaw'
        };
        client.name = cleanName(msg.name || client.name);
        client.inviteTo = id;
        to.inviteFrom = id;
        const timer = setTimeout(() => clearInvite(id, 'invite_expired'), INVITE_TTL_MS);
        invites.set(id, { id, from: client.id, to: to.id, settings, timer });
        send(client.ws, { type: 'invite_sent', id, to: to.id, toName: to.name, ...settings });
        send(to.ws, { type: 'invite', id, from: client.id, fromName: client.name, ...settings });
        broadcastPresence();
        break;
      }

      case 'invite_accept': {
        const inv = invites.get(Number(msg.id));
        if (!inv || inv.to !== client.id) return sendError(ws, '邀请已失效');
        const host = clients.get(inv.from);
        if (!host || host.ws.readyState !== WebSocket.OPEN) { clearInvite(inv.id, 'invite_expired'); return; }
        const hostBusy = !!(host.room || (host.inviteTo && host.inviteTo !== inv.id));
        const guestBusy = !!(client.room || (client.inviteFrom && client.inviteFrom !== inv.id));
        if (hostBusy || guestBusy) { clearInvite(inv.id, 'invite_declined'); return sendError(ws, '双方状态已变化，无法开局'); }
        invites.delete(inv.id);
        clearTimeout(inv.timer);
        host.inviteTo = null;
        client.inviteFrom = null;
        createRoomWith(host, client, inv.settings);
        break;
      }

      case 'invite_decline': {
        const inv = invites.get(Number(msg.id));
        if (!inv || inv.to !== client.id) return;
        clearInvite(inv.id, 'invite_declined');
        break;
      }

      case 'invite_cancel': {
        const inv = invites.get(Number(msg.id));
        if (!inv || inv.from !== client.id) return;
        clearInvite(inv.id, 'invite_cancelled');
        break;
      }

      case 'create': {
        leaveRoom(client);
        clearClientInvites(client, 'invite_cancelled');
        if (!GAMES.has(msg.game)) return sendError(ws, '不支持的游戏');
        const code = makeRoomCode();
        if (!code) return sendError(ws, '房间创建失败，请重试');
        const playerCount = clampInt(msg.playerCount, 2, MAX_PLAYERS, 2);
        const room = {
          code,
          game: msg.game,
          difficulty: clampInt(msg.difficulty, 1, 3, 1),
          goSize: [9, 13, 19].includes(Number(msg.goSize)) ? Number(msg.goSize) : 9,
          playerCount,
          jumpRule: msg.jumpRule === 'adjacent' ? 'adjacent' : 'seesaw',
          seats: Array(playerCount).fill(''),
          clients: new Map(),
          createdAt: now,
          lastActive: now
        };
        client.name = cleanName(msg.name);
        client.room = room;
        client.seat = 0;
        room.seats[0] = client.name;
        room.clients.set(0, ws);
        rooms.set(code, room);
        send(ws, { type: 'created', room: code, seat: 0, name: client.name, ...roomSettings(room) });
        broadcastPresence();
        break;
      }

      case 'join': {
        leaveRoom(client);
        clearClientInvites(client, 'invite_cancelled');
        const code = String(msg.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const room = rooms.get(code);
        if (!room) return sendError(ws, '房间不存在，请确认房间号');
        const seat = room.seats.findIndex(v => !v);
        if (seat < 0) return sendError(ws, '房间已满');
        client.name = cleanName(msg.name);
        client.room = room;
        client.seat = seat;
        room.seats[seat] = client.name;
        room.clients.set(seat, ws);
        room.lastActive = now;
        const opponentName = room.seats[0] || '房主';
        send(ws, { type: 'joined', room: code, seat, name: client.name, opponentName, ...roomSettings(room) });
        broadcast(room, {
          type: 'peer_joined', seat, opponentName: client.name, ...roomSettings(room)
        }, seat);
        broadcastPresence();
        break;
      }

      case 'leave':
        leaveRoom(client);
        break;

      case 'rematch': {
        const room = client.room;
        if (!room || client.seat !== 0) return sendError(ws, '只有房主可以重新开局');
        const p = msg.payload || {};
        if (p.difficulty) room.difficulty = clampInt(p.difficulty, 1, 3, room.difficulty);
        if (p.goSize && [9, 13, 19].includes(Number(p.goSize))) room.goSize = Number(p.goSize);
        if (p.jumpRule) room.jumpRule = p.jumpRule === 'adjacent' ? 'adjacent' : 'seesaw';
        room.lastActive = now;
        broadcast(room, {
          type: 'rematch', seat: 0, payload: p,
          playerCount: room.playerCount, seats: room.seats.slice()
        });
        break;
      }

      case 'relay': {
        const room = client.room;
        if (!room || !msg.payload || typeof msg.payload !== 'object') return;
        room.lastActive = now;
        // 预留：公网部署可在此对 payload.kind / move 做服务端规则校验
        const out = {
          type: 'relay', seat: client.seat, name: client.name,
          payload: msg.payload
        };
        const to = msg.payload.to;
        if (Number.isInteger(to) && room.clients.has(to)) {
          send(room.clients.get(to), out);
        } else {
          broadcast(room, out, client.seat);
        }
        break;
      }

      default:
        sendError(ws, '未知消息类型');
    }
  });
});

function disconnect(client) {
  clearClientInvites(client, 'invite_cancelled');
  leaveRoom(client);
  clients.delete(client.id);
  broadcastPresence();
}

const heartbeat = setInterval(() => {
  const now = Date.now();
  for (const ws of wss.clients) {
    if (!ws._clientAlive) { ws.terminate(); continue; }
    ws._clientAlive = false;
    try { ws.ping(); } catch (_) {}
  }
  for (const [code, room] of rooms) {
    if (now - room.lastActive > ROOM_IDLE_MS) {
      for (const ws of room.clients.values()) send(ws, { type: 'error', message: '房间已超时关闭' });
      rooms.delete(code);
    }
  }
}, HEARTBEAT_MS);
wss.on('connection', ws => { ws._clientAlive = true; ws.on('pong', () => { ws._clientAlive = true; }); });

/* 局域网自动发现：
 * 1) APK 内置大厅会周期广播探测包（YUNYU_YIQU_DISCOVER），本服务收到后回告自身大厅信息（兼容旧版扫描）；
 * 2) 本服务同时也每 1 秒主动广播一次 announce——即使 Windows 防火墙拦住了发往本机的入站 UDP 探测
 *    包，同一 Wi-Fi 下的手机也能凭广播发现「电脑棋社」，进而自动连接并把电脑上的玩家显示在在线列表里。
 * announce 带 embedded:false / desktop:true / deviceId:''，供客户端选举逻辑识别为电脑大厅。 */
let discoverySocket = null;
let discoveryTimer = null;
const DISCOVERY_INTERVAL_MS = 1000;

function discoveryPayload() {
  return {
    app: 'yunyu-yiqu',
    protocol: PROTOCOL_VERSION,
    port: PORT,
    wsPath: '/ws',
    name: os.hostname(),
    addresses: lanAddresses().map(a => a.address),
    deviceId: '',
    embedded: false,
    desktop: true
  };
}
function discoveryBroadcastTargets() {
  const targets = new Set(['255.255.255.255']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) {
      if (!item || item.family !== 'IPv4' || item.internal || !item.netmask) continue;
      const ip = String(item.address).split('.').map(Number);
      const mask = String(item.netmask).split('.').map(Number);
      if (ip.length !== 4 || mask.length !== 4) continue;
      targets.add(ip.map((v, i) => (v & (~mask[i] & 255)) & 255).join('.'));
    }
  }
  return [...targets];
}
function broadcastAnnounce() {
  if (!discoverySocket) return;
  const buf = Buffer.from(JSON.stringify(discoveryPayload()));
  for (const target of discoveryBroadcastTargets()) {
    try { discoverySocket.send(buf, 0, buf.length, DISCOVERY_PORT, target); } catch (_) {}
  }
}
function startDiscovery() {
  if (discoverySocket) return;
  try {
    discoverySocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    discoverySocket.on('error', err => {
      console.error('[yunyu-yiqu] 发现服务异常:', err.message);
      if (discoveryTimer) { clearInterval(discoveryTimer); discoveryTimer = null; }
      try { discoverySocket.close(); } catch (_) {}
      discoverySocket = null;
    });
    discoverySocket.on('message', (msg, rinfo) => {
      const text = msg.toString('utf8').trim();
      if (text !== DISCOVERY_MAGIC) return;
      const reply = Buffer.from(JSON.stringify(discoveryPayload()));
      try { discoverySocket.send(reply, 0, reply.length, rinfo.port, rinfo.address); } catch (_) {}
    });
    discoverySocket.bind(DISCOVERY_PORT, () => {
      try { discoverySocket.setBroadcast(true); } catch (_) {}
      console.log(`[yunyu-yiqu] 局域网自动发现已开启（UDP ${DISCOVERY_PORT}，主动广播间隔 ${DISCOVERY_INTERVAL_MS}ms）`);
      broadcastAnnounce();
      if (!discoveryTimer) discoveryTimer = setInterval(broadcastAnnounce, DISCOVERY_INTERVAL_MS);
    });
  } catch (e) {
    console.error('[yunyu-yiqu] 无法启动发现服务:', e.message);
  }
}
function stopDiscovery() {
  if (discoveryTimer) { clearInterval(discoveryTimer); discoveryTimer = null; }
  if (discoverySocket) { try { discoverySocket.close(); } catch (_) {} discoverySocket = null; }
}

process.on('SIGTERM', () => { stopDiscovery(); clearInterval(heartbeat); wss.close(); server.close(() => process.exit(0)); });

server.listen(PORT, HOST, () => {
  console.log(`[yunyu-yiqu] Web + WebSocket 已启动: http://${HOST}:${PORT}`);
  console.log(`[yunyu-yiqu] 静态目录: ${WEB_ROOT}`);
  console.log(`[yunyu-yiqu] 局域网地址: ${lanAddresses().map(a => a.address).join(', ')}`);
  if (AUTH_TOKEN) console.log('[yunyu-yiqu] 鉴权已开启（公网模式）');
  startDiscovery();
});

process.on('SIGINT', () => { stopDiscovery(); clearInterval(heartbeat); wss.close(); server.close(() => process.exit(0)); });
