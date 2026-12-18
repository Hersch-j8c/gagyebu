/* 데이터 저장소: IndexedDB 보관 + 레코드 단위 병합(동기화용) */
(function (global) {
  'use strict';
  const COLLECTIONS = ['accounts', 'categories', 'txns', 'budgets', 'schedules', 'holdings'];
  const DB_NAME = 'gagyebu';
  const KEY = 'ledger';

  function emptyData() {
    const d = { schema: 1, meta: { createdAt: Date.now() } };
    COLLECTIONS.forEach(c => (d[c] = []));
    return d;
  }

  function uid() {
    if (global.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  // ---------- IndexedDB ----------
  function idb() {
    return new Promise((res, rej) => {
      if (!global.indexedDB) return rej(new Error('no idb'));
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function idbGet(key) {
    const db = await idb();
    return new Promise((res, rej) => {
      const t = db.transaction('kv', 'readonly').objectStore('kv').get(key);
      t.onsuccess = () => res(t.result);
      t.onerror = () => rej(t.error);
    });
  }
  async function idbSet(key, val) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(val, key);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }

  // ---------- Store ----------
  const Store = {
    data: emptyData(),
    listeners: [],
    dirty: false, // 마지막 동기화 이후 로컬 변경 여부
    _saveTimer: null,

    async load() {
      try {
        const saved = await idbGet(KEY);
        if (saved && saved.schema) this.data = normalize(saved);
        this.dirty = !!(await idbGet('dirty'));
      } catch (e) {
        const s = localStorage.getItem(KEY);
        if (s) this.data = normalize(JSON.parse(s));
      }
      return this.data;
    },
    save(markDirty = true) {
      if (markDirty) this.dirty = true;
      clearTimeout(this._saveTimer);
      this._saveTimer = setTimeout(async () => {
        try { await idbSet(KEY, this.data); await idbSet('dirty', this.dirty); }
        catch (e) { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (_) {} }
      }, 150);
      this.listeners.forEach(fn => fn(markDirty));
    },
    onChange(fn) { this.listeners.push(fn); },

    live(coll) { return this.data[coll].filter(r => !r.deleted); },
    get(coll, id) { return this.data[coll].find(r => r.id === id && !r.deleted); },

    upsert(coll, rec, opts = {}) {
      const now = Date.now();
      if (!rec.id) rec.id = uid();
      rec.updatedAt = now;
      const arr = this.data[coll];
      const i = arr.findIndex(r => r.id === rec.id);
      if (i >= 0) arr[i] = Object.assign({}, arr[i], rec); else arr.push(rec);
      if (!opts.silent) this.save();
      return rec;
    },
    remove(coll, id, opts = {}) {
      const r = this.data[coll].find(x => x.id === id);
      if (r) { r.deleted = true; r.updatedAt = Date.now(); }
      if (!opts.silent) this.save();
    },
    replaceAll(data) { this.data = normalize(data); this.save(); },
  };

  function normalize(d) {
    const out = emptyData();
    Object.assign(out.meta, d.meta || {});
    COLLECTIONS.forEach(c => (out[c] = Array.isArray(d[c]) ? d[c] : []));
    return out;
  }

  // 두 사본을 레코드 단위로 병합: 같은 id면 updatedAt이 더 최신인 쪽을 채택
  function merge(a, b) {
    const out = emptyData();
    out.meta = Object.assign({}, a.meta || {}, b.meta || {});
    COLLECTIONS.forEach(c => {
      const map = new Map();
      (a[c] || []).forEach(r => map.set(r.id, r));
      (b[c] || []).forEach(r => {
        const cur = map.get(r.id);
        if (!cur || (r.updatedAt || 0) > (cur.updatedAt || 0)) map.set(r.id, r);
      });
      out[c] = [...map.values()];
    });
    return out;
  }

  // 거래를 날짜순으로 정렬. 같은 날짜 안에서는 입력(저장)된 순서를 따른다.
  // desc=true면 통째로 뒤집어 최신이 위로 오게 한다(같은 날짜도 나중 거래가 위).
  function sortTxns(list, all, desc) {
    const pos = new Map();
    (all || list).forEach((t, i) => pos.set(t.id, i));
    const p = t => (pos.has(t.id) ? pos.get(t.id) : Infinity);
    const out = list.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : p(a) - p(b)));
    return desc ? out.reverse() : out;
  }

  global.Store = Store;
  global.StoreUtil = { uid, merge, emptyData, normalize, sortTxns, COLLECTIONS, idbGet, idbSet };
})(typeof window !== 'undefined' ? window : globalThis);
