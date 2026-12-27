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
 const id=await p.evaluate(()=>__app.importData('阅读验收','md','# 样例\n\n'+'正文\n\n'.repeat(36)+'Bionic **Testing** 测试[1].\n\n'+'段落\n\n'.repeat(32)));
 await click('#btn-outline');await click('[data-tool=find]');
 await p.fill('#tool-body input','bionic testing');await click('#tool-body .action');
 await click('.entry button');await p.waitForTimeout(300);
 assert(await p.evaluate(()=>scrollY>200));
 await click('#btn-outline');await click('[data-tool=marks]');await p.fill('#tool-body input','测试位置');
 await click('#tool-body .action');await p.waitForSelector('#tool-body .entry');
 assert.equal(await p.evaluate(async id=>(await Store.get(id)).marks[0].label,id),'测试位置');
 await click('#tool-body .entry button');await click('#btn-back');await click('#history');
 await p.waitForFunction(()=>document.querySelectorAll('.doc-item').length===1);
 await click('#history');await p.evaluate(id=>__app.openDocById(id),id);
 await click('#btn-outline');await click('[data-tool=marks]');await click('#tool-body .entry button');
 console.log('搜索、书签、历史通过');
 await p.waitForTimeout(300);
 await p.evaluate(()=>{
   const el=[...document.querySelectorAll('#md-content p')].find(n=>n.textContent.includes('Bionic'));
   const r=document.createRange();r.selectNodeContents(el);
   getSelection().removeAllRanges();getSelection().addRange(r);
 });
 await click('#annotate');await p.fill('#tool-body textarea','验收批注');await click('#tool-body .action');
 await p.waitForSelector('.note-text');
 assert(await p.evaluate(()=>CSS.highlights.get('reader-notes').size===1));
 const dl=p.waitForEvent('download');await click('#tool-body .action');
 const md=fs.readFileSync(await (await dl).path(),'utf8');
 assert(md.includes('验收批注')&&md.includes('Bionic Testing'));
 await click('#tool-body .entry button');await p.waitForTimeout(300);
 console.log('划线批注和导出通过');
 await click('#btn-back');
 const pdf=await b.newPage();await pdf.setContent('<div style="font:20px/40px Arial">'+('<div>alpha beta<span style="float:right">right text</span></div>'.repeat(100))+'</div>');
 const bytes=await pdf.pdf();await pdf.close();
 await p.evaluate(a=>__app.importData('论文','pdf',new Uint8Array(a).buffer),Array.from(bytes));
 await click('#btn-outline');await p.fill('#tool-body input','alpha');await click('#tool-body .action');
 await p.waitForFunction(()=>document.querySelector('#tool-body p').textContent.includes('找到'));
 assert(await p.locator('#tool-body .entry').count()>10);
 await p.locator('#tool-body .entry button').last().click();
 assert(await p.evaluate(()=>scrollY>0));
 await p.evaluate(()=>Settings.set({focus:true,focusMode:'fixed'}));
 await click('#btn-outline');await click('.columns-button');
 await p.waitForFunction(()=>document.querySelector('.pdf-page:has(canvas + canvas)'));
 const dims=await p.evaluate(()=>{
   const ph=[...document.querySelectorAll('.pdf-page')].find(n=>n.querySelectorAll('canvas').length===2&&n.readerLines?.length);
   const r=ph.getBoundingClientRect();
   const y=r.top+ph.readerLines[0].y*r.width;
   scrollBy(0,y-innerHeight*.45);
   return [r.height/r.width,ph.readerLines.length];
 });
 assert(dims[0]>4&&dims[1]>0);
 assert(await p.evaluate(()=>[...document.querySelectorAll('.pdf-page')].some(ph=>ph.readerLines?.some(l=>l.y>ph.clientHeight/ph.clientWidth/2))));
 await p.waitForTimeout(300);
 assert(await p.evaluate(()=>PdfView.focusRect(innerHeight*.45,1)?.height>0));
 await click('#btn-outline');await click('.columns-button');
 await click('#btn-zoom-in');await p.waitForTimeout(240);
 assert(await p.evaluate(()=>[...document.querySelectorAll('.pdf-page canvas')].some(c=>c.clientWidth>c.parentElement.clientWidth)));
 await click('#btn-zoom-out');
 console.log('PDF 双栏、放大与文字吸附通过',dims);
 await p.setViewportSize({width:360,height:800});
 assert(await p.evaluate(()=>document.querySelector('#btn-settings').getBoundingClientRect().right<=innerWidth));
 await click('#btn-back');
 assert.deepEqual(errors,[]);
 console.log('PDF 搜索与手机布局通过');
} catch(e){console.error(e);process.exitCode=1}finally{await b?.close();server.close()}
});
