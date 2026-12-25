/* 平台适配层：存储、服务器地址（手动 / 局域网自动发现）、原生能力桥接
 * Web 与 APK 共用同一份业务代码；后续小程序可替换本文件实现
 */
(function (global) {
  const QUERY = new URLSearchParams(location.search);
  const isNative = !!(global.Capacitor && global.Capacitor.isNativePlatform);

  const store = {
    get(key, def) {
      try { const v = localStorage.getItem(key); return v === null ? def : v; }
      catch (_) { return def; }
    },
    set(key, val) {
      try { localStorage.setItem(key, String(val)); return true; }
      catch (_) { return false; }
    },
    getJSON(key, def) {
      try { return JSON.parse(localStorage.getItem(key)) ?? def; }
      catch (_) { return def; }
    },
    setJSON(key, val) { return store.set(key, JSON.stringify(val)); },
    remove(key) { try { localStorage.removeItem(key); } catch (_) {} }
  };

  function parseServer(raw) {
    let s = String(raw || '').trim();
    if (!s) return null;
    const secure = /^(https|wss):\/\//i.test(s);
    s = s.replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
    if (!s || /[\s"'<>]/.test(s)) return null;
    return { host: s, secure };
  }

  /* 自动发现的局域网棋社地址（仅内存，不写入手动配置） */
  let autoServer = null;
  let discovering = null;
  let nativeVersion = null;
  let nativeVersionCode = 0;

  function nativePlugin() {
    return global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.YiqiNative;
  }

  function queryServer() {
    const raw = QUERY.get('server');
    return raw ? parseServer(raw) : null;
  }
  function manualServer() { return parseServer(store.get('yiqi_server', '')); }
  function getServerConfig() {
    const q = queryServer();
    if (q) return q;
    const saved = manualServer();
    if (saved) return saved;
    if (autoServer) return { host: autoServer.host, secure: autoServer.secure };
    if (!isNative && location.host) return { host: location.host, secure: location.protocol === 'https:' };
    return null;
  }
  function serverSource() {
    if (queryServer()) return 'query';
    if (manualServer()) return 'manual';
    if (autoServer) return 'auto';
    if (!isNative && location.host) return 'page';
    return '';
  }
  function setServer(raw) {
    const p = parseServer(raw);
    if (!p) { store.remove('yiqi_server'); return null; }
    store.set('yiqi_server', (p.secure ? 'https://' : 'http://') + p.host);
    autoServer = null;
    return p;
  }
  function clearServer() {
    store.remove('yiqi_server');
    autoServer = null;
  }

  /* 局域网自动发现：APK 原生端向 UDP 3001 广播，中继服务应答自己的端口
   * 同一 Wi-Fi 下无需手动填写服务器地址 */
  async function autoDiscover(force) {
    if (force) autoServer = null;
    if (!isNative) return null;
    if (autoServer && !force) return autoServer;
    if (discovering) return discovering;
    const np = nativePlugin();
    if (!np || typeof np.discoverServer !== 'function') return null;
    discovering = (async () => {
      try {
        const res = await np.discoverServer({ timeoutMs: 2200, port: 3001 });
        const servers = (res && res.servers) || [];
        if (servers.length) {
          const s = servers[0];
          autoServer = {
            host: s.host + ':' + (Number(s.port) || 3000),
            secure: false,
            name: s.name || ''
          };
          return autoServer;
        }
      } catch (_) {}
      return null;
    })();
    try { return await discovering; } finally { discovering = null; }
  }

  /* 读取真实原生版本号（APK 升级后 versionName/versionCode 随之变化） */
  async function refreshVersion() {
    const np = nativePlugin();
    if (!isNative || !np || typeof np.getVersion !== 'function') return false;
    try {
      const res = await np.getVersion();
      if (res && res.version) {
        const changed = String(res.version) !== String(nativeVersion || '');
        nativeVersion = String(res.version);
        nativeVersionCode = Number(res.code) || 0;
        return changed;
      }
    } catch (_) {}
    return false;
  }

  function wsUrl(path) {
    const cfg = getServerConfig();
    if (!cfg) return '';
    return (cfg.secure ? 'wss://' : 'ws://') + cfg.host + (path || '/ws');
  }
  function httpUrl(path) {
    const cfg = getServerConfig();
    if (!cfg) return '';
    return (cfg.secure ? 'https://' : 'http://') + cfg.host + (path || '');
  }
  function inviteUrl(room) {
    const cfg = getServerConfig();
    if (!cfg) return '';
    const base = (cfg.secure ? 'https://' : 'http://') + cfg.host + location.pathname;
    return base + '?room=' + encodeURIComponent(room) + '&server=' + encodeURIComponent((cfg.secure ? 'https://' : 'http://') + cfg.host);
  }

  const Platform = {
    isNative,
    store,
    query: QUERY,
    getServerConfig,
    serverSource,
    setServer,
    clearServer,
    autoDiscover,
    wsUrl,
    httpUrl,
    inviteUrl,
    vibrate(ms) {
      try { if (navigator.vibrate) navigator.vibrate(ms || 12); } catch (_) {}
      try { if (global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.Haptics) global.Capacitor.Plugins.Haptics.impact({ style: 'light' }); } catch (_) {}
    },
    keepScreenOn(on) {
      try {
        const p = global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.KeepAwake;
        if (p) on ? p.keepAwake() : p.allowSleep();
      } catch (_) {}
    },
    /* 由 APK 原生安装插件注入；Web 端仅提示 */
    installApk(url) {
      if (global.YiqiNative && typeof global.YiqiNative.installApk === 'function') {
        return Promise.resolve(global.YiqiNative.installApk(url));
      }
      return Promise.reject(new Error('当前环境不支持直接安装 APK'));
    },
    appVersion() {
      return nativeVersion || (global.UPDATER_CONFIG && global.UPDATER_CONFIG.appVersion) || '1.0.0';
    },
    appVersionCode() { return nativeVersionCode; },
    refreshVersion
  };

  if (nativePlugin()) {
    const np = nativePlugin();
    global.YiqiNative = {
      getVersion: () => np.getVersion().then(r => r.version).catch(() => '1.0.0'),
      discoverServer: opts => np.discoverServer(opts),
      downloadAndInstall: opts => np.downloadAndInstall(opts),
      keepAwake: () => np.keepAwake(),
      allowSleep: () => np.allowSleep(),
      openUnknownSources: () => np.openUnknownSources()
    };
  }
  global.Platform = Platform;
})(window);
