package club.yunyu.yiqu;

import org.java_websocket.WebSocket;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.server.WebSocketServer;
import org.json.JSONArray;
import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * 云屿弈趣 · APK 内置局域网大厅服务器（协议 v2，与 server/index.js 等价）
 *
 * 每台手机打开游戏就在本机启动一个小型大厅：
 *   - TCP WebSocket（默认 3000，被占用时自动顺延到 3010）承载在线列表、邀请、房间与中继；
 *   - UDP 发现端口（默认 3001）回应其它设备的探测，并周期性广播探测、缓存同网段设备。
 * 前端据此在所有设备中自动选举一台作为当前大厅主机（电脑棋社服务优先，其次 deviceId 最小者），
 * 因此两台手机/平板在同一 Wi-Fi（或同一手机热点）下打开游戏即可互相发现并邀请对弈，无需电脑。
 *
 * 本类不依赖 Android API（org.json 与 Java-WebSocket 在 Android 与桌面 JVM 均可用），便于在 JVM 上回归测试。
 */
public class LanServer extends WebSocketServer {

    public static final int PROTOCOL_VERSION = 2;
    public static final String APP_ID = "yunyu-yiqu";
    public static final String DISCOVERY_MAGIC = "YUNYU_YIQU_DISCOVER";
    public static final int DEFAULT_PORT = 3000;
    public static final int DEFAULT_DISCOVERY_PORT = 3001;

    private static final int MAX_PLAYERS = 6;
    private static final long INVITE_TTL_MS = 60_000L;
    private static final long ROOM_IDLE_MS = 2 * 60 * 60 * 1000L;
    private static final long PEER_TTL_MS = 4500L;
    private static final String ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final Set<String> GAMES = new HashSet<>(
            Arrays.asList("gomoku", "xiangqi", "go", "sudoku", "jump"));

    private final int port;
    private final int discoveryPort;
    private final String deviceName;
    private final String deviceId;
    private final SecureRandom random = new SecureRandom();

    private final Object lock = new Object();
    private final Map<Integer, Client> clients = new LinkedHashMap<>();
    private final Map<WebSocket, Client> bySocket = new LinkedHashMap<>();
    private final Map<String, Room> rooms = new LinkedHashMap<>();
    private final Map<Integer, Invite> invites = new LinkedHashMap<>();
    private int nextClientId = 1;
    private int nextInviteId = 1;

    private final CountDownLatch startedLatch = new CountDownLatch(1);
    private volatile boolean startedOk = false;
    private volatile String startError = "内置大厅启动失败";
    private ScheduledExecutorService scheduler;
    private Discovery discovery;
    private final ConcurrentHashMap<String, Peer> peers = new ConcurrentHashMap<>();

    public LanServer(int port, int discoveryPort, String deviceName, String deviceId) {
        super(new InetSocketAddress(port));
        this.port = port;
        this.discoveryPort = discoveryPort;
        this.deviceName = deviceName == null || deviceName.isEmpty() ? "Android" : deviceName;
        this.deviceId = deviceId == null || deviceId.isEmpty() ? randomHex(8) : deviceId;
    }

    public int getPort() { return port; }
    public int getDiscoveryPort() { return discoveryPort; }
    public String getDeviceId() { return deviceId; }
    public String getDeviceName() { return deviceName; }

    /** 同步启动：端口绑定成功才返回，否则抛出带原因的异常（便于上层换端口重试） */
    public void startAndWait(long timeoutMs) throws Exception {
        start();
        if (!startedLatch.await(timeoutMs, TimeUnit.MILLISECONDS) || !startedOk) {
            try { stop(500); } catch (Exception ignored) {}
            throw new Exception(startError);
        }
    }

    public void shutdown() {
        try { if (discovery != null) discovery.running = false; } catch (Exception ignored) {}
        try { if (scheduler != null) scheduler.shutdownNow(); } catch (Exception ignored) {}
        try { stop(800); } catch (Exception ignored) {}
    }

    /* ───────────────────────── Java-WebSocket 回调 ───────────────────────── */

    @Override
    public void onStart() {
        startedOk = true;
        try {
            scheduler = Executors.newSingleThreadScheduledExecutor();
            scheduler.scheduleAtFixedRate(new Runnable() {
                @Override public void run() { tick(); }
            }, 1, 1, TimeUnit.SECONDS);
            discovery = new Discovery();
            Thread t = new Thread(discovery, "yiqi-lan-discovery");
            t.setDaemon(true);
            t.start();
        } catch (Exception ignored) {}
        startedLatch.countDown();
    }

    @Override
    public void onError(WebSocket conn, Exception ex) {
        if (!startedOk) {
            startError = ex == null ? "内置大厅启动失败"
                    : (ex.getMessage() == null ? ex.toString() : ex.getMessage());
            startedLatch.countDown();
            return;
        }
        if (conn != null) {
            synchronized (lock) {
                disconnectLocked(bySocket.get(conn));
            }
        }
    }

    @Override
    public void onOpen(WebSocket conn, ClientHandshake handshake) {
        synchronized (lock) {
            Client c = new Client(conn, nextClientId++);
            clients.put(c.id, c);
            bySocket.put(conn, c);
            send(conn, obj("type", "welcome", "id", c.id, "clientId", c.id, "port", port,
                    "protocol", PROTOCOL_VERSION, "addresses", new JSONArray(lanAddresses()),
                    "embedded", true, "deviceId", deviceId, "hostName", deviceName));
            broadcastPresenceLocked();
        }
    }

    @Override
    public void onClose(WebSocket conn, int code, String reason, boolean remote) {
        synchronized (lock) {
            disconnectLocked(bySocket.get(conn));
        }
    }

    @Override
    public void onMessage(WebSocket conn, String message) {
        Client c;
        synchronized (lock) { c = bySocket.get(conn); }
        if (c == null) return;
        JSONObject msg;
        try {
            msg = new JSONObject(message);
        } catch (Exception e) {
            synchronized (lock) { send(conn, obj("type", "error", "message", "消息格式错误")); }
            return;
        }
        String type = msg.optString("type", "");
        if (type.isEmpty()) return;
        synchronized (lock) {
            try {
                handle(c, msg, type);
            } catch (Exception ignored) {
                send(c.ws, obj("type", "error", "message", "操作失败"));
            }
        }
    }

    /* ───────────────────────── 消息处理（调用方持有 lock） ───────────────────────── */

    private void handle(Client client, JSONObject msg, String type) {
        switch (type) {
            case "ping":
                send(client.ws, obj("type", "pong", "t", msg.opt("t")));
                break;

            case "hello": {
                String name = cleanName(msg.optString("name", ""));
                if (!name.equals(client.name)) {
                    client.name = name;
                    if (client.room != null) {
                        JSONObject out = obj("type", "peer_name", "seat", client.seat, "name", name);
                        for (Client rc : client.room.clients.values()) {
                            if (rc != client) send(rc.ws, out);
                        }
                    }
                    broadcastPresenceLocked();
                }
                send(client.ws, obj("type", "hello", "id", client.id, "name", client.name));
                send(client.ws, obj("type", "presence", "users", new JSONArray(presenceUsersLocked())));
                break;
            }

            case "invite": {
                if (isBusy(client)) { error(client, "你当前正在对局或有待处理的邀请"); return; }
                Client to = clients.get(msg.optInt("to", -1));
                if (to == null || to.id == client.id) { error(client, "对方已离线"); return; }
                if (isBusy(to)) { error(client, "对方正在对弈或有待处理的邀请"); return; }
                String game = msg.optString("game", "");
                if (!GAMES.contains(game)) { error(client, "不支持的游戏"); return; }
                int id = nextInviteId++;
                JSONObject settings = obj("game", game,
                        "difficulty", clampInt(msg.opt("difficulty"), 1, 3, 1),
                        "goSize", clampGoSize(msg.opt("goSize"), 9),
                        "jumpRule", "adjacent".equals(msg.optString("jumpRule", "")) ? "adjacent" : "seesaw");
                String nameArg = msg.optString("name", "");
                if (!nameArg.isEmpty()) client.name = cleanName(nameArg);
                client.inviteTo = id;
                to.inviteFrom = id;
                Invite inv = new Invite();
                inv.id = id;
                inv.from = client.id;
                inv.to = to.id;
                inv.settings = settings;
                inv.createdAt = System.currentTimeMillis();
                invites.put(id, inv);
                send(client.ws, withType(settings, "invite_sent", "id", id, "to", to.id, "toName", to.name));
                send(to.ws, withType(settings, "invite", "id", id, "from", client.id, "fromName", client.name));
                broadcastPresenceLocked();
                break;
            }

            case "invite_accept": {
                Invite inv = invites.get(msg.optInt("id", -1));
                if (inv == null || inv.to != client.id) { error(client, "邀请已失效"); return; }
                Client host = clients.get(inv.from);
                if (host == null || !host.ws.isOpen()) {
                    clearInviteLocked(inv.id, "invite_expired", true);
                    return;
                }
                boolean hostBusy = host.room != null || (host.inviteTo != 0 && host.inviteTo != inv.id);
                boolean guestBusy = client.room != null || (client.inviteFrom != 0 && client.inviteFrom != inv.id);
                if (hostBusy || guestBusy) {
                    clearInviteLocked(inv.id, "invite_declined", true);
                    error(client, "双方状态已变化，无法开局"); return;
                }
                invites.remove(inv.id);
                host.inviteTo = 0;
                client.inviteFrom = 0;
                createRoomWithLocked(host, client, inv.settings);
                break;
            }

            case "invite_decline": {
                Invite inv = invites.get(msg.optInt("id", -1));
                if (inv == null || inv.to != client.id) return;
                clearInviteLocked(inv.id, "invite_declined", true);
                break;
            }

            case "invite_cancel": {
                Invite inv = invites.get(msg.optInt("id", -1));
                if (inv == null || inv.from != client.id) return;
                clearInviteLocked(inv.id, "invite_cancelled", true);
                break;
            }

            case "create": {
                leaveRoomLocked(client);
                clearClientInvitesLocked(client, "invite_cancelled");
                String game = msg.optString("game", "");
                if (!GAMES.contains(game)) { error(client, "不支持的游戏"); return; }
                String code = makeRoomCodeLocked();
                if (code == null) { error(client, "房间创建失败，请重试"); return; }
                Room room = new Room();
                room.code = code;
                room.game = game;
                room.difficulty = clampInt(msg.opt("difficulty"), 1, 3, 1);
                room.goSize = clampGoSize(msg.opt("goSize"), 9);
                room.playerCount = clampInt(msg.opt("playerCount"), 2, MAX_PLAYERS, 2);
                room.jumpRule = "adjacent".equals(msg.optString("jumpRule", "")) ? "adjacent" : "seesaw";
                room.seats = new String[room.playerCount];
                Arrays.fill(room.seats, "");
                long now = System.currentTimeMillis();
                room.createdAt = now;
                room.lastActive = now;
                client.name = cleanName(msg.optString("name", ""));
                client.room = room;
                client.seat = 0;
                room.seats[0] = client.name;
                room.clients.put(0, client);
                rooms.put(code, room);
                send(client.ws, withType(roomSettings(room), "created", "room", code, "seat", 0, "name", client.name));
                broadcastPresenceLocked();
                break;
            }

            case "join": {
                leaveRoomLocked(client);
                clearClientInvitesLocked(client, "invite_cancelled");
                String code = msg.optString("room", "").toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]", "");
                Room room = rooms.get(code);
                if (room == null) { error(client, "房间不存在，请确认房间号"); return; }
                int seat = -1;
                for (int i = 0; i < room.seats.length; i++) {
                    if (room.seats[i] == null || room.seats[i].isEmpty()) { seat = i; break; }
                }
                if (seat < 0) { error(client, "房间已满"); return; }
                client.name = cleanName(msg.optString("name", ""));
                client.room = room;
                client.seat = seat;
                room.seats[seat] = client.name;
                room.clients.put(seat, client);
                room.lastActive = System.currentTimeMillis();
                String opponentName = room.seats[0] == null || room.seats[0].isEmpty() ? "房主" : room.seats[0];
                send(client.ws, withType(roomSettings(room), "joined", "room", code, "seat", seat,
                        "name", client.name, "opponentName", opponentName));
                broadcast(room, withType(roomSettings(room), "peer_joined", "seat", seat,
                        "opponentName", client.name), seat);
                broadcastPresenceLocked();
                break;
            }

            case "leave":
                leaveRoomLocked(client);
                break;

            case "rematch": {
                Room room = client.room;
                if (room == null || client.seat != 0) { error(client, "只有房主可以重新开局"); return; }
                JSONObject p = msg.optJSONObject("payload");
                if (p == null) p = new JSONObject();
                if (p.has("difficulty")) room.difficulty = clampInt(p.opt("difficulty"), 1, 3, room.difficulty);
                int gs = p.optInt("goSize", 0);
                if (gs == 9 || gs == 13 || gs == 19) room.goSize = gs;
                String jr = p.optString("jumpRule", "");
                if (!jr.isEmpty()) room.jumpRule = "adjacent".equals(jr) ? "adjacent" : "seesaw";
                room.lastActive = System.currentTimeMillis();
                JSONObject out = obj("type", "rematch", "seat", 0, "payload", p,
                        "playerCount", room.playerCount, "seats", new JSONArray(Arrays.asList(room.seats)));
                for (Client rc : room.clients.values()) send(rc.ws, out);
                break;
            }

            case "relay": {
                Room room = client.room;
                JSONObject payload = msg.optJSONObject("payload");
                if (room == null || payload == null) return;
                room.lastActive = System.currentTimeMillis();
                JSONObject out = obj("type", "relay", "seat", client.seat, "name", client.name, "payload", payload);
                int toSeat = Integer.MIN_VALUE;
                Object toObj = payload.opt("to");
                if (toObj instanceof Number) {
                    double d = ((Number) toObj).doubleValue();
                    if (d == Math.floor(d)) toSeat = (int) d;
                }
                if (room.clients.containsKey(toSeat)) {
                    send(room.clients.get(toSeat).ws, out);
                } else {
                    broadcast(room, out, client.seat);
                }
                break;
            }

            default:
                error(client, "未知消息类型");
        }
    }

    /* ───────────────────────── 房间 / 在线列表 / 邀请 逻辑 ───────────────────────── */

    private static final class Client {
        final WebSocket ws;
        final int id;
        String name = "棋友";
        Room room;
        int seat = -1;
        int inviteTo = 0;
        int inviteFrom = 0;
        Client(WebSocket ws, int id) { this.ws = ws; this.id = id; }
    }

    private static final class Room {
        String code;
        String game;
        String jumpRule = "seesaw";
        int difficulty = 1;
        int goSize = 9;
        int playerCount = 2;
        String[] seats = new String[0];
        final Map<Integer, Client> clients = new LinkedHashMap<>();
        long createdAt;
        long lastActive;
    }

    private static final class Invite {
        int id;
        int from;
        int to;
        JSONObject settings;
        long createdAt;
    }

    private boolean isBusy(Client c) {
        return c.room != null || c.inviteTo != 0 || c.inviteFrom != 0;
    }

    private List<JSONObject> presenceUsersLocked() {
        List<JSONObject> users = new ArrayList<>();
        for (Client c : clients.values()) {
            String status = c.room != null ? "playing" : ((c.inviteTo != 0 || c.inviteFrom != 0) ? "inviting" : "idle");
            users.add(obj("id", c.id, "name", c.name, "status", status,
                    "room", c.room != null ? c.room.code : ""));
        }
        return users;
    }

    private void broadcastPresenceLocked() {
        JSONObject p = obj("type", "presence", "users", new JSONArray(presenceUsersLocked()));
        for (Client c : clients.values()) send(c.ws, p);
    }

    private void clearInviteLocked(int inviteId, String reason, boolean notify) {
        Invite inv = invites.remove(inviteId);
        if (inv == null) return;
        Client from = clients.get(inv.from);
        Client to = clients.get(inv.to);
        if (from != null && from.inviteTo == inv.id) from.inviteTo = 0;
        if (to != null && to.inviteFrom == inv.id) to.inviteFrom = 0;
        if (notify) {
            if (from != null) send(from.ws, obj("type", reason, "id", inv.id, "peerId", inv.to,
                    "peerName", to != null ? to.name : ""));
            if (to != null) send(to.ws, obj("type", reason, "id", inv.id, "peerId", inv.from,
                    "peerName", from != null ? from.name : ""));
        }
        broadcastPresenceLocked();
    }

    private void clearClientInvitesLocked(Client client, String reason) {
        List<Integer> hit = new ArrayList<>();
        for (Invite inv : invites.values()) {
            if (inv.from == client.id || inv.to == client.id) hit.add(inv.id);
        }
        for (int id : hit) clearInviteLocked(id, reason, true);
    }

    private void createRoomWithLocked(Client host, Client guest, JSONObject opts) {
        String code = makeRoomCodeLocked();
        if (code == null) { error(host, "房间创建失败，请重试"); return; }
        Room room = new Room();
        room.code = code;
        room.game = opts.optString("game", "gomoku");
        room.difficulty = clampInt(opts.opt("difficulty"), 1, 3, 1);
        room.goSize = clampGoSize(opts.opt("goSize"), 9);
        room.playerCount = 2;
        room.jumpRule = "adjacent".equals(opts.optString("jumpRule", "")) ? "adjacent" : "seesaw";
        room.seats = new String[]{"", ""};
        long now = System.currentTimeMillis();
        room.createdAt = now;
        room.lastActive = now;
        host.room = room; host.seat = 0; room.seats[0] = host.name; room.clients.put(0, host);
        guest.room = room; guest.seat = 1; room.seats[1] = guest.name; room.clients.put(1, guest);
        rooms.put(code, room);
        send(host.ws, withType(roomSettings(room), "created", "room", code, "seat", 0, "name", host.name,
                "opponentName", guest.name, "peerOnline", true));
        send(guest.ws, withType(roomSettings(room), "joined", "room", code, "seat", 1, "name", guest.name,
                "opponentName", host.name));
        broadcastPresenceLocked();
    }

    private void leaveRoomLocked(Client client) {
        Room room = client.room;
        if (room == null) return;
        int seat = client.seat;
        client.room = null;
        client.seat = -1;
        room.clients.remove(seat);
        if (seat >= 0 && seat < room.seats.length) room.seats[seat] = "";
        room.lastActive = System.currentTimeMillis();
        broadcast(room, obj("type", "peer_left", "seat", seat), seat);
        send(client.ws, obj("type", "left"));
        if (room.clients.isEmpty()) rooms.remove(room.code);
        broadcastPresenceLocked();
    }

    private void disconnectLocked(Client client) {
        if (client == null) return;
        clearClientInvitesLocked(client, "invite_cancelled");
        leaveRoomLocked(client);
        clients.remove(client.id);
        bySocket.remove(client.ws);
        broadcastPresenceLocked();
    }

    private void tick() {
        synchronized (lock) {
            long now = System.currentTimeMillis();
            List<Integer> expiredInvites = new ArrayList<>();
            for (Invite inv : invites.values()) {
                if (now - inv.createdAt > INVITE_TTL_MS) expiredInvites.add(inv.id);
            }
            for (int id : expiredInvites) clearInviteLocked(id, "invite_expired", true);

            List<String> expiredRooms = new ArrayList<>();
            for (Room room : rooms.values()) {
                if (now - room.lastActive > ROOM_IDLE_MS) expiredRooms.add(room.code);
            }
            for (String code : expiredRooms) {
                Room room = rooms.get(code);
                if (room == null) continue;
                for (Client rc : new ArrayList<>(room.clients.values())) {
                    send(rc.ws, obj("type", "error", "message", "房间已超时关闭"));
                    rc.room = null;
                    rc.seat = -1;
                }
                room.clients.clear();
                rooms.remove(code);
            }
            if (!expiredRooms.isEmpty()) broadcastPresenceLocked();
        }
    }

    private JSONObject roomSettings(Room room) {
        JSONObject o = obj("game", room.game, "difficulty", room.difficulty, "goSize", room.goSize,
                "playerCount", room.playerCount, "jumpRule", room.jumpRule);
        putQuiet(o, "seats", new JSONArray(Arrays.asList(room.seats)));
        return o;
    }

    private String makeRoomCodeLocked() {
        for (int i = 0; i < 50; i++) {
            StringBuilder sb = new StringBuilder(6);
            byte[] buf = new byte[6];
            random.nextBytes(buf);
            for (int j = 0; j < 6; j++) sb.append(ROOM_CHARS.charAt((buf[j] & 0xff) % ROOM_CHARS.length()));
            String code = sb.toString();
            if (!rooms.containsKey(code)) return code;
        }
        return null;
    }

    private void error(Client c, String message) {
        send(c.ws, obj("type", "error", "message", message));
    }

    private void broadcast(Room room, JSONObject out, int exceptSeat) {
        for (Map.Entry<Integer, Client> e : room.clients.entrySet()) {
            if (e.getKey() == exceptSeat) continue;
            send(e.getValue().ws, out);
        }
    }

    private void send(WebSocket ws, JSONObject o) {
        if (ws == null || !ws.isOpen()) return;
        try { ws.send(o.toString()); } catch (Exception ignored) {}
    }

    private static String cleanName(String v) {
        String s = v == null ? "" : v.trim();
        if (s.length() > 12) s = s.substring(0, 12);
        return s.isEmpty() ? "棋友" : s;
    }

    private static int clampInt(Object v, int min, int max, int fallback) {
        if (!(v instanceof Number)) return fallback;
        double d = ((Number) v).doubleValue();
        if (d != Math.floor(d)) return fallback;
        int n = (int) d;
        return n >= min && n <= max ? n : fallback;
    }

    private static int clampGoSize(Object v, int fallback) {
        if (!(v instanceof Number)) return fallback;
        int n = ((Number) v).intValue();
        return (n == 9 || n == 13 || n == 19) ? n : fallback;
    }

    /* ───────────────────────── UDP 局域网发现 ───────────────────────── */

    private final class Peer {
        String key;
        String host;
        String name = "";
        String deviceId = "";
        int port = 3000;
        boolean embedded = false;
        boolean desktop = false;
        volatile long lastSeen = 0;
    }

    private final class Discovery implements Runnable {
        volatile boolean running = true;
        private DatagramSocket socket;

        @Override
        public void run() {
            byte[] probe = DISCOVERY_MAGIC.getBytes(StandardCharsets.UTF_8);
            byte[] buf = new byte[4096];
            long lastProbe = 0;
            try {
                socket = new DatagramSocket(null);
                socket.setReuseAddress(true);
                socket.bind(new InetSocketAddress(discoveryPort));
                socket.setBroadcast(true);
                socket.setSoTimeout(500);
            } catch (Exception e) {
                return;
            }
            while (running) {
                long now = System.currentTimeMillis();
                if (now - lastProbe >= 1500) {
                    lastProbe = now;
                    for (String target : broadcastTargets()) {
                        try {
                            socket.send(new DatagramPacket(probe, probe.length,
                                    InetAddress.getByName(target), discoveryPort));
                        } catch (Exception ignored) {}
                    }
                }
                try {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    socket.receive(pkt);
                    handlePacket(pkt, now);
                } catch (SocketTimeoutException ignored) {
                } catch (Exception e) {
                    if (!running) break;
                }
            }
            try { socket.close(); } catch (Exception ignored) {}
        }

        private void handlePacket(DatagramPacket pkt, long now) {
            String text = new String(pkt.getData(), pkt.getOffset(), pkt.getLength(),
                    StandardCharsets.UTF_8).trim();
            if (text.isEmpty()) return;
            if (DISCOVERY_MAGIC.equals(text)) {
                // 别的设备在找棋社：回告自己的大厅信息（兼容 v1.0.2 的扫描与电脑端发现）
                byte[] reply = announce().toString().getBytes(StandardCharsets.UTF_8);
                try {
                    socket.send(new DatagramPacket(reply, reply.length, pkt.getAddress(), pkt.getPort()));
                } catch (Exception ignored) {}
                return;
            }
            if (text.charAt(0) != '{') return;
            JSONObject o;
            try { o = new JSONObject(text); } catch (Exception e) { return; }
            if (!APP_ID.equals(o.optString("app"))) return;
            String host = pkt.getAddress().getHostAddress();
            int p = o.optInt("port", 3000);
            String did = o.optString("deviceId", "");
            boolean embedded = o.optBoolean("embedded", false);
            if (embedded && deviceId.equals(did)) return; // 自己发出的应答
            String key = host + ":" + p;
            Peer peer = peers.get(key);
            if (peer == null) {
                peer = new Peer();
                peer.key = key;
                peers.put(key, peer);
            }
            peer.host = host;
            peer.port = p;
            peer.name = o.optString("name", "");
            peer.deviceId = did;
            peer.embedded = embedded;
            peer.desktop = !embedded || did.isEmpty();
            peer.lastSeen = now;
        }
    }

    private JSONObject announce() {
        JSONObject o = obj("app", APP_ID, "protocol", PROTOCOL_VERSION, "port", port, "wsPath", "/ws",
                "name", deviceName, "deviceId", deviceId, "embedded", true);
        putQuiet(o, "addresses", new JSONArray(lanAddresses()));
        return o;
    }

    /** 最近 4.5 秒内活跃的同网段设备（不含自己）；桌面棋社服务标记为 desktop=true */
    public JSONArray getPeers() {
        JSONArray arr = new JSONArray();
        long now = System.currentTimeMillis();
        for (Peer p : new ArrayList<>(peers.values())) {
            if (now - p.lastSeen > PEER_TTL_MS) {
                peers.remove(p.key);
                continue;
            }
            arr.put(obj("host", p.host, "port", p.port, "name", p.name, "deviceId", p.deviceId,
                    "embedded", p.embedded, "desktop", p.desktop));
        }
        return arr;
    }

    private static List<String> broadcastTargets() {
        LinkedHashSet<String> targets = new LinkedHashSet<>();
        targets.add("255.255.255.255");
        try {
            Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
            while (ifs != null && ifs.hasMoreElements()) {
                NetworkInterface nif = ifs.nextElement();
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InterfaceAddress ia : nif.getInterfaceAddresses()) {
                    InetAddress b = ia.getBroadcast();
                    if (b instanceof Inet4Address) targets.add(b.getHostAddress());
                    InetAddress addr = ia.getAddress();
                    if (addr instanceof Inet4Address) {
                        String h = addr.getHostAddress();
                        int idx = h.lastIndexOf('.');
                        if (idx > 0) targets.add(h.substring(0, idx) + ".255");
                    }
                }
            }
        } catch (Exception ignored) {}
        return new ArrayList<>(targets);
    }

    public static List<String> lanAddresses() {
        List<String> out = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
            while (ifs != null && ifs.hasMoreElements()) {
                NetworkInterface nif = ifs.nextElement();
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InterfaceAddress ia : nif.getInterfaceAddresses()) {
                    InetAddress addr = ia.getAddress();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        out.add(addr.getHostAddress());
                    }
                }
            }
        } catch (Exception ignored) {}
        if (out.isEmpty()) out.add("127.0.0.1");
        return out;
    }

    /* ───────────────────────── JSON 小工具 ───────────────────────── */

    /** 用 kv 参数对构造 JSONObject，自动吞掉 JSONException（键值对里的对象会被原样包装） */
    static JSONObject obj(Object... kv) {
        JSONObject o = new JSONObject();
        for (int i = 0; i + 1 < kv.length; i += 2) putQuiet(o, String.valueOf(kv[i]), kv[i + 1]);
        return o;
    }

    private static void putQuiet(JSONObject o, String k, Object v) {
        try { o.put(k, v); } catch (Exception ignored) {}
    }

    private static JSONObject withType(JSONObject base, String type, Object... kv) {
        JSONObject o = new JSONObject();
        try {
            JSONArray names = base.names();
            if (names != null) {
                for (int i = 0; i < names.length(); i++) {
                    String k = names.getString(i);
                    o.put(k, base.get(k));
                }
            }
        } catch (Exception ignored) {}
        putQuiet(o, "type", type);
        for (int i = 0; i + 1 < kv.length; i += 2) putQuiet(o, String.valueOf(kv[i]), kv[i + 1]);
        return o;
    }

    static String randomHex(int bytes) {
        byte[] buf = new byte[bytes];
        new SecureRandom().nextBytes(buf);
        StringBuilder sb = new StringBuilder(bytes * 2);
        for (byte b : buf) sb.append(String.format("%02x", b & 0xff));
        return sb.toString();
    }
}
