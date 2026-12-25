/* 云屿弈趣 — 局域网 / 公网 WebSocket 房间中继服务
 * 协议兼容原站：welcome / create / join / leave / rematch / relay / error
 * 公网预留：AUTH_TOKEN 鉴权、PROXY_PROTOCOL、协议版本字段、消息校验与限流
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const WEB_ROOT = path.resolve(process.env.WEB_ROOT || path.join(__dirname, '..', 'web'));
const AUTH_TOKEN = process.env.AUTH_TOKEN || '';           // 公网部署时设置，客户端 ws://host/ws?token=xxx
const PROTOCOL_VERSION = 1;
const MAX_PLAYERS = 6;
const MAX_MESSAGE_BYTES = 64 * 1024;
const HEARTBEAT_MS = 30000;
const ROOM_IDLE_MS = 2 * 60 * 60 * 1000;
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
let nextClientId = 1;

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
  client.room = null;
  room.clients.delete(client.seat);
  room.seats[client.seat] = '';
  room.lastActive = Date.now();
  broadcast(room, { type: 'peer_left', seat: client.seat });
  send(client.ws, { type: 'left' });
  if (room.clients.size === 0) rooms.delete(room.code);
}

const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch (_) { res.writeHead(400); return res.end('Bad Request'); }
  if (pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, protocol: PROTOCOL_VERSION, rooms: rooms.size, port: PORT }));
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
  const client = { ws, id: nextClientId++, room: null, seat: -1, name: '棋友', alive: true, lastMsg: 0, hits: 0 };
  if (AUTH_TOKEN) {
    const token = new URL(req.url, 'http://localhost').searchParams.get('token');
    if (token !== AUTH_TOKEN) { sendError(ws, '需要有效的访问令牌'); ws.close(4001); return; }
  }
  send(ws, { type: 'welcome', id: client.id, port: PORT, protocol: PROTOCOL_VERSION, addresses: lanAddresses() });

  ws.on('pong', () => { client.alive = true; });
  ws.on('close', () => leaveRoom(client));
  ws.on('error', () => leaveRoom(client));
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

      case 'create': {
        leaveRoom(client);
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
        break;
      }

      case 'join': {
        leaveRoom(client);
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

server.listen(PORT, HOST, () => {
  console.log(`[yiqi] Web + WebSocket 已启动: http://${HOST}:${PORT}`);
  console.log(`[yiqi] 静态目录: ${WEB_ROOT}`);
  console.log(`[yiqi] 局域网地址: ${lanAddresses().map(a => a.address).join(', ')}`);
  if (AUTH_TOKEN) console.log('[yiqi] 鉴权已开启（公网模式）');
});

process.on('SIGINT', () => { clearInterval(heartbeat); wss.close(); server.close(() => process.exit(0)); });
