// 安卓工程每次由 Capacitor 生成，同步时装入阅读按键处理。
if (process.env.CAPACITOR_PLATFORM_NAME === 'android') {
  require('node:fs').copyFileSync('native/MainActivity.java',
    'android/app/src/main/java/com/docreader/app/MainActivity.java');
}
