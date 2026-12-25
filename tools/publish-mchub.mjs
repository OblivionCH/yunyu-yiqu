#!/usr/bin/env node
/* 把云屿弈趣 APK 同步上架到本机「云屿」软件中心（apps 模块，包名 club.yunyu.yiqu）。
 *
 * 用法：
 *   npm run publish:mchub                       # 默认发布 dist/yunyu-yiqu-<版本>.apk（不存在时用 dist/yunyu-yiqu.apk）
 *   npm run publish:mchub -- --apk dist/yunyu-yiqu-1.0.3.apk
 *   npm run publish:mchub -- --dry-run          # 只打印计划，不上传
 *   npm run publish:mchub -- --force            # 即使站点已是最新也重新上传（需更高 versionCode 才会成功）
 *
 * 凭据（均可选，默认读 ~/.mchub-android/sync.env，其次进程环境变量）：
 *   MCHUB_API_URL          站点地址，默认 http://127.0.0.1:8787
 *   MCHUB_ADMIN_USER / MCHUB_ADMIN_PASS   云屿 owner/admin 账号（如 apk-sync）
 *
 * 幂等：软件中心该应用已上架 versionCode >= 本次版本时直接跳过（退出码 0）。
 * 版本号来源：android/app/build.gradle（versionCode/versionName），更新说明来自 releases/version.json。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, def = '') {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return def;
}
const has = (name) => process.argv.includes(`--${name}`);
const asJson = has('json');
const dryRun = has('dry-run');
const force = has('force');

const pkg = arg('package', 'club.yunyu.yiqu');
const iconOnly = has('icon-only');
const appName = arg('name', '云屿弈趣');
const channel = arg('channel', 'stable');
const defaultDesc = '云屿弈趣 · 五子棋、中国象棋、围棋、数独、跳棋五款棋牌小游戏；单机离线可玩，同一 Wi-Fi / 热点下多台设备自动发现并邀请对弈，无需电脑。支持多镜像自动升级。';
const description = arg('description', defaultDesc);
const iconPath = arg('icon', path.join(root, 'android', 'app', 'src', 'main', 'res', 'mipmap-xxxhdpi', 'ic_launcher.png'));

function fail(msg, code = 1) {
  if (asJson) console.log(JSON.stringify({ ok: false, error: msg }));
  else console.error(`错误：${msg}`);
  process.exit(code);
}
function log(msg) {
  if (!asJson) console.log(msg);
}

function loadEnvFile(p) {
  if (!p || !fs.existsSync(p)) return;
  for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined || process.env[m[1]] === '') process.env[m[1]] = v;
  }
}

function sha256File(p) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(p, 'r');
  const buf = Buffer.alloc(1 << 20);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

function readVersion() {
  const gradle = fs.readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8');
  const code = Number((gradle.match(/versionCode\s+(\d+)/) || [])[1] || 0);
  const name = (gradle.match(/versionName\s+"([^"]+)"/) || [])[1] || '';
  let notes = '';
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'releases', 'version.json'), 'utf8'));
    if (manifest.version === name && manifest.code === code) notes = String(manifest.notes || '').trim();
  } catch { /* 首次发布或清单未更新时忽略 */ }
  if (!notes) {
    const noteFile = path.join(root, 'releases', 'notes', `${name}.md`);
    if (fs.existsSync(noteFile)) notes = fs.readFileSync(noteFile, 'utf8').trim();
  }
  return { versionName: arg('version-name', name), versionCode: Number(arg('version-code', String(code))), notes };
}

loadEnvFile(has('no-env-file') ? '' : arg('env-file', path.join(os.homedir(), '.mchub-android', 'sync.env')));
const api = (arg('api', '') || process.env.MCHUB_API_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const username = arg('username', process.env.MCHUB_ADMIN_USER || '');
const password = arg('password', process.env.MCHUB_ADMIN_PASS || '');

const { versionName, versionCode, notes } = readVersion();
if (!versionName || !Number.isFinite(versionCode) || versionCode <= 0) fail('无法从 android/app/build.gradle 读取 versionCode / versionName');
let apkPath = arg('apk', '');
if (!apkPath) {
  const candidate = path.join(root, 'dist', `yunyu-yiqu-${versionName}.apk`);
  apkPath = fs.existsSync(candidate) ? candidate : path.join(root, 'dist', 'yunyu-yiqu.apk');
}
if (!fs.existsSync(apkPath)) fail(`找不到 APK：${apkPath}`);
const apkBuf = fs.readFileSync(apkPath);
const apkSha = sha256File(apkPath);
let changelog = arg('changelog', '');
if (has('changelog-file')) changelog = fs.readFileSync(arg('changelog-file'), 'utf8');
if (!changelog) changelog = notes || `云屿弈趣 ${versionName}`;

let cookie = '';
async function call(method, urlPath, { json, body, allow404 } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  let payload = body;
  if (json !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(json);
  }
  const res = await fetch(api + urlPath, { method, headers, body: payload, redirect: 'manual' });
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const c of setCookies) {
    const m = /^(fs_sid=[^;]+)/.exec(c);
    if (m) cookie = m[1];
  }
  if (!cookie && res.headers.get('set-cookie')) {
    const m = /fs_sid=[^;]+/.exec(res.headers.get('set-cookie'));
    if (m) cookie = m[0];
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (res.status === 404 && allow404) return null;
  if (!res.ok || (data && data.ok === false)) {
    const code = data?.error?.code || `HTTP_${res.status}`;
    const message = data?.error?.message || text.slice(0, 300) || res.statusText;
    throw new Error(`${method} ${urlPath} 失败（${res.status} ${code}）：${message}`);
  }
  return data && typeof data === 'object' && 'data' in data ? data.data : data;
}

async function main() {
  log(`目标：${api} · 应用 ${appName}（${pkg}）· 版本 v${versionName}（${versionCode}）`);
  log(`APK：${apkPath}（${(apkBuf.length / 1048576).toFixed(2)} MB，sha256 ${apkSha.slice(0, 16)}…）`);

  /* 1) 先看站点公开状态，已是最新就直接跳过，避免无谓登录/上传 */
  const latest = await call('GET', `/api/apps/${encodeURIComponent(pkg)}/latest?channel=${encodeURIComponent(channel)}`, { allow404: true });
  if (latest && Number(latest.versionCode) >= versionCode && !force && !iconOnly && !has('update-info')) {
    log(`站点已是最新（当前 v${latest.versionName} / ${latest.versionCode}），无需同步。`);
    if (asJson) console.log(JSON.stringify({ ok: true, skipped: true, reason: 'up-to-date', versionName: latest.versionName, versionCode: latest.versionCode }));
    return;
  }

  if (!username || !password) fail('缺少发布账号：请设置 MCHUB_ADMIN_USER / MCHUB_ADMIN_PASS，或写入 ~/.mchub-android/sync.env');

  const login = await call('POST', '/api/auth/login', { json: { username, password } });
  const me = login?.user || login;
  if (me?.mustChangePassword) throw new Error('该账号需要先修改密码后才能继续');
  if (!['owner', 'admin'].includes(me?.role || '')) throw new Error(`需要 owner/admin 角色，当前为 ${me?.role || '未知'}`);

  const list = await call('GET', '/api/admin/apps');
  const apps = list?.items || list?.apps || [];
  let app = apps.find((a) => a.packageName === pkg);

  if (dryRun) {
    if (iconOnly) {
      if (!app) fail(`应用 ${pkg} 尚未上架，--icon-only 不能创建应用`);
      log(`将只更新应用 ${pkg}（id=${app.id}）的图标${has('update-info') ? '与名称/简介' : ''}：${iconPath}`);
      log('dry-run：不上传');
      if (asJson) console.log(JSON.stringify({ ok: true, dryRun: true }));
      return;
    }
    log(`${app ? '复用' : '创建'}应用 ${pkg}（${appName}）${app ? `，id=${app.id}` : ''}`);
    if (!app) log('（dry-run 不创建）');
    log(`上传 v${versionName}（${versionCode}）channel=${channel}，${app?.releases?.some((r) => r.versionCode === versionCode) ? '该版本号已存在（需 --force 或等更高版本）' : '版本号可用'}`);
    if (iconPath && fs.existsSync(iconPath)) log(`图标：${iconPath}`);
    log('dry-run：不上传、不上架');
    if (asJson) console.log(JSON.stringify({ ok: true, dryRun: true }));
    return;
  }

  if (iconOnly && !app) fail(`应用 ${pkg} 尚未上架，--icon-only 不能创建应用`);

  if (!app) {
    app = (await call('POST', '/api/admin/apps', { json: { packageName: pkg, name: appName, description, platform: 'android' } })).app;
    log(`已创建应用 ${pkg}（id=${app.id}）`);
  } else if (has('update-info')) {
    await call('PATCH', `/api/admin/apps/${app.id}`, { json: { name: appName, description } });
    log(`已更新应用信息（名称/简介）`);
  } else {
    log(`复用应用 ${pkg}（id=${app.id}，${app.name}）`);
  }

  async function uploadIcon() {
    if (!iconPath || !fs.existsSync(iconPath) || has('no-icon')) return;
    const ext = path.extname(iconPath).toLowerCase();
    const mime = ext === '.svg' ? 'image/svg+xml' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : (ext === '.jpg' || ext === '.jpeg') ? 'image/jpeg' : 'image/png';
    const im = new FormData();
    im.append('file', new Blob([fs.readFileSync(iconPath)], { type: mime }), path.basename(iconPath));
    await call('POST', `/api/admin/apps/${app.id}/icon`, { body: im });
    log(`应用图标已更新：${path.basename(iconPath)}`);
  }

  if (iconOnly) {
    if (has('icon-only') && !has('update-info') && (has('name') || has('description'))) await call('PATCH', `/api/admin/apps/${app.id}`, { json: { name: appName, description } });
    await uploadIcon();
    log(`完成：落地页 ${api}/a/${pkg}`);
    if (asJson) console.log(JSON.stringify({ ok: true, iconOnly: true, app: { id: app.id, packageName: pkg } }));
    return;
  }

  const form = new FormData();
  form.append('versionName', versionName);
  form.append('versionCode', String(versionCode));
  form.append('channel', channel);
  form.append('minVersionCode', arg('min-version-code', '0'));
  if (has('force-update')) form.append('forceUpdate', '1');
  form.append('changelog', changelog);
  form.append('file', new Blob([apkBuf], { type: 'application/vnd.android.package-archive' }), path.basename(apkPath));
  const rel = await call('POST', `/api/admin/apps/${app.id}/releases`, { body: form });
  const release = rel.release;
  log(`版本已上传（release id=${release.id}，状态 ${release.status}）`);

  await uploadIcon();

  let published = release;
  if (!has('no-publish')) {
    published = (await call('POST', `/api/admin/releases/${release.id}/publish`)).release;
    log(`已上架 v${published.versionName}（${published.versionCode}）`);
  }

  const check = await call('GET', `/api/apps/${encodeURIComponent(pkg)}/latest?channel=${encodeURIComponent(channel)}&versionCode=${Math.max(0, versionCode - 1)}`);
  log(`/latest 校验：hasUpdate=${check.hasUpdate} version=${check.versionName} sha256=${String(check.sha256 || '').slice(0, 12)}…（与本地 APK ${check.sha256 === apkSha ? '一致' : '不一致！'}）`);
  if (!has('no-publish') && !check.hasUpdate) throw new Error('上架后 /latest 未返回 hasUpdate=true，请检查版本号与渠道');
  if (check.sha256 && check.sha256 !== apkSha) throw new Error('站点记录的 sha256 与本地 APK 不一致，请核对上传文件');

  log(`完成：落地页 ${api}/a/${pkg} · 更新日志 ${api}/apps/changelog?pkg=${encodeURIComponent(pkg)}`);
  if (asJson) console.log(JSON.stringify({ ok: true, app: { id: app.id, packageName: pkg }, release: published, latest: check }, null, 2));
}

main().catch((e) => fail(e && e.message ? e.message : String(e)));
