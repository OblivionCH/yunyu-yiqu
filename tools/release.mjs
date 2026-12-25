/* 发布脚本：由构建好的 APK 生成 GitHub 版本清单 releases/version.json
 * 用法：node tools/release.mjs [apk-path] [--notes "更新说明"] [--tag]
 * 版本号取自根目录 package.json；APK 只上传到镜像站，清单随 Git 推到 GitHub
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const notesIdx = args.indexOf('--notes');
const notes = notesIdx >= 0 ? args[notesIdx + 1] : null;
const doTag = args.includes('--tag');
const apkArg = args.find(a => !a.startsWith('--') && a !== (notesIdx >= 0 ? args[notesIdx + 1] : null));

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
  notes: notes || old.notes || '',
  apk: { name: `yunyu-yiqu-${version}.apk`, size: buf.length, sha256 }
};
fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log('已生成版本清单:', manifestPath);
console.log(JSON.stringify(manifest, null, 2));
console.log('\n下一步：');
console.log(`  1. 将 APK 以 ${manifest.apk.name} 上传到各镜像站（不要提交 GitHub Releases 直链用于下载）`);
console.log(`  2. git add releases/version.json && git commit -m "release v${version}"`);
if (doTag) console.log(`  3. git tag v${version} && git push origin main --tags`);
