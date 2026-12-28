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

 // 两个参数分别为含“离线阅读测试”和“报告”的 Word 97 及 OOXML 样本。
 const [doc,docx]=process.argv.slice(2);
 assert(doc&&docx,'请传入 Word 测试样本的 DOC、DOCX 路径');
 for(const file of [doc,docx]){
   await p.setInputFiles('#file-input',file);
   await p.waitForSelector('#md-content:visible');
   const text=await p.innerText('#md-content');
   assert(text.includes('离线阅读测试')&&text.includes('报告')&&text.includes('42'),text);
   assert.equal(await p.locator('#md-content .tbl-wrap td').count(),4);
   if(file===docx){
     assert.equal(await p.locator('#md-content h1').count(),1);
   }
   await click('#btn-back');
 }
 const item=(page,kind)=>page.locator('.doc-item[data-kind='+kind+']').first();
 for(const ext of ['doc','docx']){
   await item(p,ext).locator('.edit-book').click();
   if(ext==='doc'){
     await p.fill('#tag-name','学习资料');await click('#tag-add');
     await p.fill('#tag-name','待整理');
   }else await p.getByRole('button',{name:'学习资料',exact:true}).click();
   await click('#tag-form [type=submit]');
   await p.waitForSelector('#tag-editor',{state:'hidden'});
 }
 await p.waitForFunction(()=>document.querySelectorAll('.doc-item').length===4);
 assert.equal(await p.locator('.shelf-section').filter({hasText:'学习资料'}).locator('.doc-item').count(),2);
 await click('#grid-view');await p.reload();await p.waitForFunction(()=>window.__app);
 assert.equal(await p.getAttribute('#grid-view','aria-pressed'),'true');
 for(const width of [320,360,390,760]){
   await p.setViewportSize({width,height:844});
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   if(width===390&&process.env.PREVIEW)await p.screenshot({path:'../docreader-check/grid13.png'});
 }
 await p.setViewportSize({width:390,height:844});await click('#list-view');
 if(process.env.PREVIEW)await p.screenshot({path:'../docreader-check/list13.png'});
 await item(p,'docx').locator('.doc-open').click();
 await click('#btn-outline');await click('[data-tool=find]');await p.fill('#tool-body input','Alpha reading');await click('#tool-body .action');
 await click('#tool-body .entry button');await click('#btn-back');
 await click('#grid-view');await click('#backup-open');const download=p.waitForEvent('download');await click('#backup-save');
 const buffer=fs.readFileSync(await (await download).path());
 const q=await b.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
 q.setDefaultTimeout(5000);await q.goto(p.url());await q.waitForFunction(()=>window.__app);
 await q.click('#backup-open');await q.setInputFiles('#backup-file',{name:'word.drbackup',mimeType:'application/octet-stream',buffer});
 await q.check('#backup-prefs');await q.click('#backup-apply');await q.waitForSelector('#backup-save');await q.click('#backup-close');
 await q.waitForSelector('#grid-view[aria-pressed=true]');
 for(const [ext,file] of [['doc',doc],['docx',docx]]){
   const d=await q.evaluate(async ext=>{const book=(await Store.list()).find(d=>d.type===ext);return [book.tags,Array.from(new Uint8Array(book.data))]},ext);
   assert(d[0].includes('学习资料'));assert(Buffer.from(d[1]).equals(fs.readFileSync(file)));
 }
 await item(q,'docx').locator('.edit-book').click();await q.click('.tag-chip[aria-pressed=true]');await q.click('#tag-form [type=submit]');
 await q.waitForFunction(()=>document.querySelector('.doc-item[data-kind=docx]').closest('section').textContent.includes('未分类'));
 await item(q,'doc').locator('.edit-book').click();q.once('dialog',d=>d.accept());await q.click('#tag-delete');
 await q.waitForFunction(()=>!document.querySelector('.doc-item[data-kind=doc]'));
 assert.deepEqual(errors,[]);console.log('Word 双格式、搜索、标签分区、布局记忆、备份恢复与删除通过');
} catch(e){console.error(e);process.exitCode=1}finally{await b?.close();server.close()}
});
