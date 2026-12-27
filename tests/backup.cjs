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
 const pdf=await b.newPage();await pdf.setContent('DocReader PDF backup');const bytes=await pdf.pdf();await pdf.close();
 await p.evaluate(async data=>{
  Settings.set({theme:'sepia',fontSize:21,focus:true});
  for(const [id,type] of [['a','txt'],['b','md'],['c','pdf']]){
   let doc={id,type,columns:true,notes:[{quote:'中文',body:'测试',start:0,page:0,time:42,y:0}],marks:[{y:42,offset:0,label:'书签',page:0}],title:id==='c'?'论文':'同名',size:200,addedAt:Date.now(),lastOpened:0};
   if(type==='pdf')doc.data=Uint8Array.from(data).buffer;
   else doc.content='中文 '+id+'🌻'.repeat(130000);
   localStorage.setItem(Pace.key(id),"42123");await Store.put(doc);Store.setPos(id,{progress:.45,scrollY:800});
  }
  await __app.refreshLibrary();
 },Array.from(bytes));
 await p.click('#backup-open');
 const event=p.waitForEvent('download');await p.click('#backup-save');
 const buf=fs.readFileSync(await (await event).path());
 console.log('备份字节',buf.length);
 await p.evaluate(()=>{window.chunks=[];window.Capacitor.Plugins.LibraryExport={async begin(){},async append({chunk}){chunks.push(chunk)},async finish(){window.done=true}}});
 await p.click('#backup-save');await p.waitForFunction(()=>window.done);
 const saved=Buffer.concat((await p.evaluate(()=>chunks)).map(s=>Buffer.from(s,'base64')));
 assert(saved.subarray(saved.readUInt32BE()+36).equals(buf.subarray(buf.readUInt32BE()+36)));
 const q=await b.newPage({viewport:{width:360,height:800},hasTouch:true,isMobile:true});
 q.on('pageerror',e=>console.log('错误',e));q.setDefaultTimeout(4500);
 await q.goto(p.url());await q.waitForFunction(()=>window.__app);
 await q.evaluate(async()=>{await Store.put({id:'a',title:'同名',type:'txt',content:'原内容',size:9,addedAt:Date.now(),lastOpened:0});Store.setPos('a',{progress:.7});await __app.refreshLibrary()});
 await q.click('#backup-open');
 const choose=async buffer=>{await q.setInputFiles('#backup-file',{name:'测试.drbackup',mimeType:'application/octet-stream',buffer});await q.waitForFunction(()=>!document.querySelector('#backup-close').disabled);console.log(await q.textContent('#backup-status'))};
 const bad=Buffer.from(buf);bad[bad.length-1]^=1;await choose(bad);
 assert(await q.isHidden('#backup-preview'));assert.equal(await q.evaluate(async()=>(await Store.list()).length),2);
 await choose(saved);await q.waitForSelector('#backup-apply');console.log(await q.textContent('#backup-summary'));
 await q.check('#backup-prefs');
 await q.evaluate(()=>{window.orig=Store.addBatch;Store.addBatch=async()=>{throw Error('模拟失败')}});
 await q.click('#backup-apply');assert(await q.evaluate(()=>Store.pos('b')===null&&Settings.get().theme==='light'));
 await q.evaluate(()=>Store.addBatch=window.orig);
 await q.click('#backup-apply');await q.waitForSelector('#backup-save');
 const check=await q.evaluate(async()=>{const docs=await Store.list();return [docs.length,Settings.get().fontSize,Settings.get().theme,(await Store.get('a')).content,Store.pos('a').progress,Store.pos('b').scrollY,Array.from(new Uint8Array((await Store.get('c')).data)),docs.find(d=>d.type==='txt'&&d.id!=='a').content.length]});
 assert.equal(await q.evaluate(async()=>(await Store.get('b')).marks[0].label),'书签');
 assert.equal(await q.evaluate(async()=>(await Store.get('b')).notes[0].body),'测试');
 assert.equal(await q.evaluate(async()=>(await Store.get('c')).columns),true);
 assert.equal(await q.evaluate(()=>Pace.total('b')),42123);
 assert(Buffer.from(check[6]).equals(bytes));check[6]=true;console.log(check);assert.deepEqual(check,[5,21,'sepia','原内容',.7,800,true,260004]);
 await choose(buf);assert((await q.textContent('#backup-summary')).includes('新增 0 份'));
 await q.click('#backup-apply');await q.waitForSelector('#backup-save');await q.reload();await q.waitForFunction(()=>window.__app);
 assert.equal(await q.evaluate(async()=>(await Store.list()).length),5);assert.equal(await q.evaluate(()=>Settings.get().theme),'sepia');

 // 构造早期版本同格式清单，移除新字段并重新计算摘要，检验旧备份兼容性。
 const prefix=buf.readUInt32BE(0)+36;
 const meta=JSON.parse(buf.subarray(36,prefix).toString('utf8'));
 delete meta.settings.speed;
 for(const item of meta.items){
   for(const k of ['notes','marks','columns','readMs'])delete item[k];
   item.id='legacy-'+item.id;item.title='旧版-'+item.title;
 }
 const header=Buffer.from(JSON.stringify(meta));
 const size=Buffer.alloc(4);size.writeUInt32BE(header.length);
 const legacy=Buffer.concat([size,require('node:crypto').createHash('sha256').update(header).digest(),header,buf.subarray(prefix)]);
 await q.click('#backup-open');await choose(legacy);await q.check('#backup-prefs');await q.click('#backup-apply');
 await q.waitForSelector('#backup-save');
 assert.equal(await q.evaluate(()=>Store.pos('legacy-b').scrollY),800);
 assert.equal(await q.evaluate(()=>Settings.get().speed),36);
 console.log('旧版清单恢复通过');
 console.log('备份测试通过');
} catch(e){console.error(e);process.exitCode=1}finally{await b?.close();server.close()}
});
