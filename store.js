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
  // ---------- 한 달 주기 (월급일 기준) ----------
  // startDay가 1이면 달력의 한 달. 25면 25일부터 다음 달 24일까지가 한 주기다.
  // 주기 이름('YYYY-MM')은 날이 더 많이 들어 있는 달을 따른다: 시작일이 15일 이하면 시작한 달, 16일 이상이면 끝나는 달.
  //   예) 시작일 25: 11/25~12/24 = 12월.  시작일 10: 12/10~1/9 = 12월.
  const p2 = n => String(n).padStart(2, '0');
  const ymAdd = (y, m, k) => { const d = new Date(y, m - 1 + k, 1); return [d.getFullYear(), d.getMonth() + 1]; };
  const clampDay = sd => Math.min(28, Math.max(1, Math.floor(+sd) || 1));
  function periodOf(date, startDay) {
    const sd = clampDay(startDay);
    const y = +date.slice(0, 4), m = +date.slice(5, 7), d = +date.slice(8, 10);
    if (sd === 1) return date.slice(0, 7);
    let [py, pm] = d >= sd ? [y, m] : ymAdd(y, m, -1); // 주기가 시작한 달
    if (sd > 15) [py, pm] = ymAdd(py, pm, 1);
    return py + '-' + p2(pm);
  }
  // 주기의 첫날과 마지막 날 ['YYYY-MM-DD', 'YYYY-MM-DD']
  function periodRange(ym, startDay) {
    const sd = clampDay(startDay);
    let [y, m] = ym.split('-').map(Number);
    if (sd === 1) return [ym + '-01', ym + '-' + p2(new Date(y, m, 0).getDate())];
    if (sd > 15) [y, m] = ymAdd(y, m, -1);
    const [ey, em] = ymAdd(y, m, 1);
    return [y + '-' + p2(m) + '-' + p2(sd), ey + '-' + p2(em) + '-' + p2(sd - 1)];
  }

  global.StoreUtil = { uid, merge, emptyData, normalize, sortTxns, periodOf, periodRange, COLLECTIONS, idbGet, idbSet };
})(typeof window !== 'undefined' ? window : globalThis);
