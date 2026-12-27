/* 行聚焦始终使用原文坐标。文字视图只绘制外围遮罩或原文高亮，PDF 使用独立遮罩。 */
const Focus = (() => {
  let overlay, foTop, foBand, foBottom, strip;
  let base;
  const canHighlight = !!window.CSS?.highlights && !!window.Highlight;
  const highlightName = 'reader-focus';
  let active = false;
  let kind = 'off';            // off | text | overlay
  let raf = 0;
  let lastX = 0, lastY = 0;

  function init() {
    overlay = document.getElementById('focus-overlay');
    foTop = document.getElementById('fo-top');
    foBand = document.getElementById('fo-band');
    foBottom = document.getElementById('fo-bottom');
    strip = document.getElementById('band-strip');
    base = document.getElementById('reader-base');
    base.addEventListener('load', realign, true);
    document.fonts?.addEventListener('loadingdone', realign);
    if (window.ResizeObserver) new ResizeObserver(realign).observe(base);

    window.addEventListener('pointermove', e => {
      if (!active || effMode() !== 'hover' || e.pointerType !== 'mouse') return;
      schedule(e.clientX, e.clientY);
    }, { passive: true });

    // 手机：右缘细条拖动
    const onStrip = e => {
      if (!active) return;
      e.preventDefault();
      const t = e.touches && e.touches[0];
      if (t) schedule(innerWidth / 2, t.clientY);
    };
    strip.addEventListener('touchstart', onStrip, { passive: false });
    strip.addEventListener('touchmove', onStrip, { passive: false });

    // 手机：点按正文定位阅读带
    ['md-content', 'pdf-container'].forEach(id => {
      const el = document.getElementById(id);
      el.addEventListener('click', e => {
        if (!active || !matchMedia('(hover:none)').matches) return;
        if (effMode() === 'fixed') return;
        schedule(e.clientX, e.clientY);
      });
    });

    // 滚动时重新吸附当前行
    window.addEventListener('scroll', () => {
      if (!active) return;
      const s = Settings.get();
      const m = effMode();
      if (m === 'fixed') schedule(innerWidth / 2, innerHeight * s.fixedBandPos);
      else if (m === 'hover') schedule(lastX, lastY);
      else schedule(innerWidth / 2, lastY);
    }, { passive: true });

    window.addEventListener('resize', () => {
      if (!active) return;
      const s = Settings.get();
      const m = effMode();
      const y = m === 'fixed' ? innerHeight * s.fixedBandPos : lastY;
      schedule(innerWidth / 2, y);
    });
  }

  function effMode() {
    const m = Settings.get().focusMode;
    if (m && m !== 'auto') return m;
    return matchMedia('(hover:hover) and (pointer:fine)').matches ? 'hover' : 'fixed';
  }

  function realign() {
    if (active) schedule(lastX || innerWidth / 2, anchor());
  }

  function anchor() {
    return effMode() === 'fixed' ? innerHeight * Settings.get().fixedBandPos :
      (lastY || innerHeight * 0.45);
  }

  /* ---- 外部刷新（开关 / 视图切换 / 参数变化）---- */
  function refresh() {
    if (!overlay) return;
    const s = Settings.get();
    const view = (window.App && App.currentView) ? App.currentView() : 'library';
    if (canHighlight) CSS.highlights.delete(highlightName);
    kind = s.focus ? (view === 'reader' ? 'text' : view === 'pdf' ? 'overlay' : 'off') : 'off';
    active = kind !== 'off';

    const text = kind === 'text';
    const bold = text && s.focusEffect === 'bold' && canHighlight;
    overlay.classList.toggle('on', active && !bold);
    overlay.classList.toggle('text-focus', text);
    overlay.classList.toggle('fo-blur', s.focusEffect === 'blur');
    const depth = s.focusEffect === 'bold' ? 0.18 :
      s.focusEffect === 'blur' ? s.focusDim * 0.6 : s.focusDim;
    overlay.style.setProperty('--shade', String(depth));

    const coarse = matchMedia('(hover:none)').matches;
    strip.style.display = (active && coarse && effMode() === 'drag') ? 'block' : 'none';

    if (active) {
      const m = effMode();
      const y = m === 'fixed' ? innerHeight * s.fixedBandPos
        : m === 'hover' ? (lastY || innerHeight * 0.4)
        : innerHeight * 0.45;
      schedule(innerWidth / 2, y);
    }
  }

  function schedule(x, y, snap = true) {
    lastX = x; lastY = y;
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; if (active) draw(lastX, lastY, snap); });
  }

  function draw(x, y, snap) {
    const s = Settings.get();
    const lines = Math.max(1, Math.round(s.focusBandLines));
    const lh = s.fontSize * s.lineHeight;
    const clampTop = topLimit() + 6;
    const clampBot = innerHeight - 6;
    // 清晰带在档位基础上加宽 1.5 倍，视野更宽、不局促
    const expand = 1.5;

    let h, t;
    // 表格内：清晰带覆盖整个 <tr> 行（含所有换行与单元格），避免半行清半行糊
    const range = snap && kind === 'text' ? caret(x, y) : null;
    const rr = kind === 'overlay' ? PdfView.focusRect(y, lines) : range && getRowRect(range.startContainer);
    if (rr) {
      h = rr.height + 4;
      t = rr.top - 2;
    } else {
      const rc = pickRect(range, y);
      if (rc && rc.height >= 3 && rc.height <= lh * 3) {
        h = rc.height * lines * expand;
        t = rc.top + rc.height / 2 - h / 2;
      } else {
        h = lh * lines * expand;
        t = y - h / 2;
      }
    }
    if (t < clampTop) t = clampTop;
    if (t + h > clampBot) {
      if (h > clampBot - clampTop) h = clampBot - clampTop;
      t = clampBot - h;
    }

    if (kind === 'text') drawTextBand(t, h, s, rr);
    else drawOverlayBand(t, h, s);
  }

  function drawTextBand(t, h, s, row) {
    if (s.focusEffect === 'bold' && canHighlight) {
      const range = document.createRange();
      if (row) {
        range.selectNodeContents(row.element);
      } else {
        // 用正文左右边缘的插入点选取可见行，保留仿生加粗和行内代码的原始排版。
        const rect = base.getBoundingClientRect();
        // 按行中心取点，避免羽化区跨过相邻行的插入点边界。
        const count = Math.max(1, Math.round(s.focusBandLines));
        const center = t + h / 2;
        const step = s.fontSize * s.lineHeight;
        const start = caret(rect.left + 1, Math.max(topLimit() + 1, center - Math.floor((count - 1) / 2) * step));
        const end = caret(rect.right - 1, Math.min(innerHeight - 1, center + Math.floor(count / 2) * step));
        if (!start || !end || !base.contains(start.startContainer) || !base.contains(end.startContainer)) {
          CSS.highlights.delete(highlightName);
          return;
        }
        const [first, last] = start.compareBoundaryPoints(Range.START_TO_START, end) <= 0 ?
          [start, end] : [end, start];
        range.setStart(first.startContainer, first.startOffset);
        range.setEnd(last.startContainer, last.startOffset);
      }
      CSS.highlights.set(highlightName, new Highlight(range));
      return;
    }
    const fade = Math.max(12, Math.min(36, h * 0.7));
    const mask = `linear-gradient(#000 ${t - fade}px, transparent ${t}px, transparent ${t + h}px, #000 ${t + h + fade}px)`;
    overlay.style.setProperty('--outside', mask);
  }

  /* ---- PDF：遮罩带（保留，边缘羽化加宽） ---- */
  function drawOverlayBand(t, h, s) {
    const dimRGB = getComputedStyle(document.documentElement).getPropertyValue('--dim').trim() || '0,0,0';
    const a = s.focusDim;
    const fade = Math.min(72, h * 0.75 + 20);
    const C = `rgba(${dimRGB},${a})`;
    const T = `rgba(${dimRGB},0)`;
    foTop.style.height = Math.max(0, t) + 'px';
    foTop.style.background = `linear-gradient(to bottom, ${C} 0%, ${C} calc(100% - ${fade}px), ${T} 100%)`;
    foBand.style.top = t + 'px';
    foBand.style.height = h + 'px';
    foBottom.style.top = (t + h) + 'px';
    foBottom.style.height = Math.max(0, innerHeight - t - h) + 'px';
    foBottom.style.background = `linear-gradient(to top, ${C} 0%, ${C} calc(100% - ${fade}px), ${T} 100%)`;
  }

  function topLimit() {
    const tb = document.getElementById('topbar');
    if (!tb || tb.hidden) return 0;
    return tb.getBoundingClientRect().bottom;
  }

  /* ---- 取指针所在的视觉行矩形 ---- */
  function caret(x, y) {
    if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
    const pos = document.caretPositionFromPoint?.(x, y);
    if (!pos) return null;
    const range = document.createRange();
    range.setStart(pos.offsetNode, pos.offset);
    range.collapse(true);
    return range;
  }

  // 表格内始终按原始行的完整高度聚焦，包括横向视口之外的单元格。
  function getRowRect(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    const row = el?.closest('tr');
    if (!row || !base.contains(row)) return null;
    const r = row.getBoundingClientRect();
    if (r.height < 3 || r.height > innerHeight * 0.85) return null;
    return { top: r.top, height: r.height, element: row };
  }

  function pickRect(range, y) {
    if (!range) return null;
    const rects = range.getClientRects();
    if (!rects.length) return null;
    let best = null;
    for (const rc of rects) {
      if (rc.height < 3) continue;
      const dist = Math.abs(rc.top + rc.height / 2 - y);
      if (!best || dist < Math.abs(best.top + best.height / 2 - y)) best = rc;
    }
    return best;
  }

  return { init, refresh, realign, anchor };
})();
