/* WebSocket 客户端：内置大厅自动选举（无需电脑）/ 旧版 UDP 发现 / 手动地址，心跳、自动重连、消息分发 */
(function (global) {
  class NetClient {
    constructor() {
      this.ws = null;
      this.handlers = new Set();
      this.statusHandlers = new Set();
      this.hostHandlers = new Set();
      this.retry = null;
      this.discoverTimer = null;
      this.lobbyTimer = null;
      this.hb = null;
      this.pollBusy = false;
      this.connected = false;
      this.status = 'idle';
      this.failCount = 0;
      this.pinned = false;
      this.clientId = null;
      this.lastPresence = null;
      this.addresses = [];
      this.port = location.port || '3000';
      this.connHostKey = '';
      this.lastConnectAt = 0;
      Promise.resolve(this.start()).catch(() => {});
    }
    clearTimers() {
      if (this.retry) { clearTimeout(this.retry); this.retry = null; }
      if (this.discoverTimer) { clearTimeout(this.discoverTimer); this.discoverTimer = null; }
      if (this.hb) { clearInterval(this.hb); this.hb = null; }
    }
    stopLobby() {
      if (this.lobbyTimer) { clearInterval(this.lobbyTimer); this.lobbyTimer = null; }
      this.pollBusy = false;
    }
    /* 启动：手动 / 链接地址直接连；原生端优先启用内置大厅自动互联；Web 端连当前页面所在服务 */
    async start() {
      const src = Platform.serverSource();
      if (src === 'query' || src === 'manual') { this.connect(); return; }
      if (!Platform.isNative) {
        if (Platform.getServerConfig()) this.connect();
        else this.emitStatus('unconfigured');
        return;
      }
      this.emitStatus('discovering');
      const info = await Platform.ensureLanInfo();
      if (info) {
        this.startLobbyLoop();
        await this.pollLobby(true);
        return;
      }
      /* 内置大厅启动失败（极旧原生插件 / 端口异常）：退回 UDP 扫描电脑棋社 */
      const found = await Platform.autoDiscover(true);
      if (found) return this.connect();
      this.emitStatus('unconfigured');
      this.scheduleDiscover();
    }
    /* ── 内置大厅模式：周期轮询选举结果，主机变化或断线时自动重连/迁移 ── */
    startLobbyLoop() {
      this.stopLobby();
      this.lobbyTimer = setInterval(() => { this.pollLobby(false).catch(() => {}); }, 1200);
    }
    async pollLobby(forceNow) {
      if (this.pollBusy || !Platform.isNative) return null;
      this.pollBusy = true;
      try {
        const res = await Platform.pollLobby({ force: !!forceNow || !this.connected, connected: this.connected });
        if (!res || !res.host) { this.emitStatus('offline'); return null; }
        if (res.changed) {
          this.connectToHost(res.host, res.key);
        } else if (!this.ws && Date.now() - this.lastConnectAt > 1200) {
          this.connectToHost(res.host, res.key);
        }
        return res.host;
      } finally { this.pollBusy = false; }
    }
    connectToHost(host, key) {
      const k = key || Platform.lobbyKey(host);
      const prev = this.connHostKey;
      this.connHostKey = k;
      this.lastConnectAt = Date.now();
      if (prev && prev !== k) this.hostHandlers.forEach(fn => { try { fn(k); } catch (_) {} });
      this.openSocket('ws://' + host.host + '/ws', true);
    }
    onHostChange(fn) { this.hostHandlers.add(fn); return () => this.hostHandlers.delete(fn); }
    /* 进入房间后锁定当前大厅主机，避免对局中途因新设备加入而迁移；退出房间后解除 */
    pin(on) {
      this.pinned = !!on;
      Platform.setLobbyPinned(this.pinned);
    }
    /* 旧版兼容路径：按当前服务器配置直连（Web 页面 / 手动地址 / UDP 发现到的电脑棋社） */
    connect() {
      this.openSocket(Platform.wsUrl('/ws'), false);
    }
    openSocket(url, elected) {
      if (this.retry) { clearTimeout(this.retry); this.retry = null; }
      if (this.ws) { const old = this.ws; this.ws = null; try { old.close(); } catch (_) {} }
      if (!url) { this.connected = false; this.emitStatus('unconfigured'); return; }
      let ws;
      try { ws = new WebSocket(url); }
      catch (_) {
        this.connected = false;
        this.emitStatus('offline');
        if (!elected) this.scheduleReconnect();
        return;
      }
      this.ws = ws;
      this.emitStatus(this.connected ? 'online' : 'connecting');
      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.connected = true;
        this.failCount = 0;
        if (this.retry) { clearTimeout(this.retry); this.retry = null; }
        this.emitStatus('online');
        if (this.hb) clearInterval(this.hb);
        this.hb = setInterval(() => this.send({ type: 'ping', t: Date.now() }), 25000);
      };
      ws.onmessage = ev => {
        if (this.ws !== ws) return;
        let msg;
        try { msg = JSON.parse(ev.data); } catch (_) { return; }
        if (msg.type === 'welcome') {
          this.clientId = msg.clientId || msg.id || this.clientId;
          this.addresses = msg.addresses || [];
          this.port = msg.port || this.port;
        }
        if (msg.type === 'presence') this.lastPresence = msg;
        this.handlers.forEach(fn => fn(msg));
      };
      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.connected = false;
        if (this.hb) { clearInterval(this.hb); this.hb = null; }
        this.failCount++;
        if (elected) {
          this.emitStatus('offline');
          /* 立即重选一次：主机若已离开，选举会切到下一台设备或回到本机大厅 */
          setTimeout(() => { if (this.lobbyTimer) this.pollLobby(false).catch(() => {}); }, 150);
          return;
        }
        /* 旧版自动发现的电脑棋社地址失效（主机换了 IP 或已下线）：重新扫描局域网 */
        if (Platform.serverSource() === 'auto' && this.failCount >= 2) {
          this.failCount = 0;
          this.emitStatus('discovering');
          Platform.autoDiscover(true).then(found => {
            if (found) this.connect();
            else { this.emitStatus('unconfigured'); this.scheduleDiscover(); }
          });
          return;
        }
        this.emitStatus('offline');
        this.scheduleReconnect();
      };
      ws.onerror = () => { try { ws.close(); } catch (_) {} };
    }
    /* 旧版兼容：定时重新扫描（电脑棋社主机可能稍后才启动） */
    scheduleDiscover() {
      if (this.discoverTimer || this.lobbyTimer) return;
      this.discoverTimer = setTimeout(async () => {
        this.discoverTimer = null;
        if (Platform.getServerConfig()) return this.connect();
        this.emitStatus('discovering');
        const found = await Platform.autoDiscover(true);
        if (found) this.connect();
        else { this.emitStatus('unconfigured'); this.scheduleDiscover(); }
      }, 5000);
    }
    scheduleReconnect() {
      if (this.retry) return;
      this.retry = setTimeout(() => {
        this.retry = null;
        if (Platform.getServerConfig()) return this.connect();
        if (Platform.isNative) {
          this.emitStatus('discovering');
          Platform.autoDiscover(true).then(found => {
            if (found) this.connect();
            else { this.emitStatus('unconfigured'); this.scheduleDiscover(); }
          });
        } else this.emitStatus('unconfigured');
      }, 2500);
    }
    reconfigure() {
      this.clearTimers();
      this.stopLobby();
      if (this.ws) { const old = this.ws; this.ws = null; try { old.close(); } catch (_) {} }
      this.connected = false;
      this.failCount = 0;
      this.connHostKey = '';
      this.start();
    }
    /* 「扫描局域网」按钮：清空选举结果重新发现；手动/链接地址则重连 */
    async rescan() {
      const src = Platform.serverSource();
      if (src === 'manual' || src === 'query' || !Platform.isNative) {
        this.reconfigure();
        return Platform.getServerConfig();
      }
      this.clearTimers();
      if (this.ws) { const old = this.ws; this.ws = null; try { old.close(); } catch (_) {} }
      this.connected = false;
      if (!this.lobbyTimer) {
        /* 旧版 UDP 扫描电脑棋社 */
        this.emitStatus('discovering');
        const found = await Platform.autoDiscover(true);
        if (found) { this.connect(); return found; }
        this.emitStatus('unconfigured');
        this.scheduleDiscover();
        return null;
      }
      /* 内置大厅模式：重新选举（会主动向同网段广播探测，约 1~2 秒内收敛）。
       * 若首次只选到「本机」，说明附近设备缓存可能还没刷新（电脑棋社每秒广播、手机 1.5 秒探测），
       * 稍等片刻再强制重选两次，避免明明有电脑棋社却提示只有本机。 */
      Platform.resetLobbyHost();
      this.emitStatus('discovering');
      let host = await this.pollLobby(true);
      for (let i = 0; i < 2 && host && host.isSelf; i++) {
        await new Promise(r => setTimeout(r, 450));
        Platform.resetLobbyHost();
        host = await this.pollLobby(true);
      }
      return host ? Platform.getServerConfig() : null;
    }
    send(obj) {
      if (this.ws && this.ws.readyState === 1) {
        try { this.ws.send(JSON.stringify(obj)); return true; } catch (_) {}
      }
      return false;
    }
    onMessage(fn) {
      this.handlers.add(fn);
      if (this.lastPresence) fn(this.lastPresence);
      return () => this.handlers.delete(fn);
    }
    onStatus(fn) { this.statusHandlers.add(fn); return () => this.statusHandlers.delete(fn); }
    emitStatus(s) {
      this.status = s;
      this.statusHandlers.forEach(fn => fn(s));
    }
    lanUrl() {
      const info = Platform.lobbyInfo();
      if (info && info.kind === 'self' && info.lanIp) return 'http://' + info.lanIp + ':' + info.port;
      const cfg = Platform.getServerConfig();
      if (cfg) return (cfg.secure ? 'https://' : 'http://') + cfg.host;
      const ip = (this.addresses[0] && this.addresses[0].address) || location.hostname;
      return 'http://' + ip + ':' + this.port;
    }
  }
  global.Net = new NetClient();
})(window);
