/* 平台适配层：存储、联机大厅（内置大厅自动互联 / 电脑棋社 / 手动地址）、原生能力桥接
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

  /* 自动发现的局域网棋社地址（兼容旧电脑棋社，仅内存，不写入手动配置） */
  let autoServer = null;
  let discovering = null;
  let nativeVersion = null;
  let nativeVersionCode = 0;

  /* ── 无电脑联机：每台设备内置大厅 + 自动选举大厅主机 ──
   * APK 打开后原生层就在本机运行一个局域网大厅（TCP WebSocket + UDP 发现），并持续缓存同网段设备。
   * 所有设备按确定性规则选出一台作为「当前大厅主机」：
   *   1) 若局域网里有电脑棋社服务（server/index.js，兼容旧玩法），优先连接它；
   *   2) 否则在包括本机在内的所有设备里，选 deviceId 字典序最小的一台；
   * 其余设备自动连到主机的大厅，所以大家的「在线棋友」列表天然是同一批人，邀请与房间逻辑完全不变。
   */
  let lanInfo = null;
  let lanInfoPromise = null;
  let electedHost = null;
  let candidateKey = '';
  let candidateHits = 0;
  let lobbyPinned = false;

  /* ── HTTP 单播子网扫描兜底 ──
   * 部分路由器会过滤 UDP 广播，电脑防火墙也可能拦掉入站探测包；但只要手动地址能连上，
   * 单播 TCP 就是通的。用本机 lanIp 推导 /24 子网，并发探测各主机 3000 端口的 /health，
   * 识别电脑棋社（app=yunyu-yiqu 且 embedded=false）注入候选参与正常选举。
   * 已知主机只做轻量探活刷新；完整子网扫描按 20s 节流（手动扫描立即触发）。 */
  const HTTP_SCAN_INTERVAL_MS = 20000;
  let httpPeers = new Map();          // 'ip:port' -> { host, port, name, expires }
  let httpScanAt = 0;
  let httpScanPromise = null;

  function subnetHosts(lanIp) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(lanIp || ''));
    if (!m || m[1] === '127' || Number(m[4]) === 0 || Number(m[4]) === 255) return [];
    const base = m[1] + '.' + m[2] + '.' + m[3] + '.';
    const me = base + m[4];
    const hosts = [];
    for (let i = 1; i <= 254; i++) { const h = base + i; if (h !== me) hosts.push(h); }
    return hosts;
  }

  function probeDesktop(ip, timeoutMs) {
    return new Promise(resolve => {
      let done = false;
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      const finish = v => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
      const timer = setTimeout(() => { if (ctl) ctl.abort(); finish(null); }, timeoutMs);
      fetch('http://' + ip + ':3000/health', { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
        .then(r => r.ok ? r.json() : null)
        .then(j => {
          if (j && j.ok && j.app === 'yunyu-yiqu' && !j.embedded) {
            finish({ host: ip, port: Number(j.port) || 3000, name: String(j.name || '') });
          } else finish(null);
        })
        .catch(() => finish(null));
    });
  }

  /* 已知电脑棋社轻量探活：命中刷新 TTL，失联移除（选举自动回落） */
  async function probeKnownHttpPeers() {
    if (!httpPeers.size) return;
    await Promise.all([...httpPeers.entries()].map(async ([k, p]) => {
      const r = await probeDesktop(p.host, 900);
      if (r) p.expires = Date.now() + HTTP_SCAN_INTERVAL_MS * 3;
      else httpPeers.delete(k);
    }));
  }

  async function scanHttpSubnet() {
    const info = await ensureLanInfo();
    const hosts = subnetHosts(info && info.lanIp);
    const found = [];
    for (let i = 0; i < hosts.length; i += 40) {
      const rs = await Promise.all(hosts.slice(i, i + 40).map(h => probeDesktop(h, 400)));
      for (const r of rs) if (r) found.push(r);
      if (found.length) break;   // 通常局域网内至多一台电脑棋社，命中即停
    }
    httpScanAt = Date.now();
    const exp = Date.now() + HTTP_SCAN_INTERVAL_MS * 3;
    for (const r of found) httpPeers.set(r.host + ':' + r.port, Object.assign({ expires: exp }, r));
    return found;
  }

  async function ensureHttpPeers(minGapMs) {
    if (httpPeers.size) { await probeKnownHttpPeers(); return; }
    if (Date.now() - httpScanAt < (minGapMs || HTTP_SCAN_INTERVAL_MS)) return;
    if (httpScanPromise) return httpScanPromise;
    httpScanPromise = scanHttpSubnet().finally(() => { httpScanPromise = null; });
    await httpScanPromise;
  }

  function httpPeerList() {
    const now = Date.now();
    const out = [];
    for (const [k, p] of httpPeers) {
      if (p.expires < now) { httpPeers.delete(k); continue; }
      out.push({ host: p.host, port: p.port, name: p.name, deviceId: '', embedded: false, desktop: true });
    }
    return out;
  }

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
    if (electedHost) return { host: electedHost.host, secure: false };
    if (autoServer) return { host: autoServer.host, secure: autoServer.secure };
    if (!isNative && location.host) return { host: location.host, secure: location.protocol === 'https:' };
    return null;
  }
  function serverSource() {
    if (queryServer()) return 'query';
    if (manualServer()) return 'manual';
    if (electedHost) return 'elected';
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

  /* 当前自动选举出的大厅来源：self（本机就是主机）/ peer（连到附近设备）/ desktop（电脑棋社） */
  function lobbyInfo() {
    if (!electedHost) return null;
    return {
      kind: electedHost.isSelf ? 'self' : (electedHost.desktop ? 'desktop' : 'peer'),
      host: electedHost.host,
      ip: electedHost.ip,
      port: electedHost.port,
      name: electedHost.name || '',
      lanIp: lanInfo ? lanInfo.lanIp : ''
    };
  }

  /* 启动/读取本机内置大厅信息（幂等；失败返回 null，前端退回旧版 UDP 扫描） */
  async function ensureLanInfo() {
    if (!isNative) return null;
    if (lanInfo) return lanInfo;
    if (lanInfoPromise) return lanInfoPromise;
    const np = nativePlugin();
    if (!np || typeof np.startLanServer !== 'function') return null;
    lanInfoPromise = (async () => {
      try {
        const r = await np.startLanServer();
        if (r && Number(r.port) > 0) {
          lanInfo = {
            port: Number(r.port),
            discoveryPort: Number(r.discoveryPort) || 3001,
            deviceId: String(r.deviceId || ''),
            name: String(r.name || ''),
            lanIp: String(r.lanIp || '127.0.0.1')
          };
          return lanInfo;
        }
      } catch (_) {}
      return null;
    })();
    try { return await lanInfoPromise; } finally { lanInfoPromise = null; }
  }

  async function fetchPeers() {
    const np = nativePlugin();
    if (!np || typeof np.getPeers !== 'function') return [];
    try {
      const res = await np.getPeers();
      const arr = (res && res.peers) || [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) { return []; }
  }

  function lobbyKey(h) {
    return h ? (h.host + '|' + (h.deviceId || '') + '|' + (h.desktop ? 'd' : 'e')) : '';
  }

  function buildCandidates(info, peerList) {
    const list = [];
    const seen = new Set();
    const push = c => { if (c && !seen.has(c.host)) { seen.add(c.host); list.push(c); } };
    if (info) {
      push({
        host: '127.0.0.1:' + info.port, ip: '127.0.0.1', port: info.port,
        deviceId: info.deviceId || '', embedded: true, desktop: false, isSelf: true,
        name: info.name || '本机'
      });
    }
    (peerList || []).forEach(p => {
      if (!p || !p.host) return;
      const port = Number(p.port) || 3000;
      if (p.embedded && info && p.deviceId && p.deviceId === info.deviceId) return;   // 自己
      if (p.host === '127.0.0.1' && info && port === info.port) return;              // 自己（回环）
      push({
        host: p.host + ':' + port, ip: p.host, port,
        deviceId: String(p.deviceId || ''), embedded: !!p.embedded,
        desktop: !p.embedded || !p.deviceId, isSelf: false,
        name: p.name || ''
      });
    });
    return list;
  }

  /* 确定性选举：电脑棋社优先；否则 deviceId 字典序最小者（相同再比 host），所有设备算出的结果一致 */
  function chooseLobbyHost(cands) {
    const list = (cands || []).filter(Boolean);
    if (!list.length) return null;
    const byHost = (x, y) => (x.host < y.host ? -1 : (x.host > y.host ? 1 : 0));
    const desktops = list.filter(c => c.desktop);
    if (desktops.length) return desktops.slice().sort(byHost)[0];
    return list.slice().sort((x, y) => {
      if (x.deviceId !== y.deviceId) return x.deviceId < y.deviceId ? -1 : 1;
      if (!!x.embedded !== !!y.embedded) return x.embedded ? -1 : 1;
      return byHost(x, y);
    })[0];
  }

  function setElected(h) { electedHost = h; candidateKey = ''; candidateHits = 0; }
  function resetLobbyHost() { electedHost = null; candidateKey = ''; candidateHits = 0; }
  function setLobbyPinned(v) { lobbyPinned = !!v; }

  /* 选举轮询：返回 { host, key, changed }；主机切换需要连续两次轮询结果一致（防抖），
   * 断开或 force 时立即生效；房间内（pinned 且在线）不迁移主机 */
  async function pollLobby(opts) {
    const info = await ensureLanInfo();
    if (!info) return null;
    /* 已知电脑棋社探活（连着时刷新，失联移除让选举自动回落） */
    await probeKnownHttpPeers();
    let peers = (await fetchPeers()).concat(httpPeerList());
    let desired = chooseLobbyHost(buildCandidates(info, peers));
    const force = !!(opts && opts.force);
    /* UDP 一无所获（选到本机）且不在房间时：HTTP 单播扫描兜底找电脑棋社。
     * 手动「扫描附近棋友」立即触发；平时每 20s 静默扫一次，扫到后自动把大厅迁到电脑棋社。 */
    if (desired && desired.isSelf && !lobbyPinned) {
      const cooldown = opts && opts.connected === false ? 8000   // 未连上任何大厅：较快重扫以恢复连接
        : (force ? 3000 : HTTP_SCAN_INTERVAL_MS);                // 已在线：20s 静默扫描一次
      if (Date.now() - httpScanAt >= cooldown) {
        await ensureHttpPeers(cooldown);
        peers = (await fetchPeers()).concat(httpPeerList());
        desired = chooseLobbyHost(buildCandidates(info, peers));
      }
    }
    if (!desired) return null;
    if (!electedHost) {
      setElected(desired);
      return { host: electedHost, key: lobbyKey(electedHost), changed: true, first: true };
    }
    if (lobbyKey(electedHost) === lobbyKey(desired)) {
      candidateKey = ''; candidateHits = 0;
      return { host: electedHost, key: lobbyKey(electedHost), changed: false };
    }
    const k = lobbyKey(desired);
    if (k === candidateKey) candidateHits++; else { candidateKey = k; candidateHits = 1; }
    const need = force ? 1 : 2;
    if (candidateHits >= need && (!lobbyPinned || force)) {
      setElected(desired);
      return { host: electedHost, key: lobbyKey(electedHost), changed: true };
    }
    return { host: electedHost, key: lobbyKey(electedHost), changed: false, pending: true };
  }

  /* 旧版兼容：APK 原生端向 UDP 3001 广播探测，等电脑棋社服务应答（内置大厅失败时兜底） */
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
        /* 只把电脑棋社服务当旧版自动发现目标（手机内置大厅由选举逻辑处理，避免连到随机一台） */
        const desk = servers.find(s => s.desktop || !s.embedded) || null;
        if (desk) {
          autoServer = {
            host: desk.host + ':' + (Number(desk.port) || 3000),
            secure: false,
            name: desk.name || ''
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
    ensureLanInfo,
    pollLobby,
    setLobbyPinned,
    resetLobbyHost,
    lobbyInfo,
    lobbyKey,
    buildCandidates,
    chooseLobbyHost,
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
      startLanServer: () => np.startLanServer(),
      getPeers: () => np.getPeers(),
      downloadAndInstall: opts => np.downloadAndInstall(opts),
      installCached: () => np.installCached(),
      keepAwake: () => np.keepAwake(),
      allowSleep: () => np.allowSleep(),
      openUnknownSources: () => np.openUnknownSources()
    };
    /* v1.0.3 起手机之间可自动互联，旧版为连电脑棋社而手填的地址会覆盖自动发现，首次升级时清理一次 */
    if (store.get('yiqi_lan_auto', '') !== '1') {
      store.remove('yiqi_server');
      store.set('yiqi_lan_auto', '1');
    }
  }
  global.Platform = Platform;
})(window);
