/* ==========================================================
   md-render.js — Markdown/TXT 渲染 + 仿生阅读（Bionic Reading）
   - 优先使用 markdown-it（GFM 表格/代码围栏/链接识别）
   - 内置简化解析器兜底，保证离线/组件缺失时仍可阅读
   - bionicize(): 对拉丁单词前部字母加粗（不影响中文与代码块）
   ========================================================== */

const MD = (() => {

  /* ---------- 仿生阅读 ---------- */
  // 强度 ratio：加粗字母数 ≈ round(词长 × ratio)，短词至少 1 个
  function bionicize(root, ratio) {
    if (!root) return;
    const walker = document.createTreeWalker(
      root, NodeFilter.SHOW_TEXT,
      {
        acceptNode(n) {
          const p = n.parentElement;
          if (!p) return NodeFilter.FILTER_REJECT;
          if (p.closest('pre, code, kbd, samp, style, script, .img-ph')) return NodeFilter.FILTER_REJECT;
          return /[A-Za-z]/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        }
      }
    );
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    const re = /[A-Za-z][A-Za-z'’\-]*/g;
    for (const node of nodes) {
      const s = node.nodeValue;
      let out = '', last = 0, m, changed = false;
      re.lastIndex = 0;
      while ((m = re.exec(s)) !== null) {
        const w = m[0], i = m.index;
        out += esc(s.slice(last, i));
        const L = w.length;
        const f = L <= 1 ? 0 : L === 2 ? 1 : Math.max(1, Math.round(L * ratio));
        if (f > 0) {
          out += '<b class="bio">' + esc(w.slice(0, f)) + '</b>' + esc(w.slice(f));
          changed = true;
        } else {
          out += esc(w);
        }
        last = i + w.length;
      }
      out += esc(s.slice(last));
      if (changed) {
        const tpl = document.createElement('template');
        tpl.innerHTML = out;
        const frag = document.createDocumentFragment();
        while (tpl.content.firstChild) frag.appendChild(tpl.content.firstChild);
        node.parentNode.replaceChild(frag, node);
      }
    }
  }

  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* ---------- 兜底 Markdown 解析器 ---------- */
  function fallbackRender(src) {
    src = src.replace(/\r\n?/g, '\n');
    const codes = [];
    src = src.replace(/```([^\n`]*)\n([\s\S]*?)```/g, (m0, lang, code) => {
      codes.push(code); return '\u0000C' + (codes.length - 1) + '\u0000';
    });
    const lines = src.split('\n');
    const out = [];
    let i = 0;

    const inline = t => {
      const spans = [];
      t = t.replace(/`([^`]+)`/g, (m0, c) => { spans.push(c); return '\u0000S' + (spans.length - 1) + '\u0000'; });
      t = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, '<img alt="$1" src="$2">');
      t = t.replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
      t = t.replace(/(^|[\s(])((?:https?:\/\/)[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
      t = t.replace(/\*\*\*([^*]+)\*\*\*/g, '<b><i>$1</i></b>');
      t = t.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/__([^_]+)__/g, '<b>$1</b>');
      t = t.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>');
      t = t.replace(/~~([^~]+)~~/g, '<s>$1</s>');
      t = t.replace(/\u0000S(\d+)\u0000/g, (m0, k) => '<code>' + esc(spans[+k]) + '</code>');
      return t;
    };

    while (i < lines.length) {
      const L = lines[i];
      const cm = L.match(/^\u0000C(\d+)\u0000\s*$/);
      if (cm) { out.push('<pre><code>' + esc(codes[+cm[1]]) + '</code></pre>'); i++; continue; }

      const h = L.match(/^(#{1,4})\s+(.*)/);
      if (h) { out.push('<h' + h[1].length + '>' + inline(h[2]) + '</h' + h[1].length + '>'); i++; continue; }

      if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(L)) { out.push('<hr>'); i++; continue; }

      if (/^\s*>/.test(L)) {
        const buf = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        out.push('<blockquote>' + buf.map(inline).join('<br>') + '</blockquote>');
        continue;
      }

      // 表格
      if (/^\s*\|.*\|\s*$/.test(L) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        const cells = r => r.trim().replace(/^\||\|$/g, '').split('|');
        const head = cells(L); i += 2;
        const rows = [];
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(cells(lines[i])); i++; }
        out.push('<div class="tbl-wrap"><table><thead><tr>'
          + head.map(c => '<th>' + inline(c) + '</th>').join('')
          + '</tr></thead><tbody>'
          + rows.map(r => '<tr>' + r.map(c => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('')
          + '</tbody></table></div>');
        continue;
      }

      // 列表
      if (/^\s*([-*+]|\d+[.)])\s+/.test(L)) {
        const ordered = /^\s*\d/.test(L);
        const items = [];
        while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, '')); i++;
        }
        out.push((ordered ? '<ol>' : '<ul>') + items.map(t => '<li>' + inline(t) + '</li>').join('') + (ordered ? '</ol>' : '</ul>'));
        continue;
      }

      if (/^\s*$/.test(L)) { i++; continue; }

      const buf = [L]; i++;
      while (i < lines.length && !/^\s*$/.test(lines[i])
        && !/^(#{1,4}\s|\s*>|\s*([-*+]|\d+[.)])\s|\u0000C\d+\u0000\s*$|\s*\|)/.test(lines[i])) {
        buf.push(lines[i]); i++;
      }
      out.push('<p>' + inline(buf.join('\n')).replace(/\n/g, '<br>') + '</p>');
    }
    return out.join('\n');
  }

  /* ---------- 渲染入口 ---------- */
  function render(text) {
    if (window.markdownit) {
      try {
        const md = window.markdownit({ html: true, linkify: true, breaks: false });
        return md.render(text);
      } catch (e) { /* 落入兜底 */ }
    }
    return fallbackRender(text);
  }

  /* ---------- 渲染后处理：安全 / 本地图片占位 / 标题锚点 ---------- */
  function postprocess(el) {
    // 让 Markdown 和内嵌 HTML 表格在栏内滚动，聚焦副本才能同步横向位移。
    el.querySelectorAll('table').forEach(table => {
      if (table.parentElement.classList.contains('tbl-wrap')) return;
      const wrap = document.createElement('div');
      wrap.className = 'tbl-wrap';
      table.before(wrap);
      wrap.appendChild(table);
    });

    // 移除事件属性（innerHTML 不会执行 script，但内联 on* 仍需清理）
    el.querySelectorAll('*').forEach(n => {
      for (const a of Array.from(n.attributes)) {
        if (/^on/i.test(a.name)) n.removeAttribute(a.name);
      }
    });
    el.querySelectorAll('a[href^="javascript:"]').forEach(a => a.removeAttribute('href'));
    el.querySelectorAll('a[href^="http"]').forEach(a => {
      a.target = '_blank'; a.rel = 'noopener';
    });
    // 相对路径图片在网页版中无法访问，替换为占位提示
    el.querySelectorAll('img').forEach(img => {
      const src = img.getAttribute('src') || '';
      if (!/^(https?:|data:)/i.test(src)) {
        const ph = document.createElement('div');
        ph.className = 'img-ph';
        ph.textContent = '🖼 ' + (img.getAttribute('alt') || '图片') + '（网页版暂不支持文档内嵌本地图片）';
        img.replaceWith(ph);
      }
    });
    let idx = 0;
    el.querySelectorAll('h1,h2,h3,h4').forEach(h => { h.id = 'hd-' + (idx++); });
  }

  return { render, postprocess, bionicize };
})();
