/* ==========================================================
   app.js — 主控：书库 / 导入 / 阅读视图 / 设置联动 / 进度记忆
   ========================================================== */

const App = (() => {
  const $ = id => document.getElementById(id);
  const THEMES = ['light', 'sepia', 'dark'];
  const NUM_KEYS = new Set(['bionicStrength', 'focusBandLines', 'focusDim', 'fixedBandPos', 'lineHeight', 'contentWidth', 'fontSize']);

  let view = 'library';
  let current = null;
  let currentText = '';
  let saveT = 0, toastT = 0, scrollT = 0;
  let outlineItems = [];

  const els = {};

  function currentView() { return view; }
  function escHtml(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  /* ---------- 视图切换 ---------- */
  function show(v) {
    view = v;
    els.lib.hidden = v !== 'library';
    els.reader.hidden = v !== 'reader';
    els.pdf.hidden = v !== 'pdf';
    els.topbar.hidden = v === 'library';
    const isMd = v === 'reader';
    $('btn-outline').hidden = false;
    $('btn-bionic').hidden = !isMd;
    const isPdf = v === 'pdf';
    $('btn-zoom-out').hidden = !isPdf;
    $('btn-zoom-in').hidden = !isPdf;
    $('btn-pdf-invert').hidden = !isPdf;
    $('pdf-page-label').hidden = !isPdf;
    Focus.refresh();
    Paging.sync();
  }

  /* ---------- 设置应用 ---------- */
  function onSettings(key) {
    Paging.invalidate();
    const s = Settings.get();
    const root = document.documentElement;
    root.style.setProperty('--fs', s.fontSize + 'px');
    root.style.setProperty('--lh', s.lineHeight);
    root.style.setProperty('--cw', s.contentWidth + 'px');
    document.documentElement.dataset.theme = s.theme;
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    $('meta-theme').setAttribute('content', bg || '#fafafa');

    if (key === 'theme') PdfView.syncDark();
    if ((key === 'bionic' || key === 'bionicStrength') && current && current.type !== 'pdf' && view === 'reader') rerender();
    syncButtons(); syncSheet();
    Focus.refresh();
    Paging.sync();
  }
  function syncButtons() {
    const s = Settings.get();
    $('btn-bionic').classList.toggle('on', !!s.bionic);
    $('btn-focus').classList.toggle('on', !!s.focus);
  }

  /* ---------- Markdown / TXT 渲染 ---------- */
  function renderArticle() {
    const dual = document.getElementById('reader-dual');
    if (current?.type === 'epub') {
      dual.classList.remove('txt-mode');
      els.content.innerHTML = currentText;
    } else if (current && current.type === 'txt') {
      dual.classList.add('txt-mode');
      els.content.innerHTML = currentText.split(/\n{2,}/).map(p => '<p>' + escHtml(p) + '</p>').join('');
    } else {
      dual.classList.remove('txt-mode');
      els.content.innerHTML = MD.render(currentText);
    }
    MD.postprocess(els.content);
    if (Settings.get().bionic) MD.bionicize(els.content, Settings.get().bionicStrength);
    buildOutline();
    Paging.invalidate();
    Paging.sync();
    Focus.realign();
    ReadingTools.redraw();
  }
  function rerender() {
    const y = scrollY;
    renderArticle();
    requestAnimationFrame(() => scrollTo(0, y));
  }
  function buildOutline() {
    outlineItems = [];
    els.content.querySelectorAll('h1,h2,h3,h4').forEach(h => {
      outlineItems.push({ level: +h.tagName[1], text: h.textContent, id: h.id });
    });
  }

  /* ---------- 打开文档 ---------- */
  let opening = 0;
  async function openDoc(id, parsed) {
    const token=++opening;
    const d = await Store.get(id);
    if (!d) return;
    let text = d.content || '';
    if (d.type === 'epub') {
      try { text = parsed || await Epub.parse(d.data); }
      catch { toast('无法读取该 EPUB，请检查文件和系统 WebView');return; }
    }
    if (token !== opening) return;
    current = d;
    currentText = text;
    Pace.begin(d);
    d.lastOpened = Date.now();
    Store.put(d);
    if (d.type === 'pdf') {
      show('pdf');
      els.title.textContent = d.title;
      await PdfView.open(d);
    } else {
      show('reader');
      els.title.textContent = d.title;
      renderArticle();
      const pos = Store.pos(d.id);
      requestAnimationFrame(() => {
        scrollTo(0, pos && pos.scrollY ? pos.scrollY : 0);
        updProgress();
      });
    }
  }

  function closeDoc() {
    opening++; Pace.end();
    if (saveT && current && view === 'reader') savePosition();
    clearTimeout(saveT); saveT = 0;
    if (view === 'pdf') PdfView.close();
    ReadingTools.clear();
    current = null; currentText = '';
    show('library');
    scrollTo(0, 0);
    refreshLibrary();
  }

  /* ---------- 进度（Markdown/TXT） ---------- */
  function updProgress() {
    if (!current || current.type === 'pdf') return;
    const max = document.documentElement.scrollHeight - innerHeight;
    const frac = max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
    els.progressBar.style.transform = 'scaleX(' + frac + ')';
  }
  function savePosition() {
    const max = document.documentElement.scrollHeight - innerHeight;
    const progress = max > 0 ? Math.min(1, scrollY / max) : 0;
    Store.setPos(current.id, { progress, scrollY });
  }
  window.addEventListener('scroll', () => {
    if (view !== 'reader') return;
    updProgress();
    if (current && current.type !== 'pdf' && !saveT) {
      saveT = setTimeout(() => {
        saveT = 0;
        if (current && view === 'reader') savePosition();
      }, 800);
    }
  }, { passive: true });

  /* ---------- 书库 ---------- */
  let recent = false;
  async function refreshLibrary() {
    let docs = await Store.list();
    $('read-total').textContent = '累计阅读 ' + Pace.label(docs.reduce((sum,d)=>sum+Pace.total(d.id),0));
    if (recent) docs = docs.filter(d => d.lastOpened).sort((a,b) => b.lastOpened - a.lastOpened);
    $('history').textContent = recent ? '全部文档' : '最近阅读';
    $('book-count').textContent = '共 ' + docs.length + ' 份文档';
    els.list.innerHTML = '';
    docs.forEach(d => {
      const pos = Store.pos(d.id) || {};
      const pct = Math.round((pos.progress || 0) * 100);
      const item = document.createElement('div');
      item.className = 'doc-item';
      item.innerHTML = `
        <div class="doc-main">
          <div class="doc-title">${escHtml(d.title)}</div>
          <div class="doc-meta">
            <span class="badge ${d.type}">${d.type.toUpperCase()}</span>
            <span>${fmtSize(d.size)}</span>
            ${Pace.total(d.id)>0?'<span>阅读 '+Pace.label(Pace.total(d.id))+'</span>':''}
            <span>${fmtRel(d.lastOpened || d.addedAt)}</span>
            ${pct > 0 ? `<span class="prog"><i style="width:${pct}%"></i></span><span>读到 ${pct}%</span>` : '<span>未读</span>'}
          </div>
        </div>
        <button class="del-btn" type="button" title="删除">
          <svg viewBox="0 0 24 24" width="17" height="17"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m-9 0 1 13h8l1-13M10 11v6m4-6v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>`;
      item.querySelector('.del-btn').addEventListener('click', async e => {
        e.stopPropagation();
        if (confirm(`删除《${d.title}》？`)) {
          await Store.del(d.id);
          Store.clearPos(d.id);
          localStorage.removeItem(Pace.key(d.id));
          refreshLibrary();
          toast('已删除');
        }
      });
      item.addEventListener('click', () => openDoc(d.id));
      els.list.appendChild(item);
    });
    els.empty.hidden = docs.length > 0 || recent;
    if (recent && !docs.length) els.list.textContent = '暂无阅读记录';
  }

  /* ---------- 导入 ---------- */
  async function importFiles(files) {
    let last = null, parsed = null;
    for (const f of files) {
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      const title = f.name.replace(/\.[^.]+$/, '') || f.name;
      let type = null;
      if (['md', 'markdown'].includes(ext)) type = 'md';
      else if (ext === 'txt') type = 'txt';
      else if (ext === 'pdf' || ext === 'epub') type = ext;
      if (!type) { toast('暂不支持该格式：' + f.name); continue; }
      if (type === 'pdf' && !window.pdfjsLib) { toast('PDF 组件未加载，暂无法打开 PDF'); continue; }
      const doc = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        title, type, size: f.size,
        addedAt: Date.now(), lastOpened: 0
      };
      let candidate = null;
      if (type === 'epub') {
        try {
          doc.data = await f.arrayBuffer();
          candidate = await Epub.parse(doc.data);
        } catch (e) { toast(e.message?.includes('WebView')?e.message:'EPUB 损坏、过大或受保护'); continue; }
      } else if (type === 'pdf') doc.data = await f.arrayBuffer();
      else doc.content = decodeText(await f.arrayBuffer());
      try { await Store.put(doc); }
      catch { toast('无法保存文档，请检查可用空间'); continue; }
      last = doc; parsed = candidate;
    }
    await refreshLibrary();
    if (last) { toast('已导入：' + last.title); openDoc(last.id,parsed); }
  }

  async function importData(name, type, payload) {
    const doc = {
      id: 'test' + Date.now().toString(36),
      title: name, type, size: payload.length || payload.byteLength,
      addedAt: Date.now(), lastOpened: 0
    };
    if (type === 'pdf' || type === 'epub') doc.data = payload; else doc.content = payload;
    await Store.put(doc);
    await refreshLibrary();
    await openDoc(doc.id);
    return doc.id;
  }

  function decodeText(buf) {
    let text = new TextDecoder('utf-8').decode(buf);
    const bad = (text.match(/\uFFFD/g) || []).length;
    if (bad > Math.max(2, text.length * 0.002)) {
      try { text = new TextDecoder('gbk').decode(buf); } catch (e) {}
    }
    return text;
  }

  /* ---------- 目录面板 ---------- */
  function openOutline() {
    const box = $('outline-list');
    box.innerHTML = outlineItems.length
      ? outlineItems.map(o =>
        `<button class="out-item lvl-${o.level}" data-id="${o.id}" type="button">${escHtml(o.text)}</button>`).join('')
      : '<div class="out-empty">本文档没有标题结构</div>';
    ReadingTools.show(view === 'pdf' ? 'find' : 'outline');
    openSheet('sheet-outline');
  }

  /* ---------- 面板 ---------- */
  function openSheet(id) {
    Pace.stop();
    $('sheet-mask').classList.add('open');
    $(id).classList.add('open');
    Paging.sync();
  }
  function closeSheets() {
    ReadingTools.cancel();
    $('sheet-mask').classList.remove('open');
    Paging.sync();
    ['sheet-settings', 'sheet-outline'].forEach(s => $(s).classList.remove('open'));
  }

  /* ---------- 设置面板控件绑定 ---------- */
  function bindSheet() {
    document.querySelectorAll('.seg[data-key]').forEach(seg => {
      seg.addEventListener('click', e => {
        const b = e.target.closest('button[data-val]');
        if (!b) return;
        const key = seg.dataset.key;
        let v = b.dataset.val;
        if (NUM_KEYS.has(key)) v = parseFloat(v);
        Settings.set({ [key]: v });
      });
    });
    document.querySelectorAll('.switch[data-key]').forEach(sw => {
      sw.addEventListener('change', () => Settings.set({ [sw.dataset.key]: sw.checked }));
    });
    document.querySelectorAll('input[type=range][data-key]').forEach(r => {
      r.addEventListener('input', () => Settings.set({ [r.dataset.key]: parseFloat(r.value) }));
    });
    document.querySelectorAll('.stepper button').forEach(b => {
      b.addEventListener('click', () => {
        const s = Settings.get();
        Settings.set({ fontSize: Math.min(28, Math.max(14, s.fontSize + (+b.dataset.step))) });
      });
    });
  }
  function syncSheet() {
    const s = Settings.get();
    document.querySelectorAll('.seg[data-key]').forEach(seg => {
      const cur = String(s[seg.dataset.key]);
      seg.querySelectorAll('button[data-val]').forEach(b => b.classList.toggle('on', b.dataset.val === cur));
    });
    document.querySelectorAll('.switch[data-key]').forEach(sw => { sw.checked = !!s[sw.dataset.key]; });
    document.querySelectorAll('input[type=range][data-key]').forEach(r => { r.value = s[r.dataset.key]; });
    $('v-fontSize').textContent = s.fontSize + 'px';
    $('v-lineHeight').textContent = s.lineHeight.toFixed(2);
    $('v-contentWidth').textContent = s.contentWidth + 'px';
    $('v-focusDim').textContent = Math.round(s.focusDim * 100) + '%';
    $('v-fixedBandPos').textContent = Math.round(s.fixedBandPos * 100) + '%';
  }

  /* ---------- 杂项 ---------- */
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { t.hidden = true; }, 2200);
  }
  function fmtSize(b) {
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(0) + ' KB';
    return (b / 1048576).toFixed(1) + ' MB';
  }
  function fmtRel(ts) {
    const d = Date.now() - ts;
    if (d < 60e3) return '刚刚';
    if (d < 3600e3) return Math.floor(d / 60e3) + ' 分钟前';
    if (d < 86400e3) return Math.floor(d / 3600e3) + ' 小时前';
    return Math.floor(d / 86400e3) + ' 天前';
  }

  /* ---------- 内置指南 ---------- */
  const GUIDE = [
    '# 文档阅读器 · 使用指南',
    '',
    '这是一份内置指南，同时也是**效果演示**——注意看下面英文段落的单词前几个字母是加粗的，这就是「仿生阅读（Bionic Reading）」。中英混排时它只处理英文，不影响中文。',
    '',
    '## 它能做什么',
    '',
    '| 功能 | 说明 | 适用 |',
    '| --- | --- | --- |',
    '| 仿生阅读 | 英文单词前部字母加粗，引导视线扫读 | Markdown / TXT |',
    '| 行聚焦 | 指针/手指所在行保持清晰，其余淡化或模糊 | 全部文档 |',
    '| 三种主题 | 白底黑字 / 米黄护眼 / 黑底白字 | 全部文档（PDF 自动反色） |',
    '| 进度记忆 | 退出再进，自动回到上次位置 | 全部文档 |',
    '| 目录导航 | 按 Markdown 标题生成大纲 | Markdown |',
    '',
    '## 怎么用',
    '',
    '1. 在书库页点「导入」，选择 `.epub` / `.md` / `.txt` / `.pdf` 文件（支持多选、支持拖拽）。',
    '2. 阅读页顶部按钮：**目录、仿生 B、行聚焦、主题切换、设置**。',
    '3. 行聚焦的三种玩法：',
    '   - **电脑（默认）**：鼠标指到哪一行，哪一行清晰；',
    '   - **手机·固定带（默认）**：屏幕上有一条清晰带，上下滚动时文字从带中流过；',
    '   - **手机·拖动**：在设置里把「聚焦交互」改为「拖动」，用屏幕右缘的细条上下拖，或直接点按正文任意位置。',
    '4. 行聚焦的「聚焦效果」三选一：**淡化**（周围变淡）、**模糊**（周围变糊）、**只加粗**（只加深当前行，周围完全不动）；清晰带宽度 1/2/3 三档，实际高度约为档位 × 1.5 行。',
    '5. 顶部「B」按钮一键开关仿生阅读；强度在设置里可调（轻/标准/强）。',
    '',
    '## 阅读工具',
    '',
    '- 轻点顶部三横线，在目录、搜索、书签、笔记和自动滚动之间切换。',
    '- 长按选中文字后可以划线、添加批注。在笔记中可导出 Markdown。',
    '- 阅读双栏论文时，打开搜索面板，点「拆分双栏」按先左后右顺序阅读。',
    '- 音量减向下，音量加向上。聚焦时逐行移动，普通模式保留 15% 上下文。',
    '- 自动滚动时轻触屏幕暂停。书库显示阅读时长，卸载前请先导出备份。',
    '',
    '## 英文效果演示（开启仿生阅读后观察）',
    '',
    'Bionic Reading revises texts so that the most concise parts of words are highlighted, guiding the eye over the text while the brain completes the rest intuitively. It was invented by Swiss typographic designer Renato Casutt. Scientific studies on reading speed are mixed, so treat it as a personal reading preference rather than a proven accelerator.',
    '',
    '## 渲染演示',
    '',
    '```python',
    'def fixation(word, ratio=0.4):',
    '    n = max(1, round(len(word) * ratio))',
    '    return word[:n]  # 代码块不做加粗处理',
    '```',
    '',
    '> 提示：设置里的「淡化深度」「聚焦行数」可实时调整，找到你眼睛最舒服的组合。',
    '',
    '## 数据与隐私',
    '',
    '- 所有文档只保存在**这台设备的浏览器本地存储**（IndexedDB），不会上传；',
    '- 清理应用数据或卸载会清空书库，请先导出备份并确认能读取。'
  ].join('\n');

  async function seedGuide() {
    if (localStorage.getItem('dr.seeded')) return;
    localStorage.setItem('dr.seeded', '1');
    const docs = await Store.list();
    if (docs.length) return;
    await Store.put({
      id: 'guide', title: '使用指南与效果演示', type: 'md',
      size: GUIDE.length, addedAt: Date.now(), lastOpened: 0, content: GUIDE
    });
  }

  /* ---------- 初始化 ---------- */
  async function init() {
    els.lib = $('view-library'); els.reader = $('view-reader'); els.pdf = $('view-pdf');
    els.topbar = $('topbar'); els.title = $('topbar-title'); els.content = $('md-content');
    els.list = $('doc-list'); els.empty = $('empty-state');
    els.input = $('file-input'); els.progressBar = document.querySelector('#progress-bar > i');

    await Store.open();
    await seedGuide();

    // 顶部按钮
    $('btn-import').addEventListener('click', () => els.input.click());
    els.input.addEventListener('change', () => {
      if (els.input.files.length) importFiles(Array.from(els.input.files));
      els.input.value = '';
    });
    $('btn-back').addEventListener('click', closeDoc);
    $('btn-theme').addEventListener('click', () => {
      const i = THEMES.indexOf(Settings.get().theme);
      Settings.set({ theme: THEMES[(i + 1) % THEMES.length] });
    });
    $('btn-bionic').addEventListener('click', () => Settings.set({ bionic: !Settings.get().bionic }));
    $('btn-focus').addEventListener('click', () => Settings.set({ focus: !Settings.get().focus }));
    $('btn-outline').addEventListener('click', openOutline);
    $('btn-settings').addEventListener('click', () => openSheet('sheet-settings'));
    $('btn-zoom-in').addEventListener('click', PdfView.zoomIn);
    $('btn-zoom-out').addEventListener('click', PdfView.zoomOut);
    $('btn-pdf-invert').addEventListener('click', PdfView.toggleInvert);
    $('sheet-mask').addEventListener('click', closeSheets);
    $('outline-list').addEventListener('click', e => {
      const b = e.target.closest('.out-item');
      if (!b) return;
      closeSheets();
      const el = document.getElementById(b.dataset.id);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    bindSheet();

    // 拖拽导入
    window.addEventListener('dragover', e => e.preventDefault());
    window.addEventListener('drop', e => {
      e.preventDefault();
      if ($('backup-panel').open) return;
      if (e.dataTransfer && e.dataTransfer.files.length) importFiles(Array.from(e.dataTransfer.files));
    });

    // 桌面快捷键
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') { closeSheets(); return; }
      if ($('sheet-mask').classList.contains('open') || view !== 'reader' || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'b') Settings.set({ bionic: !Settings.get().bionic });
      if (e.key === 'f') Settings.set({ focus: !Settings.get().focus });
      if (e.key === 't') {
        const i = THEMES.indexOf(Settings.get().theme);
        Settings.set({ theme: THEMES[(i + 1) % THEMES.length] });
      }
    });

    $('history').onclick = () => { recent = !recent; refreshLibrary(); };
    ReadingTools.init(() => current, closeSheets, toast);
    Backup.init(refreshLibrary);
    Pace.init();
    Focus.init();
    Paging.init();
    onSettings('init');
    await refreshLibrary();
    show('library');

    // 测试钩子（自动化验证用）
    window.__app = { openDocById: openDoc, importData, settings: Settings, refreshLibrary, view: currentView, toast };
  }

  return { init, onSettings, currentView };
})();

// 挂到 window，供 storage.js 联动与自动化验证使用
window.App = App;

document.addEventListener('DOMContentLoaded', () => App.init());
