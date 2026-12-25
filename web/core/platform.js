/* 平台适配层：存储、服务器地址、原生能力桥接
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

  function getServerConfig() {
    const fromQuery = QUERY.get('server');
    if (fromQuery) {
      const p = parseServer(fromQuery);
      if (p) return p;
    }
    const saved = parseServer(store.get('yiqi_server', ''));
    if (saved) return saved;
    if (!isNative && location.host) return { host: location.host, secure: location.protocol === 'https:' };
    return null;
  }
  function setServer(raw) {
    const p = parseServer(raw);
    if (!p) { store.remove('yiqi_server'); return null; }
    store.set('yiqi_server', (p.secure ? 'https://' : 'http://') + p.host);
    return p;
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
    setServer,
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
      return (global.YiqiNative && global.YiqiNative.getVersion) ? global.YiqiNative.getVersion() : '1.0.0-web';
    }
  };
  if (global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.YiqiNative) {
    const np = global.Capacitor.Plugins.YiqiNative;
    global.YiqiNative = {
      getVersion: () => np.getVersion().then(r => r.version).catch(() => '1.0.0'),
      downloadAndInstall: opts => np.downloadAndInstall(opts),
      keepAwake: () => np.keepAwake(),
      allowSleep: () => np.allowSleep(),
      openUnknownSources: () => np.openUnknownSources()
    };
  }
  global.Platform = Platform;
})(window);
