/* ==========================================================
   focus.js — 行聚焦（文字级实现）
   Markdown/TXT 视图（双层文字方案，不罩遮罩）：
     - 底层 #reader-base：同一份内容，整体淡化（或模糊）
     - 上层 #layer-focus：内容副本，加描边（模拟加粗加深），
       用「带羽化渐变的蒙版」只露出当前视觉行，边缘平滑过渡
     - 两层几何完全一致，蒙版移动不引起任何排版变化
   PDF 视图（固定版式，无法重排文字）：
     - 保留遮罩带方案，但边缘羽化加宽（PDF 文字级聚焦待 M2 文本层）
   交互：hover 悬停 / drag 拖动(右缘细条+点按) / fixed 固定带 / auto
   ========================================================== */

const Focus = (() => {
  let overlay, foTop, foBand, foBottom, strip;
  let dual, base, layer;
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
    dual = document.getElementById('reader-dual');
    base = document.getElementById('reader-base');
    layer = document.getElementById('layer-focus');

    window.addEventListener('pointermove', e => {
      if (!active || effMode() !== 'hover' || e.pointerType !== 'mouse') return;
      schedule(e.clientX, e.clientY);
    }, { passive: true });

    // 只同步正在横滑的元素。触摸期间补查当前容器，兼容漏报滚动的 WebView。
    base.addEventListener('scroll', e => mirror(e.target), true);
    base.addEventListener('touchstart', e => {
      stopPoll();
      const target = e.target.closest(SCROLL_SEL);
      if (kind === 'text' && target) pollTimer = setInterval(() => mirror(target), 100);
    }, { passive: true });
    for (const name of ['touchend', 'touchcancel']) {
      base.addEventListener(name, stopPoll, { passive: true });
    }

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
      if (kind !== 'text') return;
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

  /* ---- 需要横向滚动一致的区域：宽表格容器与代码块 ----
     上层副本的真滚动容器被 CSS 改为 overflow-x:hidden，这里用 transform
     把内容平移 -scrollLeft 来镜像底层的横向滚动位置：
     transform 必然触发重绘，不依赖设备的 scroll 事件或 scrollLeft 生效 */
  const SCROLL_SEL = '.tbl-wrap, pre';
  let mirrors = new WeakMap(), rows = new WeakMap(), pollTimer = 0;
  function stopPoll() {
    clearInterval(pollTimer);
    pollTimer = 0;
  }
  function mirror(el) {
    const inner = mirrors.get(el);
    if (!inner) return;
    const x = el.scrollLeft;
    inner.style.transform = x ? 'translateX(' + (-x) + 'px)' : '';
  }

  function syncLayer() {
    if (kind !== 'text') return;
    stopPoll();
    layer.innerHTML = document.getElementById('md-content').innerHTML;
    rows = new WeakMap();
    mirrors = new WeakMap();
    const copies = layer.querySelectorAll('tr');
    base.querySelectorAll('tr').forEach((row, i) => rows.set(row, copies[i]));
    const targets = layer.querySelectorAll(SCROLL_SEL);
    base.querySelectorAll(SCROLL_SEL).forEach((el, i) => {
      mirrors.set(el, targets[i]?.firstElementChild);
      mirror(el);
    });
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
    bandTop = null;
    const oldKind = kind;
    kind = s.focus ? (view === 'reader' ? 'text' : view === 'pdf' ? 'overlay' : 'off') : 'off';
    active = kind !== 'off';

    // 双层文字层状态
    if (dual && base && layer) {
      const eff = s.focusEffect;
      dual.classList.toggle('lf-on', kind === 'text');
      dual.classList.toggle('lf-dim', kind === 'text' && eff === 'dim');
      dual.classList.toggle('lf-blur', kind === 'text' && eff === 'blur');
      dual.classList.toggle('lf-bold', kind === 'text' && eff === 'bold');
      if (kind === 'text') {
        // 只加粗模式：底层完全不动；淡化/模糊模式按深度处理底层
        base.style.opacity = eff === 'dim' ? String(Math.max(0.08, 1 - s.focusDim))
          : eff === 'blur' ? String(Math.max(0.2, 1 - s.focusDim * 0.6))
          : '';
        if (oldKind !== 'text') syncLayer();
      } else {
        stopPoll();
        if (oldKind === 'text') layer.replaceChildren();
        base.style.opacity = '';
        layer.style.webkitMaskImage = 'none';
        layer.style.maskImage = 'none';
      }
    }

    // PDF 遮罩状态
    overlay.classList.toggle('on', kind === 'overlay');
    overlay.classList.toggle('fo-blur', s.focusEffect === 'blur');

    const coarse = matchMedia('(hover:none)').matches;
    strip.style.display = (active && coarse && effMode() === 'drag') ? 'block' : 'none';

    if (active) {
      const m = effMode();
      const y = m === 'fixed' ? innerHeight * s.fixedBandPos
        : m === 'hover' ? (lastY || innerHeight * 0.4)
        : innerHeight * 0.45;
      schedule(innerWidth / 2, y);
    } else if (layer) {
      layer.style.webkitMaskImage = 'none';
      layer.style.maskImage = 'none';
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
    const rr = range && getRowRect(range.startContainer);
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

    if (kind === 'text') drawTextBand(t, h);
    else drawOverlayBand(t, h, s);
  }

  /* ---- 文字级：上层蒙版只露当前行，边缘羽化渐变 ---- */
  let bandTop, bandHeight;
  function drawTextBand(t, h) {
    const rect = dual.getBoundingClientRect();
    const top = Math.round(t - rect.top);
    h = Math.ceil(h);
    // 同一视觉行随文档滚动时，相对正文的位置不变，无需重写蒙版。
    if (bandTop === top && bandHeight === h) return;
    bandTop = top;
    bandHeight = h;
    const fade = Math.max(16, Math.min(48, h * 0.9));
    // 将绘制范围限制在当前行及羽化边缘。
    const clip = 'inset(' + (top - fade) + 'px 0 calc(100% - ' + (top + h + fade) + 'px) 0)';
    layer.style.clipPath = clip;
    const g = 'linear-gradient(to bottom,'
      + ` rgba(0,0,0,0) 0px, rgba(0,0,0,0) ${top - fade}px,`
      + ` rgba(0,0,0,1) ${top}px, rgba(0,0,0,1) ${top + h}px,`
      + ` rgba(0,0,0,0) ${top + h + fade}px, rgba(0,0,0,0) 100%)`;
    if ('maskImage' in layer.style) layer.style.maskImage = g;
    else layer.style.webkitMaskImage = g;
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

  /* ---- 指针落在表格单元格内时，返回整行 <tr> 的矩形 ----
     取底层 <tr> 与上层副本对应 <tr> 的纵向并集：
     即使副本因换行差异更高，也保证整行清晰 */
  function getRowRect(node) {
    try {
      if (!node) return null;
      const el = node.nodeType === 1 ? node : node.parentElement;
      if (!el || !el.closest) return null;
      const cell = el.closest('td,th');
      if (!cell || !base.contains(cell)) return null;
      const tr = cell.closest('tr');
      if (!tr) return null;
      const rct = tr.getBoundingClientRect();
      if (rct.height < 3 || rct.height > innerHeight * 0.85) return null;

      let top = rct.top, bottom = rct.bottom;
      if (layer) {
        const ltr = rows.get(tr);
        if (ltr) {
          const lr = ltr.getBoundingClientRect();
          top = Math.min(top, lr.top);
          bottom = Math.max(bottom, lr.bottom);
        }
      }
      const h = bottom - top;
      if (h > innerHeight * 0.85) return null;
      return { top, height: h };
    } catch (e) { return null; }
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

  return { init, refresh, syncLayer, anchor };
})();
