# 文档阅读器（DocReader）v1.0.6

行聚焦只显示一份正文。淡化和模糊作用于聚焦行以外的区域，加粗直接标记原文，避免长文、列表和代码块处发生重叠。

安卓阅读页增加单指纵向滑动兜底。工具栏、设置、目录、聚焦拖动条和表格横向滑动保留原有交互。

安卓阅读页默认启用音量键翻页，可在阅读设置中关闭。音量加往前，音量减往后。开启聚焦时逐行移动，表格按整行移动。PDF 按文本位置估算行中心，扫描页按设置行高移动。关闭聚焦时每次移动可读高度的 85%，保留 15% 上下文。书库和设置面板中可正常调音量。

安卓工程生成后，运行 `npx cap sync android` 会通过 `native/sync.cjs` 同步按键处理代码。

v1.0.3 修复了行聚焦时宽表格右侧模糊的问题。Markdown 表格与内嵌 HTML 表格均可在正文栏内左右滑动。

当前发布的是调试包。若新旧签名不同，安卓会拒绝覆盖安装。卸载会清除应用内数据，请先备份原始文档。

一款「手机优先」的本地文档阅读器：读**论文 PDF** 和 **AI 生成的 Markdown 报告**。

- **仿生阅读（Bionic Reading）**：英文单词前部字母加粗，引导视线扫读；只作用于英文，代码块不受影响；三档强度可调
- **行聚焦**：当前行文字加粗加深，周围文字淡化 / 模糊 / 只加粗（三种效果）；清晰带 1/2/3 档；电脑悬停跟随，手机固定阅读带 / 右缘拖动 / 点按定位
- **三种主题**：白底黑字 / 米黄护眼 / 黑底白字（PDF 自动反色）
- **书库与进度**：本地导入 .md / .txt / .pdf，目录大纲，阅读进度记忆
- **隐私**：所有文档只存在设备本地，不上传任何服务器

## 仓库结构

```
├── www/                     # 网页版核心（阅读器全部前端代码）
├── .github/workflows/       # GitHub Actions：push 自动编译 APK
├── capacitor.config.json    # Capacitor 配置（appId: com.docreader.app）
└── package.json             # 依赖与版本号（versionName 由此对齐）
```

> `android/` 安卓工程不进仓库：云端构建时由 `npx cap add android` 自动生成。

## 获取 APK（云端自动打包）

1. 上传本仓库全部文件到 GitHub（不足 20 个文件，网页拖拽一次完成）；
2. 打开仓库 **Actions** 页 → **Build APK** 自动运行（约 3~5 分钟）；
3. 进入该次运行 → **Artifacts** → 下载 **DocReader-APK**（`app-debug.apk`）；
4. 传到安卓手机安装（需允许"安装未知应用"）。

以后每次改动 `www/` 里的代码并推送，都会自动编译出新 APK；`versionCode` 随构建序号自动递增，`versionName` 取自 `package.json` 的 `version`。

## 本地打包（可选，需要 Android Studio）

```bash
npm install
npx cap add android
npm run apk        # 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

## 发布新版本流程

1. 修改 `package.json` 的 `version`（如 `1.0.0` → `1.1.0`）；
2. 提交并推送；
3. Actions 自动出新 APK（versionName 同步为 1.1.0，versionCode 自动 +1）；
4. 在 GitHub Releases 页面可以用该 APK 创建正式 Release 存档。

## 技术栈

纯 Web 前端（无框架，原生 JS）+ Markdown-it + PDF.js + Capacitor 6（安卓壳）。
