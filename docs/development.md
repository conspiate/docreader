# 开发与测试

## Android 构建

项目使用 Capacitor 6 封装 `www/` 中的阅读器。构建环境为 Node.js 20、JDK 17 和 Android SDK，完整步骤见 [Build APK](../.github/workflows/build-apk.yml)。

1. 运行 `npm ci` 安装依赖。首次构建时运行 `npx cap add android` 生成 Android 工程。
2. 按工作流准备 Markdown-it、PDF.js 中文字体映射和标准字体。
3. 运行 `npm run apk`。Capacitor 同步时通过 `native/sync.cjs` 安装原生代码。调试包位于 `android/app/build/outputs/apk/debug/app-debug.apk`。

工作流从 `package.json` 读取版本名，以构建序号作为 Android 版本号。本地覆盖安装需要相同的包名和签名，以及更高的版本号。

如需使用已有密钥重新签名，将密钥库保存在仓库外，并通过环境变量 `DOCREADER_STORE_PASS` 提供密码。

```sh
node native/sign-local.cjs <安卓构建工具目录> <本地密钥库> <上一版同签名APK> <本版构建APK> <输出APK>
```

## 浏览器测试

在项目根目录运行测试。需准备 Python 3、Node.js、playwright-core 和 Chromium。使用本机 Edge 时设置环境变量 `BROWSER_CHANNEL=msedge`。

| 命令 | 覆盖范围 |
| --- | --- |
| `node tests/reading.cjs` | 搜索、书签、阅读历史、批注、笔记导出和双栏 PDF |
| `node tests/backup.cjs` | 备份校验、回滚、合并去重和旧版备份兼容 |
| `node tests/epub.cjs` | EPUB 导入、自动滚动、阅读时长和恢复 |
| `node tests/word.cjs 样本.doc 样本.docx` | Word 导入、搜索、标签、布局和备份恢复 |

Word 测试使用同一文档另存的两种格式。样本需包含一级标题「离线阅读测试」、正文「Alpha reading」和一个含「报告」「42」的 2×2 表格。二进制 DOC 的实现参考[微软的 DOC 文本片段表说明](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-doc/1caae71f-35c4-49d7-adf0-af5fc766331c)。

测试通过临时 HTTP 服务和独立浏览器上下文运行。音量键、系统文件选择器和覆盖安装需要在 Android 设备上验证。
