/* QIF 가져오기: SplashMoney 등에서 내보낸 QIF를 가계부 데이터로 변환 */
(function (global) {
  'use strict';

  const TYPE_MAP = { bank: 'checking', cash: 'cash', ccard: 'card', invst: 'invest', 'oth a': 'other', 'oth l': 'loan' };

  function parseQIF(text, fileName) {
    text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const sections = [];
    let sec = null, rec = {}, mode = 'txn', acctHeader = null, pendingAcct = null;
    const flush = () => {
      if (mode === 'account') { pendingAcct = Object.assign({}, rec); rec = {}; return; }
      if (!sec || !Object.keys(rec).length) { rec = {}; return; }
      sec.raw.push(rec); rec = {};
    };
    for (let line of lines) {
      if (!line.trim()) continue;
      if (line[0] === '!') {
        const hdr = line.slice(1).trim();
        const low = hdr.toLowerCase();
        if (low === 'account') { mode = 'account'; rec = {}; continue; }
        if (low.startsWith('option') || low.startsWith('clear')) continue;
        if (low.startsWith('type:')) {
          const t = low.slice(5).trim();
          if (['cat', 'class', 'memorized', 'security', 'prices'].includes(t)) { mode = 'skip'; sec = null; continue; }
          mode = 'txn';
          sec = { qifType: t, accountName: pendingAcct && pendingAcct.N || null, raw: [] };
          if (pendingAcct && pendingAcct.T) sec.accountTypeHint = pendingAcct.T.toLowerCase();
          pendingAcct = null;
          sections.push(sec);
        }
        continue;
      }
      if (mode === 'skip') continue;
      if (line[0] === '^') { flush(); continue; }
      const code = line[0], val = line.slice(1).trim();
      if (mode === 'account') { rec[code] = val; continue; }
      // SplashMoney QIF처럼 !Type 머리말이 없는 파일
      if (!sec) { sec = { qifType: 'bank', accountName: null, raw: [] }; sections.push(sec); }
      if (code === 'S' || code === 'E' || code === '$') {
        rec.splits = rec.splits || [];
        if (code === 'S') rec.splits.push({ S: val });
        else {
          if (!rec.splits.length) rec.splits.push({});
          const last = rec.splits[rec.splits.length - 1];
          if (last[code] !== undefined) rec.splits.push({ [code]: val }); else last[code] = val;
        }
      } else if (rec[code] === undefined) rec[code] = val;
    }
    flush();
    const base = (fileName || '가져온 계좌').replace(/\.[^.]+$/, '');
    sections.forEach(s => {
      s.accountName = s.accountName || base;
      s.dateOrder = detectDateOrder(s.raw.map(r => r.D).filter(Boolean));
    });
    return sections;
  }

  function dateParts(s) {
    const apos = s.includes("'");
    const nums = s.replace(/[^0-9]+/g, ' ').trim().split(' ').filter(Boolean);
    return { nums, apos };
  }
  function detectDateOrder(dates) {
    let ymd = 0, dmy = 0;
    for (const d of dates.slice(0, 500)) {
      const { nums } = dateParts(d);
      if (nums.length < 3) continue;
      if (nums[0].length === 4) ymd++;
      else if (+nums[0] > 12) dmy++;
    }
    if (ymd) return 'YMD';
    if (dmy) return 'DMY';
    return 'MDY';
  }
  function parseDate(s, order) {
    if (!s) return null;
    const { nums, apos } = dateParts(s);
    if (nums.length < 3) return null;
    let y, m, d;
    if (order === 'YMD' || nums[0].length === 4) [y, m, d] = nums;
    else if (order === 'DMY') [d, m, y] = nums;
    else [m, d, y] = nums;
    y = +y; m = +m; d = +d;
    if (y < 100) y = apos ? 2000 + y : (y < 70 ? 2000 + y : 1900 + y);
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  function parseAmount(s) {
    if (s === undefined || s === null || s === '') return 0;
    let t = String(s).replace(/[^0-9.,\-]/g, '');
    if (/,\d{1,2}$/.test(t) && t.includes('.')) t = t.replace(/\./g, '').replace(',', '.');
    else t = t.replace(/,/g, '');
    const n = parseFloat(t);
    return isNaN(n) ? 0 : Math.round(n * 100) / 100;
  }
  function parseCat(L) {
    if (!L) return { category: null, transfer: null };
    const m = L.match(/^\[(.*)\](?:\/.*)?$/);
    if (m) return { category: null, transfer: m[1].trim() };
    return { category: L.split('/')[0].trim() || null, transfer: null };
  }

  // 여러 QIF 파일을 한 번에 가져오기 계획으로 변환
  // files: [{name, text}], data: 현재 가계부 데이터, opts: {uid}
  function buildImport(files, data, opts) {
    const uid = opts.uid;
    const now = Date.now();
    const out = { accounts: [], categories: [], txns: [], summary: { files: files.length, accountsNew: 0, txns: 0, dupSkipped: 0, transfersLinked: 0, transfersOneSided: 0, badDates: 0 } };
    const liveAcc = (data.accounts || []).filter(a => !a.deleted);
    const acctByName = new Map(liveAcc.map(a => [a.name, a]));
    const liveCat = (data.categories || []).filter(c => !c.deleted);
    const catKey = (name, parentId) => (parentId || '') + '|' + name;
    const catByKey = new Map(liveCat.map(c => [catKey(c.name, c.parentId), c]));

    function ensureAccount(name, typeHint) {
      let a = acctByName.get(name);
      if (!a) {
        a = { id: uid(), name, type: typeHint || 'checking', currency: 'KRW', openingBalance: 0, closed: false, order: liveAcc.length + out.accounts.length, updatedAt: now };
        acctByName.set(name, a); out.accounts.push(a); out.summary.accountsNew++;
      }
      return a;
    }
    function ensureCategory(path) {
      if (!path) return null;
      const parts = path.split(':').map(s => s.trim()).filter(Boolean);
      let parentId = null, cat = null;
      for (const p of parts) {
        cat = catByKey.get(catKey(p, parentId));
        if (!cat) {
          cat = { id: uid(), name: p, parentId, updatedAt: now };
          catByKey.set(catKey(p, parentId), cat); out.categories.push(cat);
        }
        parentId = cat.id;
      }
      return cat ? cat.id : null;
    }

    // 1) 파싱
    const openingMap = new Map();
    const perAccount = new Map(); // accountId -> parsed txns
    for (const f of files) {
      for (const s of parseQIF(f.text, f.name)) {
        const typeHint = TYPE_MAP[s.accountTypeHint] || TYPE_MAP[s.qifType] || 'checking';
        const acct = ensureAccount(s.accountName, typeHint);
        const list = perAccount.get(acct.id) || [];
        s.raw.forEach(r => {
          const date = parseDate(r.D, s.dateOrder);
          if (!date) { out.summary.badDates++; return; }
          let amount = r.T !== undefined ? parseAmount(r.T) : parseAmount(r.U);
          const { category, transfer } = parseCat(r.L);
          const payee = (r.P || '').trim();
          // 개시 잔액
          if (/^opening balance$/i.test(payee) && transfer === s.accountName && !list.some(x => x.opening)) {
            openingMap.set(acct.id, amount); list.push({ opening: true });
            return;
          }
          let splits = null;
          if (r.splits && r.splits.length > 1) {
            splits = r.splits.map(sp => {
              const pc = parseCat(sp.S);
              return { categoryId: pc.category ? ensureCategory(pc.category) : null, amount: parseAmount(sp.$), memo: sp.E || '', _transfer: pc.transfer };
            });
          }
          list.push({
            date, amount, payee, memo: (r.M || '').trim(), num: r.N || '',
            cleared: /[*xXcR]/.test(r.C || ''),
            categoryId: category ? ensureCategory(category) : null,
            transferName: transfer && transfer !== s.accountName ? transfer : null,
            // 상대 계좌 없이 거래처만 "Transfer"인 이체 (SplashMoney 내보내기 형식)
            anonTransfer: !transfer && !category && !r.splits && /^(transfer|이체)$/i.test(payee),
            splits,
          });
        });
        perAccount.set(acct.id, list);
      }
    }

    // 2) 중복 제거(이미 있는 거래)
    const fp = t => [t.accountId, t.date, t.amount, t.payee || '', t.memo || ''].join('|');
    const existing = new Map();
    (data.txns || []).filter(t => !t.deleted).forEach(t => existing.set(fp(t), (existing.get(fp(t)) || 0) + 1));

    const created = []; // {txn, transferName}
    for (const [accountId, list] of perAccount) {
      for (const p of list) {
        if (p.opening) continue;
        const t = { id: uid(), accountId, date: p.date, amount: p.amount, payee: p.payee, memo: p.memo, num: p.num, cleared: p.cleared, categoryId: p.transferName ? null : p.categoryId, updatedAt: now };
        if (p.splits) t.splits = p.splits.map(s => ({ categoryId: s.categoryId, amount: s.amount, memo: s.memo }));
        if (p.anonTransfer) t.transfer = true;
        const k = fp(t);
        if (existing.get(k)) { existing.set(k, existing.get(k) - 1); out.summary.dupSkipped++; continue; }
        created.push({ t, transferName: p.transferName });
      }
    }

    // 3) 이체 짝 맞추기
    const importedAcctIds = new Set(perAccount.keys());
    const pool = new Map(); // `${accountId}|${otherAccountId}` -> [txn]
    for (const c of created) {
      if (!c.transferName) continue;
      const other = ensureAccount(c.transferName, 'checking');
      c.t.transferAccountId = other.id;
      const key = c.t.accountId + '|' + other.id;
      (pool.get(key) || pool.set(key, []).get(key)).push(c.t);
    }
    const dayDiff = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000);
    for (const c of created) {
      const t = c.t;
      if (!t.transferAccountId || t.transferTxnId) continue;
      const cands = (pool.get(t.transferAccountId + '|' + t.accountId) || []).filter(u => !u.transferTxnId && Math.abs(u.amount + t.amount) < 0.005);
      let match = cands.find(u => u.date === t.date) || cands.filter(u => dayDiff(u.date, t.date) <= 3).sort((x, y) => dayDiff(x.date, t.date) - dayDiff(y.date, t.date))[0];
      if (match) {
        t.transferTxnId = match.id; match.transferTxnId = t.id; out.summary.transfersLinked++;
      } else if (!importedAcctIds.has(t.transferAccountId)) {
        // 상대 계좌 파일이 없으면 상대편 거래를 만들어 잔액을 맞춤
        const u = { id: uid(), accountId: t.transferAccountId, date: t.date, amount: -t.amount, payee: t.payee, memo: t.memo, cleared: t.cleared, categoryId: null, transferAccountId: t.accountId, transferTxnId: t.id, updatedAt: now };
        t.transferTxnId = u.id; created.push({ t: u }); out.summary.transfersLinked++;
      } else {
        out.summary.transfersOneSided++;
      }
    }
    // 4) 상대 계좌가 없는 "Transfer" 거래끼리 짝 맞추기: 다른 계좌, 반대 금액, 같은 날(없으면 ±3일)
    const anon = created.map(c => c.t).filter(t => t.transfer && !t.transferAccountId);
    // 기존 데이터의 미확정 이체도 후보에 포함
    (data.txns || []).filter(t => !t.deleted && t.transfer && !t.transferAccountId).forEach(t => anon.push(Object.assign({ _existing: true }, t)));
    const byAmt = new Map();
    anon.forEach(t => { const k = Math.round(Math.abs(t.amount) * 100); (byAmt.get(k) || byAmt.set(k, []).get(k)).push(t); });
    out.existingUpdates = [];
    for (const pass of [0, 1, 2, 3]) {
      for (const t of anon) {
        if (t.transferAccountId || t.amount >= 0) continue; // 보내는 쪽(-) 기준으로 찾기
        const cands = byAmt.get(Math.round(Math.abs(t.amount) * 100)).filter(u => !u.transferAccountId && u.accountId !== t.accountId && Math.abs(u.amount + t.amount) < 0.005 && dayDiff(u.date, t.date) <= pass && !(u._existing && t._existing));
        if (!cands.length) continue;
        const u = cands[0];
        t.transferAccountId = u.accountId; t.transferTxnId = u.id;
        u.transferAccountId = t.accountId; u.transferTxnId = t.id;
        out.summary.transfersLinked++;
        [t, u].forEach(x => { if (x._existing) out.existingUpdates.push({ id: x.id, transferAccountId: x.transferAccountId, transferTxnId: x.transferTxnId }); });
      }
    }
    out.summary.transfersUnknown = created.filter(c => c.t.transfer && !c.t.transferAccountId).length;
    created.forEach(c => { if (c.t.transferAccountId) delete c.t.transfer; });
    out.existingUpdates.forEach(u => { u.transfer = undefined; });

    out.txns = created.map(c => c.t);
    out.summary.txns = out.txns.length;
    // 개시 잔액: 새 계좌는 바로 반영, 기존 계좌는 별도 보고
    out.openingUpdates = [];
    for (const [id, amt] of openingMap) {
      const na = out.accounts.find(a => a.id === id);
      if (na) na.openingBalance = amt; else out.openingUpdates.push({ id, openingBalance: amt });
    }
    return out;
  }

  global.QIF = { parseQIF, parseDate, parseAmount, buildImport, detectDateOrder };
})(typeof window !== 'undefined' ? window : globalThis);
