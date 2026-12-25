/* WebSocket 客户端：可配置服务器地址（局域网 / 公网）、心跳、自动重连、消息分发 */
(function (global) {
  class NetClient {
    constructor() {
      this.ws = null;
      this.handlers = new Set();
      this.statusHandlers = new Set();
      this.retry = null;
      this.hb = null;
      this.connected = false;
      this.clientId = null;
      this.lastPresence = null;
      this.addresses = [];
      this.port = location.port || '3000';
      this.connect();
    }
    connect() {
      const url = Platform.wsUrl('/ws');
      if (!url) { this.connected = false; this.emitStatus('unconfigured'); return; }
      try { this.ws = new WebSocket(url); }
      catch (_) { this.scheduleReconnect(); return; }
      this.ws.onopen = () => {
        this.connected = true;
        if (this.retry) { clearTimeout(this.retry); this.retry = null; }
        this.emitStatus('online');
        this.hb = setInterval(() => this.send({ type: 'ping', t: Date.now() }), 25000);
      };
      this.ws.onmessage = ev => {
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
      this.ws.onclose = () => {
        this.connected = false;
        if (this.hb) { clearInterval(this.hb); this.hb = null; }
        this.emitStatus('offline');
        this.scheduleReconnect();
      };
      this.ws.onerror = () => { try { this.ws.close(); } catch (_) {} };
    }
    reconfigure() {
      if (this.retry) { clearTimeout(this.retry); this.retry = null; }
      if (this.hb) { clearInterval(this.hb); this.hb = null; }
      try { if (this.ws) this.ws.close(); } catch (_) {}
      this.ws = null;
      this.connect();
    }
    scheduleReconnect() {
      if (this.retry) return;
      this.retry = setTimeout(() => { this.retry = null; this.connect(); }, 2500);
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
    emitStatus(s) { this.statusHandlers.forEach(fn => fn(s)); }
    lanUrl() {
      const cfg = Platform.getServerConfig();
      if (cfg) return (cfg.secure ? 'https://' : 'http://') + cfg.host;
      const ip = (this.addresses[0] && this.addresses[0].address) || location.hostname;
      return 'http://' + ip + ':' + this.port;
    }
  }
  global.Net = new NetClient();
})(window);
