/* ==========================================================
   pdf-view.js — 论文 PDF 阅读
   - PDF.js 连续滚动渲染（IntersectionObserver 懒加载）
   - 适宽缩放 ±、页码指示、阅读位置记忆
   - 暗色反色滤镜（黑主题自动开启，可手动切换）
   ========================================================== */

const PdfView = (() => {
  let pdf = null, doc = null, cont = null;
  let pageEls = [], aspect = 1, baseW = 612, zoom = 1;
  let io = null, cur = 0, saveT = 0, invertOverride = null, resizeT = 0;

  function available() { return !!window.pdfjsLib; }

  function el() { return cont || (cont = document.getElementById('pdf-container')); }

  function scale() { return (el().clientWidth - 16) / baseW * zoom; }

  async function open(d) {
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
      entries.forEach(en => { if (en.isIntersecting) render(+en.target.dataset.page); });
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
    const h = w * aspect;
    pageEls.forEach(p => {
      p.style.width = w + 'px';
      p.style.height = h + 'px';
      p.dataset.rendered = '';
      p.innerHTML = '';
    });
  }

  async function render(i) {
    const ph = pageEls[i - 1];
    if (!pdf || !ph || ph.dataset.rendered) return;
    ph.dataset.rendered = '1';
    try {
      const page = await pdf.getPage(i);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const vp = page.getViewport({ scale: scale() * dpr });
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.floor(vp.width));
      cv.height = Math.max(1, Math.floor(vp.height));
      ph.appendChild(cv);
      await page.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp }).promise;
    } catch (e) { ph.dataset.rendered = ''; }
  }

  function setZoom(z) {
    const old = zoom;
    zoom = Math.min(3, Math.max(0.5, z));
    if (zoom === old && pageEls.length && pageEls[0].firstChild) { updateLabel(); return; }
    layout();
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
    if (ph) scrollTo(0, ph.offsetTop - 66);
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

  const lineCache = new WeakMap();
  async function lineDelta(y, dir) {
    const source = pdf;
    const s = Settings.get();
    const step = dir * s.fontSize * s.lineHeight;
    const start = pageAt(y);
    for (let i = start; source && pageEls[i]; i += dir) {
      const ph = pageEls[i];
      if (!lineCache.has(ph)) {
        try {
          const page = await source.getPage(i + 1);
          const vp = page.getViewport({ scale: 1 });
          const text = await page.getTextContent();
          const centers = text.items.filter(t => t.str?.trim()).map(t => {
            const m = pdfjsLib.Util.transform(vp.transform, t.transform);
            return (m[5] - Math.hypot(m[2], m[3]) * 0.35) / vp.width;
          }).sort((a, b) => a - b);
          lineCache.set(ph, centers);
        } catch { return step; }
      }
      if (pdf !== source) return 0;
      const r = ph.getBoundingClientRect();
      const centers = lineCache.get(ph);
      // 扫描页没有可提取的文字，按设置行高移动。
      if (!centers.length) return step;
      for (let k = dir > 0 ? 0 : centers.length - 1; k >= 0 && k < centers.length; k += dir) {
        const delta = r.top + centers[k] * r.width * zoom - y;
        if (dir * delta > 3) return Math.round(delta);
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
    open, close, available, lineDelta, jump, source: () => pdf,
    zoomIn: () => setZoom(zoom + 0.25),
    zoomOut: () => setZoom(zoom - 0.25),
    toggleInvert, syncDark, curPage: () => cur
  };
})();
