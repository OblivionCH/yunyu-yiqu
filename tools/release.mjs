/* 发布脚本：由构建好的 APK 生成 GitHub 版本清单 releases/version.json 与 Release 说明
 * 用法：node tools/release.mjs [apk-path] [--notes "更新说明"] [--notes-file path]
 * 更新说明优先取参数，其次取 releases/notes/<版本>.md，最后用默认文案
 * APK 由 GitHub Actions 上传到 GitHub Release（英文资产名），供各镜像代理下载
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const notesIdx = args.indexOf('--notes');
const notesFileIdx = args.indexOf('--notes-file');
const notesFlagValue = notesIdx >= 0 ? args[notesIdx + 1] : null;
const notesFileValue = notesFileIdx >= 0 ? args[notesFileIdx + 1] : null;
let notes = null;
if (notesFlagValue) notes = notesFlagValue;
else if (notesFileValue && fs.existsSync(notesFileValue)) notes = fs.readFileSync(notesFileValue, 'utf8').trim();
const apkArg = args.find(a => !a.startsWith('--') && a !== notesFlagValue && a !== notesFileValue);

const candidates = apkArg ? [apkArg] : [
  path.join(root, 'dist', 'yunyu-yiqu.apk'),
  path.join(root, 'dist', '云屿弈趣.apk'),
  path.join(root, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release-unsigned.apk'),
  path.join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
];
const apk = candidates.find(p => fs.existsSync(p));
if (!apk) {
  console.error('未找到 APK，请先运行 tools/build-apk.sh 或指定路径');
  process.exit(1);
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version;

if (!notes) {
  const noteFile = path.join(root, 'releases', 'notes', `${version}.md`);
  if (fs.existsSync(noteFile)) notes = fs.readFileSync(noteFile, 'utf8').trim();
}
const buf = fs.readFileSync(apk);
const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
const manifestPath = path.join(root, 'releases', 'version.json');
const old = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};
const gradleFile = path.join(root, 'android', 'app', 'build.gradle');
const codeMatch = fs.existsSync(gradleFile)
  ? fs.readFileSync(gradleFile, 'utf8').match(/versionCode\s+(\d+)/) : null;
const code = codeMatch ? Number(codeMatch[1]) : Number(old.code || 100) + 1;

const manifest = {
  version,
  code,
  minAndroid: 8,
  publishedAt: new Date().toISOString().slice(0, 10),
  notes: notes || `云屿弈趣 v${version} 发布`,
  apk: { name: `yunyu-yiqu-${version}.apk`, size: buf.length, sha256 }
};
fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

/* Release 页面正文（markdown） */
const releaseNotes = [
  `## 云屿弈趣 v${version}`,
  '',
  manifest.notes,
  '',
  '| 项目 | 信息 |',
  '| --- | --- |',
  `| 安装包 | \`${manifest.apk.name}\` |`,
  `| 大小 | ${(buf.length / 1024 / 1024).toFixed(2)} MB |`,
  `| versionCode | ${code} |`,
  `| SHA-256 | \`${sha256}\` |`,
  '',
  '> 应用内「检查更新」会通过内置镜像源读取本发布中的 `version.json` 并下载安装包，下载后校验 SHA-256；镜像只换线路，不改变包内容与校验值。',
  ''
].join('\n');
const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(path.join(distDir, 'release-notes.md'), releaseNotes, 'utf8');

console.log('已生成版本清单:', manifestPath);
console.log(JSON.stringify(manifest, null, 2));
console.log('已生成 Release 说明: ' + path.join(distDir, 'release-notes.md'));
console.log(`下一步：提交 releases/version.json，并在 GitHub Release v${version} 上传 ${manifest.apk.name} 与 version.json（CI 会自动完成）`);
