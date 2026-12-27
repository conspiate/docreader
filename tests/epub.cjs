// 使用独立浏览器上下文，不读取用户书库。需安装 playwright-core 和对应浏览器。
const {chromium}=require('playwright-core'),fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname,'../www');
const server=http.createServer((req,res)=>{
 const url = new URL(req.url, 'http://localhost');
 const file = path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return res.writeHead(404).end();
 res.setHeader('Content-Type',file.endsWith('.css')?'text/css':file.endsWith('.js')?'application/javascript':'text/html; charset=utf-8');
 res.end(fs.readFileSync(file));
});
server.listen(0,'127.0.0.1',async()=>{
let b;
try{
 b=await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined,headless:true});
 const p=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});

 await p.addInitScript(()=>{window.Capacitor={Plugins:{ReadingKeys:{async setEnabled({enabled}){window.enabled=enabled}}}}});
 p.on('pageerror',err=>console.error(err));
 await p.goto('http://127.0.0.1:'+server.address().port);
 await p.waitForFunction(()=>window.__app);

 p.setDefaultTimeout(4500);

 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 const click=s=>p.click(s);

 const zip=require('node:child_process').execFileSync('python',['-c',[
  'import io,sys,zipfile,base64',
  'f=io.BytesIO()',
  'z=zipfile.ZipFile(f,"w",compression=zipfile.ZIP_DEFLATED)',
  'z.writestr("mimetype","application/epub+zip",compress_type=zipfile.ZIP_STORED)',
  'z.writestr("META-INF/container.xml",\'<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>\')',
  'z.writestr("OPS/book.opf",\'<package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="a" href="text/first.xhtml"/><item id="b" href="text/last.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>\')',
  'z.writestr("OPS/text/last.xhtml","<html><body><h2>Omega</h2><p>Goodbye</p></body></html>")',
  'z.writestr("OPS/text/first.xhtml",\'<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Alpha</h1><script>window.bad=true</script><img src="../art.png" onload="window.bad=true"/>\'+"<p>Reading text.</p>"*80+"</body></html>")',
  'z.writestr("OPS/art.png",base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="))',
  'z.close();sys.stdout.buffer.write(f.getvalue())'
 ].join('\n')]);
 const upload=buf=>p.setInputFiles('#file-input',{name:'测试.epub',mimeType:'application/epub+zip',buffer:buf});
 await upload(zip.subarray(0,20));await p.waitForSelector('#toast:not([hidden])');
 assert.equal(await p.evaluate(async()=>(await Store.list()).length),1);
 await upload(zip);await p.waitForSelector('.epub-chapter');
 assert.deepEqual(await p.evaluate(()=>[...document.querySelectorAll('.epub-chapter h1,.epub-chapter h2')].map(n=>n.textContent)),['Alpha','Omega']);
 assert(await p.evaluate(()=>!window.bad&&!document.querySelector('.epub-chapter script')&&document.querySelector('.epub-chapter img').src.startsWith('data:image/')));
 await click('#btn-outline');await click('[data-tool=pace]');
 await p.fill('#tool-body input','90');
 await click('#tool-body .action');
 await p.waitForTimeout(1400);const y=await p.evaluate(()=>scrollY);
 assert(y>45&&y<200,y);await p.touchscreen.tap(100,300);await p.waitForTimeout(250);
 assert(await p.isHidden('#stop-pace'));assert(Math.abs(await p.evaluate(()=>scrollY)-y)<20);
 await click('#btn-back');await p.waitForFunction(()=>document.querySelectorAll('.doc-item').length===2);
 const read=await p.evaluate(async()=>Pace.total((await Store.list()).find(d=>d.type==='epub').id));
 assert(read>=1000,read);
 await click('#backup-open');const event=p.waitForEvent('download');await click('#backup-save');
 const buf=fs.readFileSync(await (await event).path());
 const q=await b.newPage({viewport:{width:360,height:800},hasTouch:true,isMobile:true});
 q.setDefaultTimeout(5000);await q.goto(p.url());await q.waitForFunction(()=>window.__app);
 await q.click('#backup-open');await q.setInputFiles('#backup-file',{name:'sample.drbackup',mimeType:'application/octet-stream',buffer:buf});
 await q.check('#backup-prefs');await q.click('#backup-apply');await q.waitForSelector('#backup-save');await q.click('#backup-close');
 const restored=await q.evaluate(async()=>{const d=(await Store.list()).find(d=>d.type==='epub');return [Array.from(new Uint8Array(d.data)),Pace.total(d.id),Settings.get().speed]});
 assert(Buffer.from(restored[0]).equals(zip));assert.equal(restored[1],read);assert.equal(restored[2],90);
 await q.locator('.doc-item').filter({hasText:'测试'}).first().click();await q.waitForSelector('.epub-chapter');
 await q.click('#btn-outline');await q.click('[data-tool=pace]');
 assert(await q.evaluate(()=>document.querySelector('#tool-tabs').scrollWidth<=document.querySelector('#tool-tabs').clientWidth));
 await q.click('#tool-body .action');await q.waitForTimeout(220);
 await q.evaluate(()=>window.dispatchEvent(new Event('readerNext')));
 assert(await q.isHidden('#stop-pace'));
 await q.evaluate(()=>{scrollTo(0,document.documentElement.scrollHeight);Pace.start();});
 await q.waitForTimeout(150);assert(await q.isHidden('#stop-pace'));
 assert.deepEqual(errors,[]);console.log('EPUB、自动滚动、触屏暂停、时长与跨书库恢复通过',y,read);
} catch(e){console.error(e);process.exitCode=1}finally{await b?.close();server.close()}
});
