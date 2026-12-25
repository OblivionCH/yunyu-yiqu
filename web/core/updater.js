/* 升级与多镜像自动切换
 * - 版本清单由 GitHub 维护（releases/latest/download/version.json），优先通过镜像读取，raw 兜底
 * - APK 下载只走镜像站，不走 GitHub 直链
 * - 支持内置 / 用户自定义镜像、健康检查、失败自动切换、SHA-256 校验、原生安装
 */
(function (global) {
  const CFG = global.UPDATER_CONFIG || { githubRepo: '', manifestUrl: '', mirrors: [], checkOnStart: false };
  const PKG = CFG.mchubPkg || 'club.yunyu.yiqu';
  const LS_MIRRORS = 'yiqi_mirrors';
  const LS_REPO = 'yiqi_github_repo';
  const LS_MANIFEST = 'yiqi_manifest_url';
  const LS_AUTO = 'yiqi_auto_update';
  const LS_MCHUB_CUSTOM = 'yiqi_mchub_base';
  const LS_MCHUB_LAST = 'yiqi_mchub_last';
  const TIMEOUT = 8000;
  const MANIFEST_TIMEOUT = 4500;
  const MCHUB_TIMEOUT = 2500;
  const COOLDOWN = 10 * 60 * 1000;

  let current = null;          // 最新可用的版本清单
  let status = { state: 'idle', mirror: '', percent: 0, message: '' };
  let lanBase = '';            // 由联机层自动学习到的软件中心地址（同一台电脑）
  const failures = new Map();  // mirrorKey -> { count, until }

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const repo = () => Platform.store.get(LS_REPO, CFG.githubRepo || '');
  const manifestUrl = () => Platform.store.get(LS_MANIFEST, CFG.manifestUrl || '');
  const rawManifest = () => `https://raw.githubusercontent.com/${repo()}/main/releases/version.json`;
  const configured = () => repo() && !['yiqi-club/yiqi-chess', 'yiqi-club/yiqi-chess'].includes(repo());
  const autoEnabled = () => Platform.store.get(LS_AUTO, '1') !== '0';
  const notify = () => { if (global.onUpdateStatus) global.onUpdateStatus(status, current); };

  function getMirrors() {
    const custom = Platform.store.getJSON(LS_MIRRORS, null);
    if (Array.isArray(custom)) return custom;
    return (CFG.mirrors || []).map(m => ({ name: m.name, url: m.url }));
  }
  function saveMirrors(list) { Platform.store.setJSON(LS_MIRRORS, list); }

  function expand(template, manifest) {
    let t = String(template || '').trim();
    if (!t) return '';
    if (t.endsWith('/')) t += '{file}';
    const v = manifest && manifest.version ? manifest.version : '';
    const file = (manifest && manifest.apk && manifest.apk.name) || 'app.apk';
    return t.replace(/\{repo\}/g, repo())
      .replace(/\{version\}/g, v)
      .replace(/\{tag\}/g, 'v' + v)
      .replace(/\{file\}/g, file);
  }

  /* 版本清单候选地址：自定义清单 > 各镜像的 releases/latest/download/version.json > raw 兜底 */
  function manifestSources() {
    const out = [];
    const explicit = Platform.store.get(LS_MANIFEST, '');
    if (explicit && explicit !== rawManifest()) out.push(explicit);
    const patterns = [...(CFG.mirrors || []), ...getMirrors()];
    const repoPath = `https://github.com/${repo()}/releases/latest/download/version.json`;
    for (const m of patterns) {
      const tpl = String((m && m.url) || '');
      const idx = tpl.indexOf('https://github.com');
      if (idx > 0) {
        const u = tpl.slice(0, idx) + repoPath;
        if (!out.includes(u)) out.push(u);
      }
    }
    const raw = rawManifest();
    if (!out.includes(raw)) out.push(raw);
    return out;
  }

  function isMirrorAvailable(m) {
    const f = failures.get(m.url);
    return !f || !f.until || f.until < Date.now();
  }
  function markFailure(url) {
    const f = failures.get(url) || { count: 0, until: 0 };
    f.count++;
    if (f.count >= 2) f.until = Date.now() + COOLDOWN;
    failures.set(url, f);
  }
  function markSuccess(url) { failures.delete(url); }

  function cmpVersion(a, b) {
    const pa = String(a || '0').replace(/^v/, '').split(/[.-]/).map(x => parseInt(x, 10) || 0);
    const pb = String(b || '0').replace(/^v/, '').split(/[.-]/).map(x => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }
  /* 有新版本？原生端优先用 versionCode 判断，Web 端按版本号逐段比较 */
  function isNewer(manifest) {
    if (!manifest) return false;
    const localCode = Platform.appVersionCode ? Platform.appVersionCode() : 0;
    if (manifest.code && localCode > 0) return Number(manifest.code) > localCode;
    return cmpVersion(manifest.version, Platform.appVersion()) > 0;
  }

  async function fetchText(url, timeout) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout || TIMEOUT);
    try {
      const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.text();
    } finally { clearTimeout(timer); }
  }
  async function head(url, timeout) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout || TIMEOUT);
    try {
      const res = await fetch(url, { method: 'HEAD', signal: ctrl.signal, cache: 'no-store' });
      return res.ok;
    } catch (_) { return false; }
    finally { clearTimeout(timer); }
  }

  /* 云屿软件中心（局域网）源：优先、快速、不依赖公网。
   * 候选：联机层自动学习 > 用户自定义 > 上次成功记录 */
  function mchubBases() {
    const out = [];
    for (const b of [lanBase, Platform.store.get(LS_MCHUB_CUSTOM, ''), Platform.store.get(LS_MCHUB_LAST, '')]) {
      const u = String(b || '').trim().replace(/\/+$/, '');
      if (/^https?:\/\//i.test(u) && !u.includes('github.com') && !out.includes(u)) out.push(u);
    }
    return out;
  }
  async function checkMchub() {
    for (const base of mchubBases()) {
      try {
        const data = JSON.parse(await fetchText(base + '/api/apps/' + encodeURIComponent(PKG) + '/latest', MCHUB_TIMEOUT));
        const d = (data && data.data) || data;
        if (d && d.versionName && d.sha256) {
          Platform.store.set(LS_MCHUB_LAST, base);
          return {
            version: d.versionName,
            code: Number(d.versionCode) || 0,
            notes: d.changelog || '',
            apk: { name: d.fileName || ('yunyu-yiqu-' + d.versionName + '.apk'), size: Number(d.size) || 0, sha256: d.sha256 },
            _mchubUrl: base + (d.url || ('/api/apps/' + encodeURIComponent(PKG) + '/download/' + d.id)),
            _source: base + ' · 云屿软件中心'
          };
        }
      } catch (_) { /* 该地址没有软件中心或不可达，尝试下一个来源 */ }
    }
    return null;
  }

  async function check(silent) {
    if (silent && (status.state === 'downloading' || status.state === 'done')) return current;
    if (!configured()) {
      status = { state: 'idle', mirror: '', percent: 0, message: '请先在下方填写 GitHub 仓库（owner/repo）以启用版本检查' };
      render();
      return null;
    }
    status = { state: 'checking', mirror: '', percent: 0, message: '正在读取版本清单…' };
    render();
    let manifest = null, used = '';
    /* 0) 显式自定义清单（高级用户/测试） */
    const explicit = Platform.store.get(LS_MANIFEST, '');
    if (explicit && explicit !== rawManifest()) {
      try {
        const data = JSON.parse(await fetchText(explicit, MANIFEST_TIMEOUT));
        if (data && data.version && data.apk && data.apk.name && data.apk.sha256) { manifest = data; used = explicit; }
      } catch (_) {}
    }
    /* 1) 局域网云屿软件中心；2) GitHub 镜像清单；3) raw 兜底 */
    if (!manifest) manifest = await checkMchub();
    if (manifest) used = manifest._source || used;
    if (!manifest) {
      for (const src of manifestSources()) {
        try {
          const data = JSON.parse(await fetchText(src, MANIFEST_TIMEOUT));
          if (data && data.version && data.apk && data.apk.name && data.apk.sha256) {
            manifest = data; used = src; break;
          }
        } catch (_) {}
      }
    }
    if (!manifest) {
      status = { state: 'error', mirror: '', percent: 0, message: '暂时无法获取版本清单（离线或镜像不可用）' };
      render();
      if (!silent) global.Toast && global.Toast('无法获取版本清单');
      return null;
    }
    manifest._source = used;
    current = manifest;
    const local = Platform.appVersion().replace(/^v/, '');
    const newer = isNewer(manifest);
    status = {
      state: newer ? 'available' : 'latest', mirror: '', percent: 0,
      message: newer ? `发现新版本 v${manifest.version}` : `当前已是最新版本 v${local}`
    };
    render();
    /* 自动下载：静默检查遵循「自动更新」开关；手动点击检查更新则直接开始走镜像下载 */
    if (newer && (silent ? autoEnabled() : true)) {
      setTimeout(() => { if (status.state === 'available') download(silent); }, 400);
    }
    if (!silent && global.Toast) global.Toast(status.message);
    return manifest;
  }

  async function orderedMirrors() {
    const list = getMirrors().filter(m => m.url && isMirrorAvailable(m));
    const checks = await Promise.all(list.map(async m => {
      const url = expand(m.url, current);
      const ok = await head(url, 4500);
      if (!ok) markFailure(m.url);
      return { name: m.name, url, ok };
    }));
    /* 若所有 HEAD 检查都失败（部分镜像不支持 HEAD），仍按原顺序尝试 GET */
    const okList = checks.filter(x => x.ok);
    return (okList.length ? okList : checks).map(x => ({ name: x.name, url: x.url }));
  }

  async function sha256(buffer) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function download(auto) {
    if (status.state === 'downloading') return;
    if (!current) return global.Toast && global.Toast('请先检查更新');
    const mirrors = await orderedMirrors();
    /* 软件中心直链最可靠（同一局域网内），排在所有镜像之前 */
    const mchubMirror = current._mchubUrl ? [{ name: '云屿软件中心', url: current._mchubUrl }] : [];
    const allMirrors = [...mchubMirror, ...mirrors];
    if (!allMirrors.length) {
      status = { state: 'error', mirror: '', percent: 0, message: '没有可用的下载镜像，请检查或添加镜像地址' };
      render(); return;
    }
    /* APK 原生端：把镜像列表交给原生插件执行多镜像下载、校验与安装 */
    if (Platform.isNative && global.YiqiNative && typeof global.YiqiNative.downloadAndInstall === 'function') {
      try {
        status = { state: 'downloading', mirror: allMirrors[0].name, percent: 0,
          message: auto ? '发现新版本，正在自动通过镜像下载…' : '正在通过镜像下载…' };
        render();
        await global.YiqiNative.downloadAndInstall({
          urls: allMirrors.map(m => m.url), sha256: current.apk.sha256, size: current.apk.size || 0,
          fileName: current.apk.name, version: current.version
        });
        status = { state: 'done', mirror: '', percent: 100, message: '下载校验通过，已调起系统安装' };
        render();
      } catch (e) {
        status = { state: 'error', mirror: '', percent: 0, message: '升级失败：' + (e.message || e) };
        render();
      }
      return;
    }
    /* Web 端：逐个镜像尝试，流式下载 + SHA-256 校验 */
    let lastErr = '';
    for (const m of allMirrors) {
      status = { state: 'downloading', mirror: m.name, percent: 0, message: '正在从 ' + m.name + ' 下载…' };
      render();
      try {
        const res = await fetch(m.url, { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const total = Number(res.headers.get('content-length')) || current.apk.size || 0;
        const reader = res.body.getReader();
        const chunks = []; let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value); received += value.length;
          if (total) {
            status.percent = Math.min(99, Math.round(received / total * 100));
            render();
          }
        }
        const buf = new Uint8Array(received);
        let off = 0;
        for (const c of chunks) { buf.set(c, off); off += c.length; }
        const hash = await sha256(buf.buffer);
        if (hash.toLowerCase() !== String(current.apk.sha256).toLowerCase()) {
          throw new Error('校验失败（SHA-256 不匹配）');
        }
        if (current.apk.size && received !== current.apk.size) {
          throw new Error('文件大小不符');
        }
        markSuccess(m.url);
        saveBlob(new Blob([buf], { type: 'application/vnd.android.package-archive' }), current.apk.name);
        status = { state: 'done', mirror: m.name, percent: 100, message: `下载校验通过（${m.name}），已保存 ${current.apk.name}` };
        render();
        if (global.Toast) global.Toast('下载完成：' + current.apk.name);
        return;
      } catch (e) {
        lastErr = e.message || String(e);
        markFailure(m.url);
      }
    }
    status = { state: 'error', mirror: '', percent: 0, message: '所有镜像均失败：' + lastErr };
    render();
  }
  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function render() {
    notify();
    const body = document.getElementById('updater-body');
    if (!body) return;
    const mirrors = getMirrors();
    const local = Platform.appVersion().replace(/^v/, '');
    let html = `<div class="upd-row"><span>当前版本</span><b>v${esc(local)}</b></div>`;
    const mchubBase = lanBase || Platform.store.get(LS_MCHUB_CUSTOM, '') || Platform.store.get(LS_MCHUB_LAST, '');
    if (mchubBase) html += `<div class="upd-row"><span>云屿软件中心（局域网）</span><b style="word-break:break-all;text-align:right">${esc(mchubBase.replace(/^https?:\/\//, ''))}</b></div>`;
    if (!configured()) html += `<p class="size-tip">升级清单由 GitHub 维护，下载走下方镜像站。填写你的 GitHub 仓库后即可检查更新。</p>`;
    if (current) {
      html += `<div class="upd-row"><span>最新版本</span><b>v${esc(current.version)}</b></div>`;
      if (current.notes) html += `<p class="size-tip">${esc(current.notes).replace(/\n/g, '<br>')}</p>`;
    }
    if (status.state === 'downloading') {
      html += `<div class="upd-row"><span>${esc(status.message)}</span><b>${status.percent}%</b></div>
        <div style="height:6px;border-radius:4px;background:var(--line);overflow:hidden;margin-top:6px">
          <div style="height:100%;width:${status.percent}%;background:var(--green)"></div></div>`;
    } else if (status.message) {
      html += `<p class="size-tip">${esc(status.message)}</p>`;
    }
    html += `<div class="upd-actions">
      <button class="btn" id="btn-upd-check">检查更新</button>
      ${isNewer(current) ? '<button class="btn primary" id="btn-upd-download">下载并安装</button>' : ''}
    </div>
    <label class="field-label" style="margin-top:10px;display:flex;align-items:center;gap:8px;cursor:pointer">
      <input type="checkbox" id="chk-auto-update" ${autoEnabled() ? 'checked' : ''}>
      发现新版本时自动走镜像下载安装包
    </label>`;
    html += `<label class="field-label" style="margin-top:12px">下载镜像（可配置多个，自动测速与切换）</label><div class="mirror-list">`;
    html += mirrors.map((m, i) => {
      const cls = !isMirrorAvailable(m) ? 'bad' : '';
      return `<div class="mirror-item"><i class="${cls}"></i><span title="${esc(m.url)}">${esc(m.name || m.url)} · ${esc(m.url)}</span><button data-del="${i}" title="移除">✕</button></div>`;
    }).join('');
    html += `</div>
      <div class="join-row" style="margin-top:8px">
        <input id="input-mirror" class="text-input" placeholder="镜像模板，如 https://m.example.com/yiqi/{file}">
        <button class="btn" id="btn-mirror-add">添加</button>
      </div>
      <p class="size-tip">占位符：{file} {version} {tag} {repo}。版本清单与安装包均优先走镜像，GitHub 直链仅作兜底。</p>
      <div class="join-row" style="margin-top:8px">
        <input id="input-repo" class="text-input" value="${esc(repo())}" placeholder="GitHub 仓库 owner/repo">
        <button class="btn" id="btn-repo-save">保存</button>
      </div>`;
    body.innerHTML = html;

    const chk = document.getElementById('btn-upd-check');
    if (chk) chk.onclick = () => check(false);
    const dl = document.getElementById('btn-upd-download');
    if (dl) dl.onclick = () => download();
    const auto = document.getElementById('chk-auto-update');
    if (auto) auto.onchange = () => { Platform.store.set(LS_AUTO, auto.checked ? '1' : '0'); };
    const add = document.getElementById('btn-mirror-add');
    if (add) add.onclick = () => {
      const inp = document.getElementById('input-mirror');
      const url = inp.value.trim();
      if (!/^https?:\/\//i.test(url) || url.includes('github.com/')) {
        return global.Toast && global.Toast('请输入镜像地址（不支持 GitHub 直链）');
      }
      const list = getMirrors();
      list.push({ name: '自定义镜像 ' + (list.length + 1), url });
      saveMirrors(list); render();
      global.Toast && global.Toast('已添加镜像，将参与自动切换');
    };
    body.querySelectorAll('button[data-del]').forEach(b => {
      b.onclick = () => { const list = getMirrors(); list.splice(Number(b.dataset.del), 1); saveMirrors(list); render(); };
    });
    const repoSave = document.getElementById('btn-repo-save');
    if (repoSave) repoSave.onclick = () => {
      const r = document.getElementById('input-repo').value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '');
      if (!/^[^/]+\/[^/]+$/.test(r)) return global.Toast && global.Toast('格式：owner/repo');
      Platform.store.set(LS_REPO, r);
      Platform.store.set(LS_MANIFEST, `https://raw.githubusercontent.com/${r}/main/releases/version.json`);
      render(); check(true);
      global.Toast && global.Toast('已更新 GitHub 仓库：' + r);
    };
  }

  global.Updater = {
    init() {
      render();
      if (CFG.checkOnStart && configured()) setTimeout(() => check(true), 1500);
    },
    refresh() { render(); },
    check, download, getMirrors,
    latestVersion() { return current && current.version ? current.version : ''; },
    /* 联机层发现棋社后，把同一台电脑上的软件中心地址告诉升级模块；
     * 若此前检查失败，立即静默重试一次（公网不可达时软件中心往往可达） */
    setLanBase(url) {
      const u = String(url || '').trim().replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(u) || u.includes('github.com') || u === lanBase) return;
      lanBase = u;
      if (status.state === 'error' || status.state === 'idle') setTimeout(() => check(true), 300);
    },
    addMirror(url) {
      const list = getMirrors(); list.push({ name: '自定义镜像', url }); saveMirrors(list); render();
    }
  };
})(window);
