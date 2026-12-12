# Workdesk · Apple Silicon Mac 开发预览

面向 M 系列、macOS 14 及以上。**尚未在 Mac 上完成真机启动、打包、签名验收或 Apple 公证**，不是正式安装包。仅在 Windows 上核对依赖、代码、逻辑和本地服务。不要把 Windows 配置、账号或整个数据库拷入 Mac。

## 本地开发包：先试界面，再构建

把整个 ZIP 复制到 Mac 本地磁盘的可写文件夹，完整解压。保持包内目录结构，不要放进 Obsidian 或云同步目录。推荐先做第一步。

1. **Preview.command**：在 Finder 中打开。首次会比以后慢；先验 SHA256，再从随包的 Electron、Python 和 36 个 wheel 准备运行目录，不要求你预装 Node 或 Python。无需下载 npm 包、浏览器或转写模型。界面使用独立的空白测试资料，适合试首页换位、导航、明暗模式、购买和健康记录。试填内容留在本机预览目录，不导入正式版。此模式不连接真实知识库，禁止抖音登录、同步、入库、模型生成和私人备份恢复。**不是完整功能版**。
2. **Build.command**：联网构建本机测试版。需要 macOS 命令行开发工具以及可访问 npm、PyPI、Playwright 和打包工具下载源的网络。构建在独立的新目录运行，执行依赖检查、逻辑测试、打包、隐私和签名校验。不提交、不上传、不自动安装，不自动开 GUI 测试。产物位于本轮的 `build.*/project/build/dist-mac/`，名称带 TEST。PyAV 仅在独立测试环境安装，实际视频解码在使用时另行获取。
3. **首次真机检查**：先用空白目录，不要立刻导入私人记录。试 ⌘1 首页、⌘2 抖音、⌘3 购买、⌘4 健康、⌘, 连接设置（完整构建版）、⌘Q 安全退出。关闭红色窗口按钮只隐藏，点击 Dock 应能恢复。检查未保存表单、休眠唤醒和重新打开。完整构建版可在设置里选 .app 或可执行文件；工具检测到不代表已经登录或启用 CLI。

预览资料目录为 `~/Library/Application Support/workdesk-preview`；构建后的应用默认使用 `~/Library/Application Support/workdesk`。试用不要写入真实敏感资料。首次准备失败请看同级 `preview.*/build.log` 或 `build.*/build.log`；重新解压到新目录可重试。不要公开整个日志或回传已使用的文件夹。遇到系统拦截或签名错误，保留提示，不要禁用系统防护。

## 开发者：从独立干净源码构建

不使用开发包时需 Node 22.12+ 和 Python 3.12+。在全新源码副本根目录执行下述命令。浏览器安装和测试解码器安装都需要联网。最后的原生窗口测试仅在专用 Mac 测试会话执行。

```bash
npm ci
python3 scripts/prepare_macos_runtime.py
export WORKDESK_PYTHON="$PWD/build/mac-tests/bin/python3"
export PYTHONDONTWRITEBYTECODE=1
npm test
export WORKDESK_PYTHON="$PWD/build/runtime/bin/python3"
npm run package:mac
node scripts/audit_payload.cjs build/dist-mac/mac-arm64/Workdesk.app/Contents
export WORKDESK_HOME="$PWD/build/mac-smoke"
export WORKDESK_TEST_PAYLOAD="$PWD/build/dist-mac/mac-arm64/Workdesk.app"
export WORKDESK_PYTHON="$WORKDESK_TEST_PAYLOAD/Contents/Resources/runtime/bin/python3"
mkdir -p "$WORKDESK_HOME"
node_modules/.bin/electron scripts/mac_smoke.cjs
```

上述是**待执行接续步骤，不是已完成记录**。输出目标为 `build/dist-mac/*-macOS-arm64-TEST.dmg` 和 zip，不打稳定版标签、不更改 Windows 发布号。冒烟用合成数据，不调用模型或访问个人知识库；日志留 build，不上传私人资料。

除开发用 Electron 冒烟，还要按模板运行 `scripts/mac_packaged_boot.py` 的打包可执行文件启动检查，确认真正的 `Workdesk.app` 能启动独立后台。具体参数读取脚本／模板，不以开发窗口启动成功代替打包产物启动。

## 3. 远程构建如何接续

模板位于 [`github-actions/mac-test.yml`](github-actions/mac-test.yml)，仅手动触发；不因推送／定时自动发布，不使用个人登录或知识库。

2026-11-01核验时凭证缺 `workflow` 权限，仓库无已启用流程；**当前权限必须在实际接续时重新确认**。得到授权后可在GitHub配置所需权限或创建 `.github/workflows/mac-test.yml`，确认测试分支包含目标脱敏源码。凭证不发进聊天、不提交仓库。

流程目标是在Mac runner完成依赖、测试、打包、隐私门禁、原生冒烟及实际包启动后，将测试包与SHA256留为7天有效的Actions artifact；不是稳定Release，artifact存在也不能替代真机验收。

## 4. 必须补齐的验收

- [ ] macOS arm64 主机依赖安装、逻辑测试、构建与隐私检查实际通过。
- [ ] 开发冒烟及打包可执行文件／独立后台启动均通过，失败日志保留。
- [ ] 真实Mac安装、移入Applications、程序移动后的Python／Chromium可重定位性。
- [ ] Gatekeeper、Dock／托盘、窗口按钮、字体、快捷键、休眠恢复与安全退出。
- [ ] 用户自行登录后，真实收藏刷新、视频／图文下载、CPU转写、模型获取、Codex多模态和Obsidian写入链路。
- [ ] 更新／卸载保留私人记录，未保存保护与中断恢复有效。

当前配置仅为构建机 ad-hoc 签名，未公证，不是Developer ID分发；其他Mac可能拦截，不能承诺下载即用。不要关闭系统防护绕过问题。真实账号与额度测试需要用户授权，不能从Windows机器复制凭证充作验证。

## 5. 参考入口

以下保留工程参考链接，本轮文档整理未联网重新核验其最新说明：

- [python-build-standalone发行说明](https://gregoryszorc.com/docs/python-build-standalone/main/distributions.html)
- [electron-builder v26 macOS](https://www.electron.build/v26/docs/mac/)
- [GitHub托管runner说明](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

Windows发布与授权流程见 [开发与维护](development.md)，总体下载入口见 [README](../README.md)。
