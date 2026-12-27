// 用本机保留的调试证书生成覆盖安装包。私钥、密码均不写入仓库。
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const [tools, key, previous, input, output] = process.argv.slice(2);
if (!output || !process.env.DOCREADER_STORE_PASS) {
  throw Error('请配置 DOCREADER_STORE_PASS 并传入构建工具目录、密钥库、上一版、本次构建和输出路径');
}
if (fs.existsSync(output)) throw Error('输出已存在，请更换文件名');
const jar = path.join(tools, 'lib', 'apksigner.jar');
const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
function signer(...args) {
  return execFileSync(java, ['-jar', jar, ...args], { encoding:'utf8' });
}
function check(file) {
  const report = signer('verify','--print-certs',file);
  const digest = report.match(/certificate SHA-256 digest: ([a-f0-9]+)/i)?.[1];
  const info = execFileSync(path.join(tools, process.platform === 'win32' ? 'aapt.exe' : 'aapt'),
    ['dump','badging',file], { encoding:'utf8' });
  const app = info.match(/package: name='com\.docreader\.app' versionCode='(\d+)' versionName='([^']+)'/);
  if (!digest || !app) throw Error('签名或包名校验失败');
  return { digest, code:Number(app[1]), version:app[2] };
}
const old = check(previous), next = check(input);
if (next.version !== require('../package.json').version || next.code <= old.code) {
  throw Error('版本不匹配或版本号未递增');
}
const dir = fs.mkdtempSync(path.join(path.dirname(output), 'docreader-sign-'));
const temp = path.join(dir, 'local.apk');
try {
  signer('sign','--ks',key,'--ks-pass','env:DOCREADER_STORE_PASS','--v4-signing-enabled','false','--out',temp,input);
  const signed = check(temp);
  if (signed.digest !== old.digest || signed.code !== next.code) throw Error('与上一版本签名不一致');
  fs.copyFileSync(temp,output,fs.constants.COPYFILE_EXCL);
  console.log('覆盖安装检查通过', old.version, '→', signed.version, signed.digest);
} finally {
  if (fs.existsSync(temp)) fs.unlinkSync(temp);
  fs.rmdirSync(dir);
}
