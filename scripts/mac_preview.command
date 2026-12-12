#!/bin/bash
set -euo pipefail
umask 077
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo '请在 Apple Silicon Mac 的原生终端中运行，不支持 Intel 或 Rosetta。' >&2
  exit 1
fi
major=$(/usr/bin/sw_vers -productVersion | cut -d. -f1)
if [[ "$major" -lt 14 ]]; then echo '需要 macOS 14 或更高版本。' >&2; exit 1; fi
kit=$(cd "$(dirname "$0")" && pwd -P)
cd "$kit"
if [[ ! -f SHA256SUMS || ! -d source || ! -d vendor ]]; then
  echo '请解压整个开发包，并运行包顶层入口。' >&2; exit 1
fi
echo '核验源码与依赖…'
/usr/bin/shasum -a 256 --quiet -c SHA256SUMS
trial=0
if [[ "$(basename "$0")" == Preview.command ]]; then
  trial=1
  key=$(/usr/bin/shasum -a 256 SHA256SUMS | cut -c1-16)
  run="$kit/preview.$key"
else
  run=$(/usr/bin/mktemp -d "$kit/build.XXXXXX")
fi
unset WORKDESK_OFFLINE_PREVIEW WORKDESK_HOME WORKDESK_CONFIG WORKDESK_PYTHON WORKDESK_MANAGER WORKDESK_INSTANCE
unset NODE_OPTIONS ELECTRON_RUN_AS_NODE ELECTRON_OVERRIDE_DIST_PATH PYTHONHOME PYTHONPATH VIRTUAL_ENV
launch_trial(){
  export PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1
  export WORKDESK_HOME="$HOME/Library/Application Support/workdesk-preview" WORKDESK_OFFLINE_PREVIEW=1
  export WORKDESK_PYTHON="$run/project/build/runtime/bin/python3"
  export CODEX_HOME="$WORKDESK_HOME/empty-codex"
  export PATH="/usr/bin:/bin:/usr/sbin:/sbin"
  "$WORKDESK_PYTHON" -I -B "$run/project/scripts/mac_trial.py"
  echo '本地预览，使用独立空白资料；退出请按 ⌘Q。'
  exec "$run/electron/Electron.app/Contents/MacOS/Electron" "$run/project"
}
if [[ "$trial" == 1 ]]; then
  if [[ -f "$run/ready" ]]; then launch_trial; fi
  if [[ -e "$run" ]]; then echo '预览准备未完成，请查看上次日志或解压到另一个新文件夹重试。'; exit 1; fi
  mkdir "$run"
fi
echo "本轮构建目录：$run"
exec > >(/usr/bin/tee "$run/build.log") 2>&1
trap 'echo "构建中止，检查 $run/build.log（第 $LINENO 行）。未安装应用。"' ERR
unset CSC_LINK CSC_KEY_PASSWORD APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_API_KEY APPLE_API_KEY_ID APPLE_API_ISSUER
export CSC_IDENTITY_AUTO_DISCOVERY=false PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1
export WORKDESK_MAC_VENDOR="$kit/vendor" npm_config_cache="$run/npm-cache"
export ELECTRON_BUILDER_CACHE="$run/builder-cache" PIP_CACHE_DIR="$run/pip-cache"
export PATH="/usr/bin:/bin:/usr/sbin:/sbin"
mkdir "$run/tools"
echo '解包 arm64 引导工具（只写入本次构建目录）'
/usr/bin/tar -xzf "$kit/vendor/mac-python.tar.gz" -C "$run/tools"
export PATH="$run/tools/python/bin:$PATH"
if [[ "$trial" == 0 ]]; then
  /usr/bin/tar -xzf "$kit/vendor/node-v22.23.2-darwin-arm64.tar.gz" -C "$run/tools"
  export PATH="$run/tools/node-v22.23.2-darwin-arm64/bin:$PATH"
  node -e "if(process.arch!=='arm64'||process.platform!=='darwin'||process.version!=='v22.23.2')process.exit(1)"
fi
project="$run/project"
mkdir "$project"
# Only copy verified inputs. Ignore Finder metadata and any extra local files.
python3 -I -B - "$kit" "$project" <<'PY'
from pathlib import Path
import sys,shutil,hashlib
kit,project=map(Path,sys.argv[1:])
for line in (kit/'SHA256SUMS').read_text().splitlines():
    sha,name=line.split('  ',1)
    if not name.startswith('source/'):continue
    src=kit/name
    dst=project/Path(name).relative_to('source')
    assert src.resolve().is_relative_to(kit/'source') and dst.resolve().is_relative_to(project)
    dst.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(src,dst)
    assert hashlib.sha256(dst.read_bytes()).hexdigest()==sha
PY
cd "$project"
if [[ "$trial" == 1 ]]; then
  echo '准备本地预览，不运行 npm、不下载浏览器。'
  /usr/bin/ditto -x -k "$kit/vendor/electron-v44.5.1-darwin-arm64.zip" "$run/electron"
  python3 "$project/scripts/prepare_macos_runtime.py" --offline-preview
  touch "$run/ready"
  launch_trial
fi
echo '[3/6] 安装锁定的构建依赖并准备 Electron'
npm ci --ignore-scripts --no-audit --no-fund
dist="$project/node_modules/electron/dist"
mkdir -p "$dist"
/usr/bin/ditto -x -k "$kit/vendor/electron-v44.5.1-darwin-arm64.zip" "$dist"
printf '%s' 'Electron.app/Contents/MacOS/Electron' > "$project/node_modules/electron/path.txt"
test -x "$dist/Electron.app/Contents/MacOS/Electron"
echo '[4/6] 配置 Python、Chromium 和独立测试环境'
python3 "$project/scripts/prepare_macos_runtime.py"
WORKDESK_PYTHON="$project/build/mac-tests/bin/python3" npm test
echo '[5/6] 打包本地测试版，不上传'
export WORKDESK_PYTHON="$project/build/runtime/bin/python3"
npm run package:mac
echo '[6/6] 核验产物、签名及私人数据边界'
artifacts="$project/build/dist-mac"
app="$artifacts/mac-arm64/Workdesk.app"
node "$project/scripts/audit_payload.cjs" "$app/Contents"
/usr/bin/codesign --verify --deep --strict --verbose=2 "$app"
/usr/bin/lipo -verify_arch arm64 "$app/Contents/MacOS/Workdesk"
"$app/Contents/Resources/runtime/bin/python3" -I -B -c 'import platform,sqlite3,ssl,onnxruntime,ctranslate2,playwright.sync_api;assert platform.machine()=="arm64"'
cd "$artifacts"
for dmg in *-TEST.dmg; do /usr/bin/hdiutil verify "$dmg"; done
/usr/bin/shasum -a 256 ./*-TEST.dmg ./*-TEST.zip > SHA256SUMS.txt
echo "完成：$artifacts"
echo '这是本机开发测试版，尚未做真实启动验收和 Apple 公证。没有自动安装或打开工作台。'
