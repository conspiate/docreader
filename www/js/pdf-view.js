/* ==========================================================
   pdf-view.js — 论文 PDF 阅读
   - PDF.js 连续滚动渲染（IntersectionObserver 懒加载）
   - 适宽缩放 ±、页码指示、阅读位置记忆
   - 暗色反色滤镜（黑主题自动开启，可手动切换）
   ========================================================== */

const PdfView = (() => {
  let columns = false, revision = 0;
  let pdf = null, doc = null, cont = null;
  let pageEls = [], aspect = 1, baseW = 612, zoom = 1;
  let io = null, cur = 0, saveT = 0, invertOverride = null, resizeT = 0;

  function available() { return !!window.pdfjsLib; }

  function el() { return cont || (cont = document.getElementById('pdf-container')); }



  async function open(d) {
    columns = !!d.columns;
    doc = d; invertOverride = null; zoom = 1; cur = 0;
    const c = el();
    c.innerHTML = ''; pageEls = [];

    if (!available()) {
      c.innerHTML = '<p class="pdf-missing">PDF 组件未加载，无法打开此文件</p>';
      return;
    }
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'js/lib/pdfjs/pdf.worker.min.js';

    try {
      const data = d.data instanceof ArrayBuffer ? d.data.slice(0) : d.data;
      pdf = await window.pdfjsLib.getDocument({
        data,
        cMapUrl: 'js/lib/pdfjs/cmaps/', cMapPacked: true,
        standardFontDataUrl: 'js/lib/pdfjs/standard_fonts/'
      }).promise;
    } catch (err) {
      c.innerHTML = '<p class="pdf-missing">无法打开该 PDF：' + esc(String(err && err.message || err)) + '</p>';
      return;
    }

    const p1 = await pdf.getPage(1);
    const vp1 = p1.getViewport({ scale: 1 });
    baseW = vp1.width; aspect = vp1.height / vp1.width;

    for (let i = 1; i <= pdf.numPages; i++) {
      const ph = document.createElement('div');
      ph.className = 'pdf-page';
      ph.dataset.page = i;
      c.appendChild(ph);
      pageEls.push(ph);
    }
    layout();

    io = new IntersectionObserver(entries => {
      entries.forEach(en => {
        const ph=en.target;
        if(en.isIntersecting)render(+ph.dataset.page);
        else if(ph.children.length){ph.ticket++;ph.replaceChildren();ph.dataset.rendered='';}
      });
    }, { rootMargin: '1000px 0px' });
    pageEls.forEach(p => io.observe(p));

    applyInvert();

    const pos = Store.pos(d.id) || {};
    if (pos.pdfPage && pos.pdfPage > 1 && !pos.pdfScroll) jump(pos.pdfPage);
    else if (pos.pdfScroll) requestAnimationFrame(() => scrollTo(0, pos.pdfScroll));
    updateLabel();
  }

  function layout() {
    const w = Math.max(200, el().clientWidth - 16);
    revision++;
    const h = w * aspect * zoom * (columns ? 2 / 0.52 : 1);
    pageEls.forEach(p => {
      p.style.width = w + 'px';
      p.style.height = h + 'px';
      p.dataset.rendered = '';
      p.innerHTML = '';
    });
  }

  // 将页面坐标统一换算为相对于页宽的比例。双栏模式把同一页分成左右两幅。
  const lineCache = new WeakMap();
  async function linesFor(ph){
    if(!ph || !pdf)return [];
    if(!lineCache.has(ph)){
      const split=columns;
      const task=pdf.getPage(+ph.dataset.page).then(async page=>{
        const vp=page.getViewport({scale:1});
        const text=await page.getTextContent(), lines=[];
        for(const item of text.items){
          if(!item.str?.trim())continue;
          const m=pdfjsLib.Util.transform(vp.transform,item.transform);
          const height=Math.hypot(m[2],m[3]);
          const right=split && m[4]>=vp.width*.5;
          const factor=vp.width*(split ? .52 : 1);
          const y=(m[5]-height*.35+(right?vp.height:0))/factor;
          lines.push({y,h:height/factor});
          if(split&&!right&&m[4]+item.width>vp.width*.55)lines.push({y:y+vp.height/factor,h:height/factor});
        }
        lines.sort((a,b)=>a.y-b.y);
        const merged=[];
        for(const line of lines){
          const last=merged.at(-1);
          if(last && line.y-last.y<Math.max(.002,Math.min(last.h,line.h)*.42)){
            if(line.h>last.h)merged[merged.length-1]=line;
          }else merged.push(line);
        }
        if(pageEls[+ph.dataset.page-1]===ph && split===columns){
          ph.readerLines=merged;
          Focus.realign();
        }
        return merged;
      }).catch(()=>[]);
      lineCache.set(ph,task);
    }
    return lineCache.get(ph);
  }

  function focusRect(y,count){
    const ph=pageEls[pageAt(y)];
    if(!ph)return null;
    if(!ph.readerLines){linesFor(ph);return null;}
    const r=ph.getBoundingClientRect(), unit=r.width*zoom;
    const rows=ph.readerLines;
    let at=-1, gap=Infinity;
    rows.forEach((row,i)=>{
      const d=Math.abs(r.top+row.y*unit-y);
      if(d<gap){gap=d;at=i;}
    });
    if(at<0||gap>Math.max(20,rows[at].h*unit*1.8))return null;
    const first=Math.max(0,at-Math.floor((count-1)/2));
    const a=rows[first],b=rows[Math.min(rows.length-1,first+count-1)];
    const top=r.top+(a.y-a.h*.6)*unit;
    const height=(b.y+b.h*.6-a.y+a.h*.6)*unit;
    return height<innerHeight*.65?{top,height}:null;
  }

  async function render(i) {
    const ph=pageEls[i-1], token=revision;
    if(!pdf||!ph||ph.dataset.rendered)return;
    const ticket=ph.ticket=(ph.ticket||0)+1;
    ph.dataset.rendered='1';
    linesFor(ph);
    try {
      const page=await pdf.getPage(i);
      if(token!==revision||ticket!==ph.ticket||!ph.isConnected)return;
      const unit=page.getViewport({scale:1});
      const width=ph.clientWidth*zoom;
      const scale=width/(unit.width*(columns ? .52 : 1));
      const height=unit.height*scale;
      const dpr=Math.min(2,devicePixelRatio||1,Math.sqrt(7000000/(width*height)));
      const vp=page.getViewport({scale:scale*dpr});
      ph.style.height=Math.ceil(height*(columns?2:1))+'px';
      for(let side=0;side<(columns?2:1);side++){
        if(token!==revision||ticket!==ph.ticket||!ph.isConnected)return;
        const cv=document.createElement('canvas');
        cv.width=Math.max(1,Math.round(width*dpr));
        cv.height=Math.max(1,Math.round(height*dpr));
        cv.style.width=width+'px';cv.style.height=height+'px';
        ph.appendChild(cv);
        await page.render({canvasContext:cv.getContext('2d',{alpha:false}),viewport:vp,
          transform:[1,0,0,1,side?cv.width-vp.width:0,0]}).promise;
      }
    } catch {if(token===revision&&ticket===ph.ticket){ph.replaceChildren();ph.dataset.rendered='';}}
  }

  async function toggleColumns(){
    if(!doc||!pdf)return;
    const target=doc, next=!columns;
    const page=pageAt(innerHeight/2)+1;
    await Store.put({...target,columns:next});
    if(target!==doc)return;
    columns=target.columns=next;
    for(const ph of pageEls){lineCache.delete(ph);delete ph.readerLines;}
    zoom=1;
    layout();jump(page);
    // 切换后仍在观察区内的页面不会重新触发相交事件。
    for(let i=Math.max(1,page-2);i<=Math.min(page+3,pageEls.length);i++)render(i);
    updateLabel();Focus.realign();
  }

  function setZoom(z) {
    const old = zoom;
    const anchor=pageAt(innerHeight/2),oldRect=pageEls[anchor]?.getBoundingClientRect();
    const fraction=oldRect?(innerHeight/2-oldRect.top)/oldRect.height:0;
    zoom = Math.min(3, Math.max(0.5, z));
    if (zoom === old && pageEls.length && pageEls[0].firstChild) { updateLabel(); return; }
    layout();
    if(oldRect){
      const rect=pageEls[anchor].getBoundingClientRect();
      scrollBy(0,rect.top+rect.height*fraction-innerHeight/2);
    }
    const top = scrollY, bottom = scrollY + innerHeight;
    pageEls.forEach((p, i) => {
      const r = p.getBoundingClientRect();
      const yTop = r.top + scrollY, yBot = yTop + r.height;
      if (yBot > top - 400 && yTop < bottom + 400) render(i + 1);
    });
    updateLabel();
  }

  function jump(page) {
    const ph = pageEls[page - 1];
    if (ph) scrollBy(0, ph.getBoundingClientRect().top - 66);
  }

  // 按页面顶部二分查找，滚到长文档末尾时也无需逐页读取布局。
  function pageAt(y) {
    let lo = 0, hi = pageEls.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pageEls[mid].getBoundingClientRect().top <= y) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(0, lo - 1);
  }

  async function lineDelta(y,dir) {
    const token=revision,s=Settings.get(),step=dir*s.fontSize*s.lineHeight;
    for(let i=pageAt(y);pageEls[i];i+=dir){
      const ph=pageEls[i],rows=await linesFor(ph);
      if(revision!==token)return 0;
      if(!rows.length)return step;
      const r=ph.getBoundingClientRect();
      for(let j=dir>0?0:rows.length-1;j>=0&&j<rows.length;j+=dir){
        const delta=r.top+rows[j].y*r.width*zoom-y;
        if(dir*delta>1.5)return Math.round(delta);
      }
    }
    return 0;
  }

  function onScroll() {
    if (!pdf || (window.App && App.currentView && App.currentView() !== 'pdf')) return;
    const found = pageAt(innerHeight / 2) + 1;
    if (cur !== found) {
      cur = found;
      updateLabel();
    }
    if (!saveT) {
      saveT = setTimeout(() => {
        saveT = 0;
        if (doc) Store.setPos(doc.id, { pdfScroll: scrollY, pdfPage: cur, progress: pdf ? cur / pdf.numPages : 0 });
      }, 700);
    }
  }

  function updateLabel() {
    const lb = document.getElementById('pdf-page-label');
    if (lb && pdf) lb.textContent = `${cur || 1} / ${pdf.numPages} · ${Math.round(zoom * 100)}%`;
  }

  function applyInvert() {
    const want = invertOverride !== null ? invertOverride : Settings.get().theme === 'dark';
    el().classList.toggle('pdf-dark', !!want);
  }
  function toggleInvert() {
    invertOverride = !el().classList.contains('pdf-dark');
    applyInvert();
  }
  function syncDark() { if (pdf) applyInvert(); }

  function close() {
    revision++;clearTimeout(resizeT);
    if (saveT && doc && pdf) Store.setPos(doc.id, { pdfScroll: scrollY, pdfPage: cur, progress: cur / pdf.numPages });
    clearTimeout(saveT);
    saveT = 0;
    if (io) { io.disconnect(); io = null; }
    if (pdf) { try { pdf.destroy(); } catch (e) {} }
    pdf = null; doc = null;
    el().innerHTML = '';
    pageEls = [];
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', () => {
    if (!pdf) return;
    clearTimeout(resizeT);
    resizeT = setTimeout(() => {
      layout();
      const top = scrollY, bottom = scrollY + innerHeight;
      pageEls.forEach((p, i) => {
        const r = p.getBoundingClientRect();
        if (r.bottom + scrollY > top - 300 && r.top + scrollY < bottom + 300) render(i + 1);
      });
    }, 250);
  });

  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

  return {
    open, close, available, toggleColumns, focusRect, lineDelta, jump, source: () => pdf,
    zoomIn: () => setZoom(zoom + 0.25),
    zoomOut: () => setZoom(zoom - 0.25),
    toggleInvert, syncDark, curPage: () => cur
  };
})();
