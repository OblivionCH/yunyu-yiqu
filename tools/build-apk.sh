#!/usr/bin/env bash
# 一键构建 APK（Git Bash / Linux）
# 用法：bash tools/build-apk.sh [release|debug]   默认 release（有签名密钥时）
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODE="${1:-release}"
LOCAL_JDK="$(ls -d "$ROOT"/.tools/jdk21/jdk* 2>/dev/null | head -1)"
if [ -z "$LOCAL_JDK" ]; then LOCAL_JDK="$(ls -d "$ROOT"/.tools/jdk17/jdk* 2>/dev/null | head -1)"; fi
if [ -n "$LOCAL_JDK" ]; then
  export JAVA_HOME="$LOCAL_JDK"
  export PATH="$JAVA_HOME/bin:$PATH"
fi
LOCAL_SDK="$ROOT/.tools/android-sdk"
if [ -d "$LOCAL_SDK/platforms" ]; then
  export ANDROID_HOME="$LOCAL_SDK"
  export ANDROID_SDK_ROOT="$LOCAL_SDK"
  export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
fi

if ! command -v java >/dev/null 2>&1; then echo "缺少 JDK 21：请先运行工具链安装"; exit 1; fi
cd "$ROOT"
npx cap sync android
cd "$ROOT/android"
chmod +x gradlew 2>/dev/null || true
chmod +x "$ROOT/tools/build-apk.sh" 2>/dev/null || true
mkdir -p "$ROOT/dist"
if [ "$MODE" = "release" ] && [ -f "$ROOT/.tools/yiqi-release.jks" ]; then
  ./gradlew assembleRelease
  cp app/build/outputs/apk/release/app-release.apk "$ROOT/dist/yunyu-yiqu.apk"
else
  ./gradlew assembleDebug
  cp app/build/outputs/apk/debug/app-debug.apk "$ROOT/dist/yunyu-yiqu.apk"
fi
echo "APK 已生成: $ROOT/dist/yunyu-yiqu.apk ($MODE)"
