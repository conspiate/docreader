// 实体音量键仅在阅读页且面板关闭时接管。
const Paging = (() => {
  let plugin, enabled = false, lines, generation = 0;
  let pending = Promise.resolve();
  function invalidate() { lines = null; generation++; }

  function init() {
    plugin = window.Capacitor?.Plugins?.ReadingKeys;
    document.getElementById('volume-row').hidden = !plugin;
    window.addEventListener('readerNext', () => enqueue(1));
    window.addEventListener('readerPrevious', () => enqueue(-1));
    window.addEventListener('resize', () => { invalidate(); sync(); });
    document.getElementById('md-content').addEventListener('load', invalidate, true);
    document.fonts?.addEventListener('loadingdone', invalidate);
  }

  function sync() {
    const view = App.currentView(), s = Settings.get();
    const reading = view === 'reader' || view === 'pdf';
    const active = !!plugin && reading &&
      !document.getElementById('sheet-mask').classList.contains('open');
    const next = active && s.volumeKeys;
    if (enabled !== next) {
      enabled = next;
      generation++;
    }
    // 触摸兜底与音量键分别控制。坐标从网页像素转换到安卓视图像素。
    if (plugin) {
      const strip = document.getElementById('band-strip');
      plugin.setEnabled({
        enabled, active,
        top: Math.ceil(toolbar() * devicePixelRatio),
        right: Math.ceil(strip.offsetWidth * devicePixelRatio)
      }).catch(console.error);
    }
    if (!reading) return;
    // 给首尾行留出移动到聚焦带的空间，切换设置时尽量保持当前内容位置。
    const panel = document.getElementById('view-' + view);
    const pad = !!plugin && s.volumeKeys && s.focus;
    let inset = 36;
    if (pad && view === 'reader') {
      const root = document.getElementById('md-content');
      const first = root.querySelector('tr, img, p, h1, h2, h3, h4, h5, h6, li, pre');
      if (first) {
        const range = document.createRange();
        range.selectNodeContents(first);
        const r = first.matches('tr, img') ? first.getBoundingClientRect() : range.getClientRects()[0];
        if (r) inset = r.top + r.height / 2 - document.getElementById('reader-dual').getBoundingClientRect().top;
      }
    }
    const before = pad ? Math.max(0, Focus.anchor() - toolbar() - inset) : 0;
    const after = pad ? innerHeight - Focus.anchor() : 0;
    const old = parseFloat(panel.style.getPropertyValue('--before')) || 0;
    panel.style.setProperty('--before', before + 'px');
    panel.style.setProperty('--after', after + 'px');
    if (old !== before && scrollY > 0) scrollBy(0, before - old);
  }

  function toolbar() { return document.getElementById('topbar').getBoundingClientRect().bottom; }

  // 按排版后的文字矩形取行中心。同行的仿生加粗片段合并，表格按整行处理。
  function textLines() {
    if (lines) return lines;
    const root = document.getElementById('md-content');
    const top = root.getBoundingClientRect().top;
    const range = document.createRange(), centers = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      if (!node.data.trim() || node.parentElement.closest('table')) continue;
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width && r.height) centers.push(r.top + r.height / 2 - top);
      }
    }
    root.querySelectorAll('tr, img').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.height && !el.parentElement.closest('tr')) centers.push(r.top + r.height / 2 - top);
    });
    centers.sort((a, b) => a - b);
    lines = centers.filter((y, i) => !i || y - centers[i - 1] > 6);
    return lines;
  }

  function enqueue(dir) {
    const token = generation;
    pending = pending.then(async () => {
      if (!enabled || generation !== token) return;
      if (!Settings.get().focus) {
        scrollBy(0, Math.round(dir * (innerHeight - toolbar()) * 0.85));
        return;
      }
      const y = Focus.anchor();
      if (App.currentView() === 'pdf') {
        const delta = await PdfView.lineDelta(y, dir);
        if (enabled && token === generation) scrollBy(0, delta);
        return;
      }
      const centers = textLines();
      const pos = y - document.getElementById('md-content').getBoundingClientRect().top;
      let lo = 0, hi = centers.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (centers[mid] <= pos + dir * 3) lo = mid + 1;
        else hi = mid;
      }
      const target = centers[dir > 0 ? lo : lo - 1];
      if (target !== undefined) scrollBy(0, Math.round(target - pos));
      else if (!centers.length) scrollBy(0, dir * Settings.get().fontSize * Settings.get().lineHeight);
    }).catch(console.error);
  }
  return { init, sync, invalidate };
})();
