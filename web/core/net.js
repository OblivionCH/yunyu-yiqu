/* WebSocket 客户端：局域网自动发现 / 手动地址、心跳、自动重连、消息分发 */
(function (global) {
  class NetClient {
    constructor() {
      this.ws = null;
      this.handlers = new Set();
      this.statusHandlers = new Set();
      this.retry = null;
      this.discoverTimer = null;
      this.hb = null;
      this.connected = false;
      this.status = 'idle';
      this.failCount = 0;
      this.clientId = null;
      this.lastPresence = null;
      this.addresses = [];
      this.port = location.port || '3000';
      this.start();
    }
    clearTimers() {
      if (this.retry) { clearTimeout(this.retry); this.retry = null; }
      if (this.discoverTimer) { clearTimeout(this.discoverTimer); this.discoverTimer = null; }
      if (this.hb) { clearInterval(this.hb); this.hb = null; }
    }
    /* 启动：已有地址（手动 / 链接）直接连；否则先做局域网自动发现 */
    async start() {
      if (!Platform.getServerConfig()) {
        if (!Platform.isNative) { this.emitStatus('unconfigured'); return; }
        this.emitStatus('discovering');
        const found = await Platform.autoDiscover();
        if (found) return this.connect();
        this.emitStatus('unconfigured');
        this.scheduleDiscover();
        return;
      }
      this.connect();
    }
    /* 定时重新扫描（同一 Wi-Fi 下的棋社主机可能稍后才启动） */
    scheduleDiscover() {
      if (this.discoverTimer) return;
      this.discoverTimer = setTimeout(async () => {
        this.discoverTimer = null;
        if (Platform.getServerConfig()) return this.connect();
        this.emitStatus('discovering');
        const found = await Platform.autoDiscover();
        if (found) this.connect();
        else { this.emitStatus('unconfigured'); this.scheduleDiscover(); }
      }, 5000);
    }
    connect() {
      if (this.retry) { clearTimeout(this.retry); this.retry = null; }
      const url = Platform.wsUrl('/ws');
      if (!url) { this.connected = false; this.emitStatus('unconfigured'); return; }
      let ws;
      try { ws = new WebSocket(url); }
      catch (_) { this.emitStatus('offline'); this.scheduleReconnect(); return; }
      this.ws = ws;
      this.emitStatus(this.connected ? 'online' : 'offline');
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
        /* 自动发现的地址失效（主机换了 IP 或已下线）：重新扫描局域网 */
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
    scheduleReconnect() {
      if (this.retry) return;
      this.retry = setTimeout(() => {
        this.retry = null;
        if (Platform.getServerConfig()) return this.connect();
        if (Platform.isNative) { this.emitStatus('discovering'); Platform.autoDiscover(true).then(found => {
          if (found) this.connect();
          else { this.emitStatus('unconfigured'); this.scheduleDiscover(); }
        }); }
        else this.emitStatus('unconfigured');
      }, 2500);
    }
    reconfigure() {
      this.clearTimers();
      if (this.ws) { const old = this.ws; this.ws = null; try { old.close(); } catch (_) {} }
      this.connected = false;
      this.failCount = 0;
      this.start();
    }
    /* 「扫描局域网棋社」按钮：清除自动缓存重新广播；手动/链接地址保持优先 */
    async rescan() {
      this.clearTimers();
      if (Platform.serverSource() === 'manual' || Platform.serverSource() === 'query' || !Platform.isNative) {
        this.reconfigure();
        return Platform.getServerConfig();
      }
      if (this.ws) { const old = this.ws; this.ws = null; try { old.close(); } catch (_) {} }
      this.connected = false;
      this.emitStatus('discovering');
      const found = await Platform.autoDiscover(true);
      if (found) { this.connect(); return found; }
      this.emitStatus('unconfigured');
      this.scheduleDiscover();
      return null;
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
      const cfg = Platform.getServerConfig();
      if (cfg) return (cfg.secure ? 'https://' : 'http://') + cfg.host;
      const ip = (this.addresses[0] && this.addresses[0].address) || location.hostname;
      return 'http://' + ip + ':' + this.port;
    }
  }
  global.Net = new NetClient();
})(window);
