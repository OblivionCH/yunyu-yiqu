/* 内置大厅（Java LanServer）JVM 回归测试的前置准备：
 * 自动下载 Java-WebSocket / slf4j-api / org.json 到 .tools/jars，并用本地 JDK 编译 LanServer + 测试启动器。
 * 仅在源码有更新或产物缺失时重新编译；供 tools/test-lanserver.js 调用。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const JARS_DIR = path.join(ROOT, '.tools', 'jars');
const OUT_DIR = path.join(ROOT, '.tools', 'lantest', 'classes');
const JARS = [
  ['Java-WebSocket-1.5.7.jar', 'https://maven.aliyun.com/repository/central/org/java-websocket/Java-WebSocket/1.5.7/Java-WebSocket-1.5.7.jar'],
  ['slf4j-api-2.0.6.jar', 'https://maven.aliyun.com/repository/central/org/slf4j/slf4j-api/2.0.6/slf4j-api-2.0.6.jar'],
  ['json-20231013.jar', 'https://maven.aliyun.com/repository/central/org/json/json/20231013/json-20231013.jar']
];
const SOURCES = [
  path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'club', 'yunyu', 'yiqu', 'LanServer.java'),
  path.join(ROOT, 'tools', 'java', 'LanServerMain.java')
];

function findJdkTool(tool) {
  const exe = process.platform === 'win32' ? tool + '.exe' : tool;
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(path.join(process.env.JAVA_HOME, 'bin', exe));
  const toolRoot = path.join(ROOT, '.tools');
  for (const ver of ['jdk21', 'jdk17']) {
    const dir = path.join(toolRoot, ver);
    if (fs.existsSync(dir)) {
      for (const d of fs.readdirSync(dir)) candidates.push(path.join(dir, d, 'bin', exe));
      candidates.push(path.join(dir, 'bin', exe));
    }
  }
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return exe; // 交给 PATH
}

function classpath() {
  return [OUT_DIR].concat(JARS.map(j => path.join(JARS_DIR, j[0]))).join(path.delimiter);
}

async function ensureLanTestEnv(log) {
  fs.mkdirSync(JARS_DIR, { recursive: true });
  for (const [name, url] of JARS) {
    const file = path.join(JARS_DIR, name);
    if (fs.existsSync(file) && fs.statSync(file).size > 1000) continue;
    if (log) log('下载依赖 ' + name);
    const res = await fetch(url);
    if (!res.ok) throw new Error('依赖下载失败 ' + name + ' HTTP ' + res.status);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const newestSrc = Math.max.apply(null, SOURCES.map(f => fs.statSync(f).mtimeMs));
  const outClass = path.join(OUT_DIR, 'LanServer.class');
  const mainClass = path.join(OUT_DIR, 'LanServerMain.class');
  const needCompile = !fs.existsSync(outClass) || !fs.existsSync(mainClass)
    || fs.statSync(outClass).mtimeMs < newestSrc || fs.statSync(mainClass).mtimeMs < newestSrc;
  if (needCompile) {
    if (log) log('编译 LanServer 与测试启动器…');
    fs.mkdirSync(OUT_DIR, { recursive: true });
    execFileSync(findJdkTool('javac'), ['-encoding', 'UTF-8', '-cp', classpath(), '-d', OUT_DIR].concat(SOURCES),
      { stdio: 'inherit' });
  }
  return { javaBin: findJdkTool('java'), classpath: classpath() };
}

module.exports = { ensureLanTestEnv, ROOT };
