/* ==========================================================
   storage.js — 设置（localStorage）与文档库（IndexedDB）
   阅读位置单独存 localStorage，避免每次滚动重写文档大对象
   ========================================================== */

const Settings = (() => {
  const KEY = 'dr.settings.v1';
  const DEF = {
    theme: 'light',          // light | sepia | dark
    fontSize: 18,
    lineHeight: 1.85,
    contentWidth: 720,       // 桌面端正文最大宽度 px
    bionic: true,            // 仿生阅读开关
    bionicStrength: 0.4,     // 0.3 轻 / 0.4 标准 / 0.5 强
    speed: 36,               // 自动滚动速度，像素每秒
    volumeKeys: true,        // 安卓阅读页音量键翻页
    focus: false,            // 行聚焦开关
    focusMode: 'auto',       // auto | hover | drag | fixed
    focusBandLines: 1,       // 聚焦带覆盖的视觉行数
    focusEffect: 'dim',      // dim 淡化 | blur 模糊
    focusDim: 0.55,          // 淡化深度
    fixedBandPos: 0.45       // 固定带在屏幕上的纵向位置（比例）
  };
  let s = { ...DEF };
  try { s = { ...DEF, ...(JSON.parse(localStorage.getItem(KEY) || '{}')) }; } catch (e) { /* 忽略损坏数据 */ }

  return {
    get() { return s; },
    set(patch) {
      const keys = Object.keys(patch);
      s = { ...s, ...patch };
      try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
      keys.forEach(k => { if (window.App && App.onSettings) App.onSettings(k); });
    }
  };
})();

const Store = (() => {
  const DB_NAME = 'docReader';
  let db = null;

  function open() {
    return new Promise((resolve, reject) => {
      if (db) return resolve();
      const rq = indexedDB.open(DB_NAME, 1);
      rq.onupgradeneeded = e => {
        const d = e.target.result;
        if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs', { keyPath: 'id' });
      };
      rq.onsuccess = e => { db = e.target.result; resolve(); };
      rq.onerror = () => reject(rq.error);
    });
  }
  function os(mode) { return db.transaction('docs', mode).objectStore('docs'); }
  function asReq(r) {
    return new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }

  return {
    open,
    async list() {
      const all = await asReq(os('readonly').getAll());
      return all.sort((a, b) => (b.lastOpened || b.addedAt) - (a.lastOpened || a.addedAt));
    },
    // 整批新增在同一个事务内提交。用 add 避免覆盖预览之后新增的文档。
    addBatch(docs) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction('docs', 'readwrite');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(new Error('书库合并失败，请检查剩余空间后重试'));
        const store = tx.objectStore('docs');
        try { for (const doc of docs) store.add(doc); }
        catch (e) { tx.abort(); reject(e); }
      });
    },
    // 在同一事务中读取最新记录再更改标签，避免覆盖刚保存的笔记和进度。
    setTags(id,tags) {
      return new Promise((resolve,reject)=>{
        const store=os('readwrite'), tx=store.transaction;
        tx.oncomplete=()=>resolve();
        tx.onabort=()=>reject(new Error('无法保存标签，文档可能已被删除'));
        const rq=store.get(id);
        rq.onsuccess=()=>{
          if(!rq.result){tx.abort();return;}
          store.put({...rq.result,tags});
        };
      });
    },
    get(id) { return asReq(os('readonly').get(id)); },
    put(doc) { return asReq(os('readwrite').put(doc)); },
    del(id) { return asReq(os('readwrite').delete(id)); },

    /* ---- 阅读位置（小数据，存 localStorage）---- */
    pos(id) {
      try { return JSON.parse(localStorage.getItem('dr.pos.' + id)); } catch (e) { return null; }
    },
    setPos(id, o) {
      try { localStorage.setItem('dr.pos.' + id, JSON.stringify(o)); } catch (e) {}
    },
    clearPos(id) { try { localStorage.removeItem('dr.pos.' + id); } catch (e) {} }
  };
})();
