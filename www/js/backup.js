// 单文件格式：4 字节清单长度、32 字节清单摘要、JSON 清单、各文档原始载荷。
const Backup = (() => {
  const $ = id => document.getElementById('backup-' + id);
  const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
  const digest = async data => new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  const hash = async data => Array.from(await digest(data), n => n.toString(16).padStart(2, '0')).join('');
  const payload = doc => ['epub','pdf','doc','docx'].includes(doc.type) ? doc.data : encoder.encode(doc.content);
  const maxHeader = 16 * 1024 * 1024;
  const check = ok => { if (!ok) throw new Error('文件损坏或格式不支持，请选择完整的 DocReader 备份'); };
  let busy = false, plan = null;
  const status = message => { $('status').textContent = message; };

  async function pack() {
    const docs = await Store.list(), items = [], parts = [];
    for (const doc of docs) {
      const { id, title, type, addedAt, lastOpened } = doc;
      const data = payload(doc);
      items.push({ id, title, type, tags:doc.tags||[], addedAt, lastOpened, pos: Store.pos(id),
        readMs: Pace.total(id), columns: !!doc.columns, notes: doc.notes || [], marks: doc.marks || [], length: data.byteLength, hash: await hash(data) });
      parts.push(data);
    }
    const header = encoder.encode(JSON.stringify({
      format: 'DocReader/1', time: Date.now(), settings: Settings.get(), layout: localStorage.getItem('dr.shelf.layout') || 'list', items
    }));
    if (header.length > maxHeader) throw new Error('备份清单过大，无法导出');
    const size = new DataView(new ArrayBuffer(4));
    size.setUint32(0, header.length);
    return new Blob([size, await digest(header), header, ...parts], { type: 'application/octet-stream' });
  }

  async function save() {
    await download(await pack(), false, status);
  }
  async function download(blob, notes, status) {
    const native = window.Capacitor?.Plugins?.LibraryExport;
    if (!native) {
      if (window.Capacitor?.isNativePlatform?.()) throw new Error('当前版本缺少文件导出组件');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'DocReader-' + Date.now() + (notes ? '.md' : '.drbackup');
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      return status('已发起下载，请检查下载目录。');
    }
    status('请选择保存位置');
    await native.begin({notes});
    const step = 384 * 1024;
    try {
      for (let i = 0; i < blob.size; i += step) {
        const data = new Uint8Array(await blob.slice(i, i + step).arrayBuffer());
        let raw = '';
        for (let j = 0; j < data.length; j += 8192) {
          raw += String.fromCharCode(...data.subarray(j, j + 8192));
        }
        await native.append({ chunk: btoa(raw) });
        status('正在导出 ' + Math.floor(100 * (i + data.length) / blob.size) + '%');
      }
    } finally { await native.finish(); }
    if (notes) return status('笔记已保存');
    status('备份已保存。换机或卸载前，请先选择该文件检查预览。');
  }

  function preferences(input) {
    const fields = {
      theme: ['light','sepia','dark'], focusMode: ['auto','fixed','drag','hover'],
      focusEffect: ['blur','bold','dim'], bionicStrength: [0.3,0.4,0.5], focusBandLines: [1,2,3],
      bionic: [true,false], focus: [true,false], volumeKeys: [true,false]
    };
    const out = {};
    for (const [k, allowed] of Object.entries(fields)) {
      check(allowed.includes(input?.[k]));
      out[k] = input[k];
    }
    for (const [k, min, max] of [['fontSize',14,28],['lineHeight',1.5,2.6],['contentWidth',560,1080],
      ['focusDim',0.15,0.85],['fixedBandPos',0.25,0.75]]) {
      check(Number.isFinite(input[k]) && input[k] >= min && input[k] <= max);
      out[k] = input[k];
    }
    if(input.speed!=null){
      check(Number.isFinite(input.speed)&&input.speed>=8&&input.speed<=160);
      out.speed=input.speed;
    }
    return out;
  }

  async function preview(file) {
    check(file.size >= 36);
    const prefix = await file.slice(0,36).arrayBuffer();
    const length = new DataView(prefix).getUint32(0);
    check(length <= maxHeader && 36 + length <= file.size);
    const header = await file.slice(36,36 + length).arrayBuffer();
    const expected = new Uint8Array(prefix,4);
    check((await digest(header)).every((v,i) => v === expected[i]));
    const meta = JSON.parse(decoder.decode(header));
    check(meta.format === 'DocReader/1' && Array.isArray(meta.items) && Number.isSafeInteger(meta.time));
    const settings = preferences(meta.settings);
    const known = new Set(), ids = new Set(), docs = [], positions = [];
    const key = (d,h) => JSON.stringify([d.type,d.title,h]);
    for (const doc of await Store.list()) {
      known.add(key(doc, await hash(payload(doc))));
      ids.add(doc.id);
    }
    let offset = 36 + length;
    for (const item of meta.items) {
      const { title, type, addedAt, lastOpened, pos, length, hash: sum } = item;
      check(typeof title === 'string' && title.length <= 4096 && ['md','txt','pdf','epub','doc','docx'].includes(type));
      check(Number.isSafeInteger(addedAt) && Number.isSafeInteger(lastOpened));
      check(Number.isSafeInteger(length) && length >= 0 && offset + length <= file.size);
      const data = await file.slice(offset, offset + length).arrayBuffer();
      offset += length;
      check(await hash(data) === sum);
      const fingerprint = key(item, sum);
      if (known.has(fingerprint)) continue;
      known.add(fingerprint);
      let id = item.id;
      check(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id));
      while (ids.has(id)) id = crypto.randomUUID();
      ids.add(id);
      const doc = { id, title, type, addedAt, lastOpened, size: length };
      if(item.tags!=null){
        check(Array.isArray(item.tags)&&item.tags.length<=24&&item.tags.every(t=>typeof t==='string'&&t.trim().length&&t.length<=32));
        doc.tags=[...new Set(item.tags.map(t=>t.trim()))];
      }
      if(type==='pdf')doc.columns=item.columns===true;
      if (item.notes != null) {
        check(Array.isArray(item.notes));
        doc.notes = item.notes.map(n => {
          check(typeof n.quote === 'string' && typeof n.body === 'string' &&
            Number.isSafeInteger(n.start) && Number.isSafeInteger(n.page) && n.page >= 0 &&
            Number.isFinite(n.y) && n.y >= 0 && Number.isSafeInteger(n.time));
          return {quote:n.quote, body:n.body, start:n.start, page:n.page, y:n.y, time:n.time};
        });
      }
      if (item.marks != null) {
        check(Array.isArray(item.marks));
        doc.marks = item.marks.map(m => {
          check(typeof m.label === 'string' && Number.isFinite(m.y) && m.y >= 0 &&
            Number.isSafeInteger(m.page) && m.page >= 0 && Number.isSafeInteger(m.offset));
          return {label:m.label, y:m.y, page:m.page, offset:m.offset};
        });
      }
      if(item.readMs!=null){
        check(Number.isSafeInteger(item.readMs)&&item.readMs>=0);
        positions.push([Pace.key(id),String(item.readMs)]);
      }
      if(type==='epub')await Epub.parse(data);
      if(type==='doc'||type==='docx')await WordReader.parse(data);
      if (['pdf','epub','doc','docx'].includes(type)) doc.data = data;
      else doc.content = decoder.decode(data);
      if (pos) {
        const restored = {};
        for (const k of ['scrollY','pdfScroll','pdfPage','progress']) {
          if (!(k in pos)) continue;
          check(Number.isFinite(pos[k]) && pos[k] >= 0 && pos[k] <= (k === 'progress' ? 1 : Number.MAX_SAFE_INTEGER));
          restored[k] = pos[k];
        }
        positions.push(['dr.pos.' + id, JSON.stringify(restored)]);
      }
      docs.push(doc);
    }
    check(offset === file.size);
    const layout=['list','grid'].includes(meta.layout)?meta.layout:null;
    plan = { docs, positions, settings, layout };
    $('summary').textContent = new Date(meta.time).toLocaleString() + '\n备份中共有 ' + meta.items.length +
      ' 份文档，将新增 ' + docs.length + ' 份，跳过 ' + (meta.items.length - docs.length) +
      ' 份重复文档。\n现有文档和进度保持不变，同名但内容不同的文档会分别保留。';
    $('prefs').checked = false;
    $('home').hidden = true;
    $('preview').hidden = false;
    status('校验通过。仅恢复自己信任的备份。');
  }

  async function apply(refresh) {
    const { docs, positions, settings, layout } = plan;
    const prefs = $('prefs').checked;
    const updates = positions.slice();
    if (prefs && layout) updates.push(['dr.shelf.layout',layout]);
    if (prefs) updates.push(['dr.settings.v1', JSON.stringify(settings)]);
    const previous = updates.map(([k]) => [k, localStorage.getItem(k)]);
    try {
      for (const [k,v] of updates) localStorage.setItem(k,v);
      await Store.addBatch(docs);
    } catch (err) {
      for (const [k,v] of previous) {
        if (v == null) localStorage.removeItem(k);
        else localStorage.setItem(k,v);
      }
      throw err;
    }
    if (prefs) Settings.set(settings);
    home();
    await refresh();
    status('已新增 ' + docs.length + ' 份文档' + (prefs ? '，已恢复阅读设置。' : '。'));
  }

  function home() {
    plan = null;
    $('preview').hidden = true;
    $('home').hidden = false;
    status('');
  }

  async function run(task) {
    if (busy) return;
    busy = true;
    const controls = $('panel').querySelectorAll('button,input');
    controls.forEach(b => b.disabled = true);
    status('正在处理，请稍候…');
    try { await task(); }
    catch (e) { status(e.name === 'QuotaExceededError' ? '空间不足，请清理后重试' : e.message || '操作失败'); }
    finally { busy = false; controls.forEach(b => b.disabled = false); }
  }

  function init(refresh) {
    $('open').onclick = () => { home(); $('panel').showModal(); };
    $('panel').oncancel = e => { if (busy) e.preventDefault(); };
    $('panel').onclose = home;
    $('close').onclick = () => $('panel').close();
    $('save').onclick = () => run(save);
    $('load').onclick = () => $('file').click();
    $('file').onchange = e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) run(() => preview(file));
    };
    $('apply').onclick = () => run(() => apply(refresh));
  }
  return { init, download };
})();
