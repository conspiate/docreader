// 安卓工程每次由 Capacitor 生成，同步时装入阅读按键处理。
if (process.env.CAPACITOR_PLATFORM_NAME === 'android') {
  const fs = require('node:fs');
  // 云端共享出口有时会被 Maven Central 限流，优先使用 Google 托管的中央仓库镜像。
  if (process.env.GITHUB_ACTIONS === 'true') {
    const file = 'android/build.gradle';
    const source = fs.readFileSync(file, 'utf8');
    const mirror = 'https://maven-central.storage-download.googleapis.com/maven2/';
    if (!source.includes(mirror)) {
      fs.writeFileSync(file, source.replaceAll('mavenCentral()',
        `maven { url '${mirror}' }\n        mavenCentral()`));
    }
  }
  fs.copyFileSync('native/MainActivity.java',
    'android/app/src/main/java/com/docreader/app/MainActivity.java');
}
