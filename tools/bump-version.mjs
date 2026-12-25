/* 版本升级脚本：同步 package.json / Android versionCode+versionName / updater.config.js
 * 用法：node tools/bump-version.mjs <x.y.z> [--notes "更新说明"]
 * 之后执行 git commit + git tag v<x.y.z> + git push --tags，GitHub Actions 会自动构建、发布并更新清单
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const version = args.find(a => /^\d+\.\d+\.\d+$/.test(a));
if (!version) {
  console.error('用法: node tools/bump-version.mjs <x.y.z> [--notes "更新说明"]');
  process.exit(1);
}

const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const oldVersion = pkg.version;
if (oldVersion === version) {
  console.error('版本号未变化:', version);
  process.exit(1);
}
pkg.version = version;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

const gradlePath = path.join(root, 'android', 'app', 'build.gradle');
let gradle = fs.readFileSync(gradlePath, 'utf8');
const codeMatch = gradle.match(/versionCode\s+(\d+)/);
const oldCode = codeMatch ? Number(codeMatch[1]) : 100;
const newCode = oldCode + 1;
gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode ' + newCode)
               .replace(/versionName\s+"[^"]+"/, 'versionName "' + version + '"');
fs.writeFileSync(gradlePath, gradle, 'utf8');

const cfgPath = path.join(root, 'web', 'updater.config.js');
let cfg = fs.readFileSync(cfgPath, 'utf8');
cfg = cfg.replace(/appVersion:\s*'[^']*'/, "appVersion: '" + version + "'");
fs.writeFileSync(cfgPath, cfg, 'utf8');

const notesIdx = args.indexOf('--notes');
const notes = notesIdx >= 0 ? String(args[notesIdx + 1] || '').trim() : '';
if (notes) {
  fs.mkdirSync(path.join(root, 'releases', 'notes'), { recursive: true });
  fs.writeFileSync(path.join(root, 'releases', 'notes', version + '.md'), notes + '\n', 'utf8');
}

console.log(`版本: ${oldVersion} → ${version}（versionCode ${oldCode} → ${newCode}）`);
console.log('已同步: package.json / android/app/build.gradle / web/updater.config.js' +
  (notes ? ` / releases/notes/${version}.md` : ''));
console.log(`下一步：git add -A && git commit -m "release: v${version}" && git tag v${version} && git push origin main --tags`);
