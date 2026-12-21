/* 우리집 가계부 — 화면과 동작 */
(function () {
  'use strict';
  const APP_VERSION = '1.6.0'; // scripts/bump-version.js 로 변경
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const uid = StoreUtil.uid;

  // ---------- 공통 유틸 ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const round2 = n => Math.round((+n || 0) * 100) / 100;
  function money(n, opts = {}) {
    n = round2(n);
    const s = Math.abs(n).toLocaleString('ko-KR', { maximumFractionDigits: 2 });
    const sign = n < 0 ? '-' : opts.plus && n > 0 ? '+' : '';
    return sign + s + (opts.unit === false ? '' : '원');
  }
  const amtClass = n => (n < 0 ? 'neg' : n > 0 ? 'pos' : '');
  const pad = n => String(n).padStart(2, '0');
  const dstr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => dstr(new Date());
  // 한 달 시작일(월급일). 예전 버전이 무시하도록 budgets에 kind:'setting'으로 둔다(새 컬렉션을 만들지 않는다)
  function monthStart() { try { const b = S.live('budgets').find(x => x.kind === 'setting' && x.key === 'monthStart'); return b ? Math.min(28, Math.max(1, Math.floor(+b.amount) || 1)) : 1; } catch (e) { return 1; } }
  const getSetting = key => S.live('budgets').find(x => x.kind === 'setting' && x.key === key);
  function setSetting(key, amount, opt) { const b = getSetting(key); S.upsert('budgets', { id: b ? b.id : undefined, kind: 'setting', key, amount }, opt); }
  // 외화 환율: 1단위당 원. budgets에 kind:'setting', key:'fxUSD' 등으로 둔다
  const FX_CUR = [['USD', '미국 달러', 1, '달러'], ['JPY', '일본 엔', 100, '엔'], ['EUR', '유로', 1, '유로'], ['CNY', '중국 위안', 1, '위안']];
  // 전체 월 예산(한 달에 쓸 돈 한 줄). 없으면 0
  const monthBudget = () => { const b = getSetting('monthBudget'); return b ? Math.max(0, +b.amount || 0) : 0; };
  function fxRates() { const o = {}; FX_CUR.forEach(([c]) => { const b = getSetting('fx' + c); if (b && +b.amount > 0) o[c] = +b.amount; }); return o; }
  // 찾을 말이 거래에 들어 있는지: 띄어쓰기·밑줄을 무시하고, 낱말이 모두 들어 있어야 한다
  const squash = v => String(v || '').toLowerCase().replace(/[\s_]+/g, '');
  function matchTerm(t, term) {
    const words = String(term || '').toLowerCase().split(/\s+/).filter(Boolean); if (!words.length) return true;
    const hay = squash([t.payee, t.memo, t.merchant, catPath(t.categoryId), acctLabel(t), String(t.amount)].join('|'));
    return words.every(w => hay.includes(squash(w)));
  }
  const periodOf = ds => StoreUtil.periodOf(ds, monthStart());
  const periodRange = ym => StoreUtil.periodRange(ym, monthStart());
  const inRange = (t, r) => !!t.date && t.date >= r[0] && t.date <= r[1];
  const thisMonth = () => periodOf(today());
  const md = ds => `${+ds.slice(5, 7)}/${+ds.slice(8, 10)}`;
  const dayN = ds => Math.round(new Date(ds + 'T00:00').getTime() / 86400000);
  const rangeNote = ym => { if (monthStart() === 1) return ''; const [a, b] = periodRange(ym); return ` <small class="muted period">${md(a)} ~ ${md(b)}</small>`; };
  function addMonths(ym, k) { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + k, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
  const ymLabel = ym => { const [y, m] = ym.split('-'); return `${y}년 ${+m}월`; };
  const dayLabel = ds => { const d = new Date(ds + 'T00:00'); return `${d.getMonth() + 1}/${d.getDate()} (${'일월화수목금토'[d.getDay()]})`; };
  function addPeriod(ds, freq, interval = 1) {
    const d = new Date(ds + 'T00:00'); const day = d.getDate();
    if (freq === 'daily') d.setDate(d.getDate() + interval);
    else if (freq === 'weekly') d.setDate(d.getDate() + 7 * interval);
    else if (freq === 'monthly' || freq === 'yearly') {
      const months = freq === 'monthly' ? interval : 12 * interval;
      d.setDate(1); d.setMonth(d.getMonth() + months);
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(day, last));
    }
    return dstr(d);
  }
  const parseNum = s => { const n = parseFloat(String(s || '').replace(/[^0-9.\-]/g, '')); return isNaN(n) ? 0 : n; };
  function toast(msg, ms = 2500) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms); }

  const ACCT_TYPES = [
    ['checking', '입출금'], ['savings', '예·적금'], ['cash', '현금'], ['card', '신용카드'],
    ['invest', '투자'], ['loan', '대출'], ['other', '기타'],
  ];
  const acctTypeLabel = t => (ACCT_TYPES.find(x => x[0] === t) || [0, '기타'])[1];
  // 체크카드는 저장할 때 type 'card' + cardKind 'check'로 둔다(예전 버전이 모르는 type 값을 쓰면 계좌 목록에서 사라지므로).
  // 화면에서만 별도 종류처럼 보여 준다.
  const UI_TYPES = [...ACCT_TYPES.slice(0, 4), ['check', '체크카드'], ...ACCT_TYPES.slice(4)];
  const isCheck = a => !!a && a.type === 'card' && a.cardKind === 'check';
  const acctKind = a => (isCheck(a) ? 'check' : a.type);
  const FREQ = { daily: '매일', weekly: '매주', monthly: '매월', yearly: '매년' };
  const PALETTE = ['#2f6fb5', '#e0752d', '#3a9d5d', '#c94c4c', '#8a63c7', '#c9a227', '#2a9fa8', '#d45d9a', '#6b7a8f', '#9c6b3f', '#5d8a2b', '#b0b0b0'];

  // ---------- 조회 도우미 ----------
  const S = Store;
  const accounts = (all) => S.live('accounts').filter(a => all || !a.closed).sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name, 'ko'));
  const acctName = id => { const a = S.get('accounts', id); return a ? a.name : '(삭제된 계좌)'; };
  // 체크카드로 쓴 돈은 연결된 통장에서 바로 빠진다. 그래서 거래는 연결 계좌에 기록하고, 어느 카드인지는 cardId로 남긴다.
  function resolveCard(accountId) {
    const a = S.get('accounts', accountId);
    return isCheck(a) && S.get('accounts', a.linkedAccountId) ? { accountId: a.linkedAccountId, cardId: a.id } : { accountId, cardId: null };
  }
  const txnCard = t => (t.cardId ? S.get('accounts', t.cardId) : null);
  const acctLabel = t => { const c = txnCard(t); return acctName(t.accountId) + (c ? ' · ' + c.name : ''); };
  const cardSpent = (cardId, ym) => round2(-S.live('txns').filter((r => t => t.cardId === cardId && inRange(t, r))(periodRange(ym))).reduce((s, t) => s + (+t.amount || 0), 0));
  const cats = () => S.live('categories');
  function catPath(id) {
    const c = S.get('categories', id); if (!c) return '';
    const p = c.parentId && S.get('categories', c.parentId);
    return p ? p.name + ' › ' + c.name : c.name;
  }
  // 분류를 묶음(대분류)과 그 아래 분류로 나눈다. order가 있으면 그 순서, 없으면 이름순
  function catTree() {
    const all = cats(), ids = new Set(all.map(c => c.id));
    const cmp = (a, b) => (a.order || 1e9) - (b.order || 1e9) || a.name.localeCompare(b.name, 'ko');
    return all.filter(c => !c.parentId || !ids.has(c.parentId)).sort(cmp).map(top => ({ top, kids: all.filter(c => c.parentId === top.id).sort(cmp) }));
  }
  // 고르기 창: 묶음 제목 아래에 분류를 들여 쓴다. 묶음 자체(group)는 고르는 항목이 아니다
  function catOptions(selected, all) {
    const tree = catTree(), opt = (c, label) => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(label || c.name)}</option>`;
    const groups = tree.filter(g => g.kids.length), loose = tree.filter(g => !g.kids.length);
    const kidsOf = g => g.kids.map(k => { const sub = cats().filter(c => c.parentId === k.id); return opt(k) + sub.map(x => opt(x, k.name + ' › ' + x.name)).join(''); }).join('');
    return `<option value="">(분류 없음)</option>`
      + groups.map(g => `<optgroup label="${esc(g.top.name)}">${g.top.group && g.top.id !== selected && !all ? '' : opt(g.top, g.top.name + ' (전체)')}${kidsOf(g)}</optgroup>`).join('')
      + (groups.length && loose.length ? `<optgroup label="그 밖">${loose.map(g => opt(g.top)).join('')}</optgroup>` : loose.map(g => opt(g.top)).join(''))
      + `<option value="__new">＋ 새 분류 만들기…</option>`;
  }
  const catByName = name => { const l = cats().filter(c => c.name === name); return l.find(c => c.parentId) || l[0] || null; };
  // 기본 분류(6묶음 20종)를 넣는다. 같은 이름이 이미 있으면 건너뛴다. id를 정해 두어 두 기기에서 눌러도 겹치지 않는다
  function addPresetCats() {
    const live = cats(); let n = 0;
    const put = rec => { const old = S.get('categories', rec.id); if (old && old.deleted) rec.deleted = false; S.upsert('categories', rec, { silent: true }); n++; };
    Voice.CATS.forEach(([gname, list], gi) => {
      let g = live.find(c => !c.parentId && c.name === gname);
      if (!g) { g = { id: 'preset-g' + gi, name: gname, parentId: null, group: true, order: gi + 1 }; put(g); }
      list.forEach(([name], ci) => { if (!live.some(c => c.name === name)) put({ id: `preset-c${gi}-${ci}`, name, parentId: g.id, order: ci + 1 }); });
    });
    S.save(); rerender();
    toast(n ? `기본 분류 ${n}개를 넣었습니다` : '기본 분류가 이미 모두 있습니다');
  }
  function descendants(id) { const out = [id]; cats().forEach(c => { if (c.parentId === id) out.push(...descendants(c.id)); }); return out; }
  function holdingsValue(accountId) { return S.live('holdings').filter(h => h.accountId === accountId).reduce((s, h) => s + (+h.qty || 0) * (+h.price || 0), 0); }
  function balances() {
    const m = {};
    accounts(true).forEach(a => (m[a.id] = { bal: +a.openingBalance || 0, cleared: +a.openingBalance || 0 }));
    S.live('txns').forEach(t => { const b = m[t.accountId]; if (b) { b.bal += +t.amount || 0; if (t.cleared) b.cleared += +t.amount || 0; } });
    accounts(true).forEach(a => { const hv = holdingsValue(a.id); m[a.id].holdings = hv; m[a.id].total = round2(m[a.id].bal + hv); });
    return m;
  }
  // 거래를 [{key, amount}] 조각으로 (분할 거래 반영), 이체는 제외
  function pieces(t, by) {
    if (t.transferAccountId || t.transfer) return [];
    if (by === 'payee') return [{ key: t.payee || '(거래처 없음)', amount: +t.amount || 0 }];
    if (t.splits && t.splits.length) return t.splits.map(s => ({ key: s.categoryId || '', amount: +s.amount || 0 }));
    return [{ key: t.categoryId || '', amount: +t.amount || 0 }];
  }
  function monthTxns(ym) { const r = periodRange(ym); return S.live('txns').filter(t => inRange(t, r)); }
  function incomeExpense(list) {
    let inc = 0, exp = 0;
    list.forEach(t => pieces(t, 'category').forEach(p => { if (p.amount > 0) inc += p.amount; else exp -= p.amount; }));
    return { inc: round2(inc), exp: round2(exp) };
  }
  function payeeStats() {
    const m = new Map();
    S.live('txns').slice().sort((a, b) => (a.date < b.date ? -1 : 1)).forEach(t => {
      if (!t.payee) return;
      const s = m.get(t.payee) || { n: 0 };
      s.n++; s.categoryId = t.categoryId; s.sign = Math.sign(t.amount); s.accountId = txnCard(t) ? t.cardId : t.accountId; s.transferAccountId = t.transferAccountId;
      m.set(t.payee, s);
    });
    return m;
  }

  // ---------- 차트(SVG) ----------
  function barChart(rows) {
    if (!rows.length) return '<p class="muted">자료가 없습니다.</p>';
    const W = 640, H = 220, padL = 52, padB = 26, top = 10;
    const max = Math.max(1, ...rows.map(r => Math.max(r.inc, r.exp)));
    const step = (W - padL) / rows.length, bw = Math.min(16, step / 3);
    const y = v => top + (H - padB - top) * (1 - v / max);
    let g = '';
    for (let i = 0; i <= 4; i++) { const v = max * i / 4, yy = y(v); g += `<line x1="${padL}" x2="${W}" y1="${yy}" y2="${yy}" class="grid"/><text x="${padL - 6}" y="${yy + 4}" class="axis" text-anchor="end">${(v / 10000).toLocaleString('ko-KR', { maximumFractionDigits: 0 })}만</text>`; }
    rows.forEach((r, i) => {
      const x = padL + step * i + step / 2;
      g += `<rect x="${x - bw - 1}" y="${y(r.inc)}" width="${bw}" height="${H - padB - y(r.inc)}" class="bar-inc"><title>${r.label} 수입 ${money(r.inc)}</title></rect>`;
      g += `<rect x="${x + 1}" y="${y(r.exp)}" width="${bw}" height="${H - padB - y(r.exp)}" class="bar-exp"><title>${r.label} 지출 ${money(r.exp)}</title></rect>`;
      g += `<text x="${x}" y="${H - 8}" class="axis" text-anchor="middle">${r.short}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="월별 수입·지출">${g}</svg><div class="legend"><span><i class="sw inc"></i>수입</span><span><i class="sw exp"></i>지출</span></div>`;
  }
  function donut(items) {
    const total = items.reduce((s, i) => s + i.value, 0);
    if (!total) return '<p class="muted">지출이 없습니다.</p>';
    const R = 70, r = 44, C = 90; let a0 = -Math.PI / 2, g = '';
    items.forEach(it => {
      const a1 = a0 + 2 * Math.PI * it.value / total;
      if (it.value / total > 0.9999) { g += `<circle cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="${it.color}" stroke-width="${R - r}"/>`; a0 = a1; return; }
      const big = a1 - a0 > Math.PI ? 1 : 0;
      const p = (rad, ang) => `${C + rad * Math.cos(ang)} ${C + rad * Math.sin(ang)}`;
      g += `<path d="M ${p(R, a0)} A ${R} ${R} 0 ${big} 1 ${p(R, a1)} L ${p(r, a1)} A ${r} ${r} 0 ${big} 0 ${p(r, a0)} Z" fill="${it.color}"><title>${esc(it.label)} ${money(it.value)}</title></path>`;
      a0 = a1;
    });
    g += `<text x="${C}" y="${C - 2}" text-anchor="middle" class="donut-t">지출</text><text x="${C}" y="${C + 16}" text-anchor="middle" class="donut-v">${(total / 10000).toLocaleString('ko-KR', { maximumFractionDigits: 0 })}만</text>`;
    return `<svg viewBox="0 0 180 180" class="donut">${g}</svg>`;
  }

  // ---------- 라우터 ----------
  const ui = { regAccount: 'all', regMonth: thisMonth(), regSearch: '', regCat: '', regFrom: '', regTo: '', regLimit: 200, repMonth: thisMonth(), repBy: 'category', repYear: String(new Date().getFullYear()), budMonth: thisMonth(), budBy: 'category', showClosed: false, regView: 'list', calDay: null };
  const resetMonths = () => { ui.regMonth = ui.repMonth = ui.budMonth = thisMonth(); };
  function route() {
    const h = location.hash.replace(/^#\/?/, '') || 'home';
    const [name, arg] = h.split('/');
    if (name === 'register' && arg) { ui.regAccount = decodeURIComponent(arg); }
    const views = { home: viewHome, accounts: viewAccounts, register: viewRegister, reports: viewReports, budget: viewBudget, schedules: viewSchedules, settings: viewSettings };
    const v = views[name] || viewHome;
    $$('#sidebar a').forEach(a => a.classList.toggle('active', a.dataset.nav === (views[name] ? name : 'home')));
    $('#main').innerHTML = v();
    $('#main').scrollTop = 0;
    afterRender[name] && afterRender[name]();
  }
  const rerender = () => route();
  const afterRender = {};

  // ---------- 홈 ----------
  function viewHome() {
    const bal = balances();
    const assets = accounts().reduce((s, a) => s + (bal[a.id].total > 0 ? bal[a.id].total : 0), 0);
    const debts = accounts().reduce((s, a) => s + (bal[a.id].total < 0 ? bal[a.id].total : 0), 0);
    const ym = thisMonth(); const ie = incomeExpense(monthTxns(ym));
    const bud = budgetRows(ym, 'category').concat(budgetRows(ym, 'payee')).filter(r => r.budget > 0);
    // 전체 월 예산을 정했으면 그 금액과 이번 달 지출 전체로, 아니면 항목별 예산의 합으로 본다
    const mb = monthBudget();
    const budTotal = mb || bud.reduce((s, r) => s + r.budget, 0), budSpent = mb ? ie.exp : bud.reduce((s, r) => s + r.spent, 0);
    const upcoming = S.live('schedules').filter(s => !s.paused && s.nextDate <= addPeriod(today(), 'daily', 14)).sort((a, b) => (a.nextDate < b.nextDate ? -1 : 1)).slice(0, 6);
    const recent = S.live('txns').sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.updatedAt || 0) - (a.updatedAt || 0))).slice(0, 8);
    const empty = !accounts(true).length;
    const daysLeft = dayN(periodRange(ym)[1]) - dayN(today()) + 1, budLeft = budTotal - budSpent;
    return `
    <header class="page-h"><h1>홈</h1><div class="row gap"><span class="muted">${ymLabel(ym)}${rangeNote(ym)}</span>${empty ? '' : '<button class="btn sm" data-action="smsImport">💬 문자 붙여넣기</button>'}</div></header>
    ${empty ? `<div class="card hero-empty"><h2>시작하기</h2><p>SplashMoney에서 내보낸 QIF 파일을 가져오거나, 계좌를 직접 추가하세요.</p>
      <div class="row gap"><a class="btn primary" href="#/settings">QIF 가져오기</a><button class="btn" data-action="editAccount">계좌 추가</button></div></div>` : ''}
    ${empty ? '' : quickCard()}
    <section class="kpis">
      <div class="kpi"><span>순자산</span><b class="${amtClass(assets + debts)}">${money(assets + debts)}</b><small>자산 ${money(assets)} · 부채 ${money(debts)}</small></div>
      <div class="kpi"><span>이번 달 수입</span><b class="pos">${money(ie.inc)}</b></div>
      <div class="kpi"><span>이번 달 지출</span><b class="neg">${money(ie.exp)}</b><small>차액 ${money(ie.inc - ie.exp, { plus: true })}</small>${cmpNote(cmpExp(ym))}</div>
      <div class="kpi"><span>예산 사용</span>${budTotal ? `<b>${Math.round(budSpent / budTotal * 100)}%</b><div class="bar"><i style="width:${Math.min(100, budSpent / budTotal * 100)}%" class="${budSpent > budTotal ? 'over' : ''}"></i></div><small>${money(budSpent)} / ${money(budTotal)}</small><small>${budLeft >= 0 ? `남은 예산 ${money(budLeft)} · <strong>하루 ${money(Math.floor(budLeft / daysLeft))}</strong> (${daysLeft}일 남음)` : `<span class="neg">예산 ${money(-budLeft)} 초과</span> (${daysLeft}일 남음)`}</small>` : `<b class="muted">—</b><small><a href="#/budget">예산 설정하기</a></small>`}</div>
    </section>
    <div class="grid2">
      <section class="card"><div class="card-h"><h2>최근 거래</h2><a href="#/register/all">전체 보기</a></div>${txnList(recent, false)}</section>
      <section class="card"><div class="card-h"><h2>다가오는 정기거래</h2><a href="#/schedules">관리</a></div>
        ${upcoming.length ? `<ul class="list">${upcoming.map(s => `<li><div><b>${esc(s.template.payee || acctName(s.template.accountId))}</b><small>${dayLabel(s.nextDate)} · ${esc(acctName(s.template.accountId))}${s.nextDate < today() ? ' · <span class="neg">지남</span>' : ''}</small></div><div class="right"><span class="${amtClass(s.template.amount)}">${money(s.template.amount)}</span><button class="btn sm" data-action="postSchedule" data-id="${s.id}">기록</button></div></li>`).join('')}</ul>` : '<p class="muted">2주 안에 예정된 거래가 없습니다.</p>'}
      </section>
    </div>`;
  }

  // 빠른 입력: 한 줄에 여러 건을 적거나 말하면 바로 기록한다
  function quickCard() {
    const undo = (ui.quickUndo || []).filter(id => S.get('txns', id) && !S.get('txns', id).deleted);
    const last = localStorage.getItem('gagyebu.lastAccount');
    return `<section class="card quick"><form id="quickForm" autocomplete="off">
      <div class="row gap"><input id="quickText" aria-label="빠른 입력" placeholder="예: 점심 김밥 6500원 커피 4500원" enterkeyhint="done">
        <button type="button" class="btn sm ghost" id="quickMic" title="누르고 있는 동안 말하기">🎤 말하기</button><button class="btn primary sm" id="quickSave" disabled>기록</button></div>
      <div id="quickPrev" class="hidden"><ul class="list" id="quickItems"></ul>
        <label class="row gap quick-acc"><span class="muted">계좌·카드</span><select id="quickAcc">${accounts().map(a => `<option value="${a.id}" ${a.id === last ? 'selected' : ''}>${esc(a.name)}${isCheck(a) ? ' (체크)' : ''}</option>`).join('')}</select></label></div>
      <div id="quickAns" class="quick-ans hidden" role="status"></div>
      <small class="muted" id="quickMsg" role="status">한 줄에 여러 건을 적거나 말해도 됩니다. “지난달 외식 얼마 썼지”처럼 물어봐도 됩니다.</small>
      ${undo.length ? `<div class="row gap quick-undo"><small class="muted">방금 ${undo.length}건을 기록했습니다.</small><button type="button" class="linkbtn" data-action="quickUndo">되돌리기</button></div>` : ''}
    </form></section>`;
  }
  afterRender.home = () => {
    const f = $('#quickForm'); if (!f) return;
    const inp = $('#quickText'), prev = $('#quickPrev'), list = $('#quickItems'), acc = $('#quickAcc'), msg = $('#quickMsg'), save = $('#quickSave');
    const HELP = msg.textContent;
    let items = [], accTouched = false, fixed = null, budget = null;
    acc.onchange = () => { accTouched = true; };
    const ans = $('#quickAns');
    const read = () => {
      const accs = accounts();
      // 질문이면 기록하지 않고 답한다
      const qy = Voice.parseQuery(inp.value);
      ans.classList.toggle('hidden', !qy);
      if (qy) {
        const a = answerQuery(qy);
        items = []; prev.classList.add('hidden'); save.disabled = true;
        ans.innerHTML = `<div><b>${esc(a.title)}</b><small class="muted">${esc(a.range)}</small></div><div class="quick-ans-v"><span class="${qy.kind === 'income' ? 'pos' : 'neg'}">${money(qy.kind === 'income' ? a.inc : a.exp)}</span><small class="muted">${a.count}건${qy.kind === 'income' ? (a.exp ? ' · 지출 ' + money(a.exp) : '') : (a.inc ? ' · 수입 ' + money(a.inc) : '')}</small></div>${a.count ? `<button type="button" class="btn sm" data-action="quickShow" data-term="${esc(qy.term)}" data-ym="${a.ym || 'all'}">거래 보기</button>` : ''}`;
        msg.textContent = a.count ? (a.ym ? '' : '[거래 보기]는 전체 기간에서 같은 말로 검색합니다.') : '해당하는 거래가 없습니다.';
        return;
      }
      budget = Voice.parseBudget(inp.value);
      if (budget) {
        items = []; prev.classList.add('hidden'); save.disabled = false;
        msg.textContent = `전체 월 예산을 ${money(budget)}으로 정합니다 — Enter 또는 [기록]을 누르면 저장합니다.`;
        return;
      }
      fixed = Voice.parseFixed(inp.value); // "매달 25일 넷플릭스 17000원" → 고정비로 등록
      const fday = fixed && (fixed.day || +today().slice(8));
      const all = Voice.parseMany(fixed ? fixed.text : inp.value, { accounts: accs.map(a => a.name), payees: [...payeeStats().entries()].sort((a, b) => b[1].n - a[1].n).map(([p]) => p), fx: fxRates() });
      const noRate = [...new Set(all.filter(i => !i.amount && i.fx && !i.fx.rate).map(i => i.fx.currency))];
      items = all.filter(i => i.amount > 0 && !(fixed && i.kind === 'income')).map(i => Object.assign(i, guessPayee(i)));
      const named = items.length && items[0].account && accs.find(a => a.name === items[0].account);
      if (named && !accTouched) acc.value = named.id;
      prev.classList.toggle('hidden', !items.length); save.disabled = !items.length;
      list.innerHTML = items.map(i => `<li><div class="t-main"><b>${esc(i.payee || i.memo || '(내용 없음)')}</b>${fixed ? ` <span class="tag">매달 ${dayName(fday)}</span>` : ''}<small>${fixed ? '다음 ' + nextOnDay(fday) : dayLabel(i.date || today())}${i.payee && i.memo ? ' · ' + esc(i.memo) : ''}${i.catId ? ' · ' + esc(catPath(i.catId)) : ''}${i.note ? ' · <span class="quick-note">' + esc(i.note) + '</span>' : ''}</small></div>
        <div class="right"><span class="${i.kind === 'income' ? 'pos' : 'neg'}">${money(i.kind === 'income' ? i.amount : -i.amount)}</span></div></li>`).join('');
      msg.textContent = items.length ? `${items.length}건 · 합계 ${money(items.reduce((s, i) => s + (i.kind === 'income' ? i.amount : -i.amount), 0))} — Enter 또는 [기록]을 누르면 저장합니다.` : inp.value.trim() ? '금액을 찾지 못했습니다. 예: "커피 4500원"' : HELP;
      if (noRate.length) msg.textContent = `${noRate.join('·')} 환율이 없어 계산하지 못했습니다. 설정 → 외화 환율에서 넣어 주세요.` + (items.length ? ' (나머지 ' + items.length + '건은 기록할 수 있습니다)' : '');
      if (fixed && items.length) msg.textContent = `고정비 ${items.length}건 — 매달 ${dayName(fday)}에 자동으로 기록됩니다. Enter 또는 [기록]을 누르면 등록합니다.`;
    };
    inp.oninput = read;
    f.onsubmit = e => {
      e.preventDefault(); read();
      if (budget) { setSetting('monthBudget', budget); toast(`전체 월 예산을 ${money(budget)}으로 정했습니다`, 3000); rerender(); return; }
      if (!items.length) return;
      if (fixed) {
        const day = fixed.day || +today().slice(8), n = items.length;
        items.forEach(i => saveFixed({ name: i.payee || i.memo || '고정비', amount: i.amount, catId: i.catId, day, acc: acc.value, auto: true }));
        ui.quickUndo = [];
        runAutoSchedules(); rerender();
        toast(`고정비 ${n}건을 등록했습니다 (매달 ${dayName(day)})`, 3500);
        return;
      }
      const ids = [];
      items.forEach(i => {
        const rec = Object.assign({ id: uid(), date: i.date || today(), amount: round2(i.kind === 'income' ? i.amount : -i.amount), payee: i.payee, memo: i.memo, cleared: false, categoryId: i.catId, splits: null, transferAccountId: null, transfer: false }, resolveCard(acc.value));
        saveTxn(rec, null, true); ids.push(rec.id);
      });
      S.save();
      try { localStorage.setItem('gagyebu.lastAccount', acc.value); } catch (err) {}
      ui.quickUndo = ids;
      toast(`${ids.length}건을 기록했습니다`);
      rerender();
      if (window.matchMedia('(min-width: 761px)').matches) $('#quickText').focus();
    };
    attachMic($('#quickMic'), {
      label: '🎤 말하기', open: () => {}, focus: () => inp.focus(),
      text: v => { inp.value = v; read(); }, msg: v => { msg.textContent = v; },
      done: () => { read(); if (!inp.value.trim()) msg.textContent = MIC_ERR['no-speech']; }, // 말로 넣은 것은 확인 후 [기록]
    });
  };

  // 질문("지난달 외식 얼마 썼지")에 답한다: 기간을 날짜로 바꾸고, 찾을 말이 들어 있는 거래를 더한다(이체 제외)
  function answerQuery(q) {
    const p = q.period, now = new Date(), y0 = now.getFullYear();
    const shift = k => dstr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + k));
    let from, to, ym = null;
    if (p.type === 'day') from = to = shift(p.offset);
    else if (p.type === 'week') { const mon = -((now.getDay() + 6) % 7) + 7 * p.offset; from = shift(mon); to = shift(mon + 6); }
    else if (p.type === 'month') { ym = addMonths(thisMonth(), p.offset); [from, to] = periodRange(ym); }
    else if (p.type === 'monthNum') { let y = p.year; if (!y) { y = y0; if (`${y}-${pad(p.month)}` > thisMonth()) y--; } ym = `${y}-${pad(p.month)}`; [from, to] = periodRange(ym); }
    else if (p.type === 'year' || p.type === 'yearNum') { const y = p.type === 'year' ? y0 + p.offset : p.year; from = y + '-01-01'; to = y + '-12-31'; }
    else { from = '0000-00-00'; to = '9999-12-31'; }
    const list = S.live('txns').filter(t => inRange(t, [from, to]) && !t.transferAccountId && !t.transfer && matchTerm(t, q.term));
    const ie = incomeExpense(list);
    return { title: p.label + (q.term ? ` ‘${q.term}’` : '') + (q.kind === 'income' ? ' 수입' : ' 지출'), range: p.type === 'all' ? '' : from === to ? dayLabel(from) : `${from.slice(0, 4)}년 ${md(from)} ~ ${md(to)}`, exp: ie.exp, inc: ie.inc, count: list.filter(t => (q.kind === 'income' ? t.amount > 0 : t.amount < 0)).length, ym };
  }

  function txnList(list, showBal, balMap) {
    if (!list.length) return '<p class="muted">거래가 없습니다.</p>';
    return `<ul class="list txns">${list.map(t => {
      const cat = t.transferAccountId ? `⇄ ${esc(acctName(t.transferAccountId))}` : t.transfer ? '⇄ (상대 미상)' : t.splits && t.splits.length ? '분할' : esc(catPath(t.categoryId));
      return `<li data-action="editTxn" data-id="${t.id}" class="clickable">
        <div class="t-main"><b>${esc(t.payee || (t.transferAccountId ? '이체' : '(거래처 없음)'))}</b>
        <small>${dayLabel(t.date)} · ${esc(acctLabel(t))}${cat ? ' · ' + cat : ''}${t.memo ? ' · ' + esc(t.memo) : ''}</small></div>
        <div class="right"><span class="${amtClass(t.amount)}">${money(t.amount)}</span>${showBal ? `<small>${money(balMap[t.id])}</small>` : ''}</div></li>`;
    }).join('')}</ul>`;
  }

  // ---------- 계좌 ----------
  function viewAccounts() {
    const bal = balances();
    const list = accounts(ui.showClosed);
    const groups = UI_TYPES.map(([k, label]) => ({ k, label, items: list.filter(a => acctKind(a) === k) })).filter(g => g.items.length);
    const ym = thisMonth();
    return `<header class="page-h"><h1>계좌·카드</h1><div class="row gap wrap"><label class="chk"><input type="checkbox" id="showClosed" ${ui.showClosed ? 'checked' : ''}> 해지 계좌 보기</label><button class="btn" data-action="addCard">＋ 카드 추가</button><button class="btn primary" data-action="editAccount">＋ 계좌 추가</button></div></header>
    ${groups.map(g => {
      // 체크카드는 잔액이 없다(돈은 연결 계좌에 있다). 대신 이번 달 사용액을 보여 준다
      const chk = g.k === 'check';
      const val = a => (chk ? -cardSpent(a.id, ym) : bal[a.id].total);
      const sum = g.items.reduce((s, a) => s + val(a), 0);
      return `<section class="card"><div class="card-h"><h2>${g.label}</h2><span>${chk ? '<small class="muted">이번 달 사용 </small>' : ''}<b class="${amtClass(sum)}">${money(chk ? -sum : sum)}</b></span></div>
      <ul class="list">${g.items.map(a => `<li class="clickable" data-action="openAccount" data-id="${a.id}">
        <div><b>${esc(a.name)}</b>${a.closed ? ' <span class="tag">해지</span>' : ''}<small>${chk ? '→ ' + esc(S.get('accounts', a.linkedAccountId) ? acctName(a.linkedAccountId) : '연결 계좌 없음') + (a.note ? ' · ' + esc(a.note) : '') : a.type === 'invest' && bal[a.id].holdings ? `예수금 ${money(bal[a.id].bal)} · 평가 ${money(bal[a.id].holdings)}` : a.note ? esc(a.note) : ''}</small></div>
        <div class="right"><span class="${amtClass(val(a))}">${money(chk ? -val(a) : val(a))}</span><button class="btn sm ghost" data-action="editAccount" data-id="${a.id}" title="수정">✎</button></div></li>`).join('')}</ul></section>`;
    }).join('') || '<div class="card"><p class="muted">계좌가 없습니다. 계좌를 추가하거나 설정에서 QIF를 가져오세요.</p></div>'}`;
  }
  afterRender.accounts = () => { const c = $('#showClosed'); c && (c.onchange = () => { ui.showClosed = c.checked; rerender(); }); };

  // ---------- 거래 목록 ----------
  function viewRegister() {
    const accId = ui.regAccount;
    const acc = accId !== 'all' ? S.get('accounts', accId) : null;
    if (accId !== 'all' && !acc) ui.regAccount = 'all';
    let list = S.live('txns');
    let balMap = {};
    const chk = isCheck(acc); // 체크카드: 그 카드로 쓴 거래만 모아 보여 준다(잔액은 연결 계좌에 있다)
    if (acc) {
      list = list.filter(t => t.accountId === acc.id || t.cardId === acc.id);
      const asc = StoreUtil.sortTxns(list, S.data.txns);
      let run = +acc.openingBalance || 0; asc.forEach(t => { run += +t.amount || 0; balMap[t.id] = round2(run); });
    }
    const cal = ui.regView === 'cal';
    if (cal && (ui.regMonth === 'all' || ui.regMonth === 'range')) ui.regMonth = thisMonth();
    const range = ui.regMonth === 'range', noNav = ui.regMonth === 'all' || range;
    if (range) list = list.filter(t => (!ui.regFrom || t.date >= ui.regFrom) && (!ui.regTo || t.date <= ui.regTo));
    else if (ui.regMonth !== 'all') { const r = periodRange(ui.regMonth); list = list.filter(t => inRange(t, r)); }
    if (ui.regCat && ui.regCat !== 'none' && !cats().some(c => c.id === ui.regCat)) ui.regCat = '';
    if (ui.regCat) { // 분류로 거르기: 하위 분류와 분할 거래도 포함, 이체는 제외
      const ids = ui.regCat === 'none' ? null : new Set(descendants(ui.regCat));
      list = list.filter(t => !t.transferAccountId && !t.transfer && (ids ? ids.has(t.categoryId) || (t.splits || []).some(p => ids.has(p.categoryId)) : !t.categoryId && !(t.splits && t.splits.length)));
    }
    const q = ui.regSearch.trim().toLowerCase();
    if (q) list = list.filter(t => matchTerm(t, q));
    // 최신이 위. 같은 날짜 안에서도 나중 거래가 위에 와야 잔액이 아래에서 위로 이어진다.
    list = StoreUtil.sortTxns(list, S.data.txns, true);
    const ie = incomeExpense(list);
    const shown = list.slice(0, ui.regLimit);
    const bal = acc ? balances()[acc.id] : null;
    return `<header class="page-h"><h1>${acc ? esc(acc.name) : '거래 내역'}</h1><div class="row gap wrap">${acc ? (chk ? `<span><small class="muted">이번 달 사용 </small><b class="big neg">${money(cardSpent(acc.id, thisMonth()))}</b></span>` : `<b class="big ${amtClass(bal.total)}">${money(bal.total)}</b>`) + `<button class="btn sm" data-action="editAccount" data-id="${acc.id}">${acc.type === 'card' ? '카드 수정' : '계좌 수정'}</button>` : ''}<button class="btn sm" data-action="smsImport">💬 문자 붙여넣기</button></div></header>
    <div class="toolbar card">
      <select id="regAccount"><option value="all">전체 계좌</option>${accounts(true).map(a => `<option value="${a.id}" ${a.id === accId ? 'selected' : ''}>${esc(a.name)}${a.closed ? ' (해지)' : ''}</option>`).join('')}</select>
      <div class="monthnav"><button class="btn sm ghost" data-action="regMonth" data-d="-1" ${noNav ? 'disabled' : ''}>‹</button>
        <select id="regMonthSel"><option value="all" ${ui.regMonth === 'all' ? 'selected' : ''}>전체 기간</option><option value="range" ${range ? 'selected' : ''}>직접 날짜…</option>${monthOptions(ui.regMonth)}</select>
        <button class="btn sm ghost" data-action="regMonth" data-d="1" ${noNav ? 'disabled' : ''}>›</button></div>
      <div class="seg"><button data-action="regView" data-v="list" class="${cal ? '' : 'on'}">목록</button><button data-action="regView" data-v="cal" class="${cal ? 'on' : ''}">달력</button></div>
      ${range ? `<span class="row gap reg-range"><input type="date" id="regFrom" aria-label="시작일" value="${ui.regFrom}"><span>~</span><input type="date" id="regTo" aria-label="끝일" value="${ui.regTo}"></span>` : ''}
      <select id="regCat" aria-label="분류로 거르기">${catOptions(ui.regCat, true).replace('(분류 없음)', '전체 분류').replace('<option value="__new">＋ 새 분류 만들기…</option>', `<option value="none" ${ui.regCat === 'none' ? 'selected' : ''}>(분류 없음)</option>`)}</select>
      <input type="search" id="regSearch" placeholder="검색 (거래처·메모·분류·금액)" value="${esc(ui.regSearch)}">
    </div>
    ${acc && acc.type === 'invest' ? holdingsPanel(acc) : ''}
    <div class="summary-line"><span>${list.length.toLocaleString()}건</span><span>수입 <b class="pos">${money(ie.inc)}</b></span><span>지출 <b class="neg">${money(ie.exp)}</b></span></div>
    ${cal ? calendarPanel(list) : ''}<section class="card flush${cal ? ' hidden' : ''}">${registerTable(shown, !!acc && !q && !chk && !ui.regCat, balMap)}
      ${list.length > shown.length ? `<div class="center pad"><button class="btn" data-action="more">더 보기 (${(list.length - shown.length).toLocaleString()}건 남음)</button></div>` : ''}</section>`;
  }
  // 달력 보기: 날짜별 지출·수입 합계. 날짜를 누르면 그날 거래가 아래에 나온다
  function calendarPanel(list) {
    const [from, to] = periodRange(ui.regMonth);
    const byDay = new Map(); list.forEach(t => { const a = byDay.get(t.date) || []; a.push(t); byDay.set(t.date, a); });
    if (!ui.calDay || ui.calDay < from || ui.calDay > to) ui.calDay = today() >= from && today() <= to ? today() : null;
    const short = n => (n >= 1e8 ? Math.round(n / 1e7) / 10 + '억' : n >= 1e4 ? Math.round(n / 1e3) / 10 + '만' : Math.round(n).toLocaleString('ko-KR'));
    const first = new Date(from + 'T00:00'), cells = [];
    for (let i = 0; i < first.getDay(); i++) cells.push('<div class="cal-cell empty"></div>');
    for (let d = new Date(first); dstr(d) <= to; d.setDate(d.getDate() + 1)) {
      const ds = dstr(d), ie = incomeExpense(byDay.get(ds) || []);
      cells.push(`<button type="button" class="cal-cell${ds === ui.calDay ? ' on' : ''}${ds === today() ? ' today' : ''}" data-action="calDay" data-d="${ds}" aria-label="${dayLabel(ds)}${ie.exp ? ' 지출 ' + money(ie.exp) : ''}${ie.inc ? ' 수입 ' + money(ie.inc) : ''}"><span class="cal-d${d.getDay() === 0 ? ' sun' : ''}">${d.getDate() === 1 || ds === from ? md(ds) : d.getDate()}</span>${ie.exp ? `<span class="neg">${short(ie.exp)}</span>` : ''}${ie.inc ? `<span class="pos">+${short(ie.inc)}</span>` : ''}</button>`);
    }
    const day = ui.calDay, dl = day ? StoreUtil.sortTxns(byDay.get(day) || [], S.data.txns, true) : [];
    return `<section class="card"><div class="cal-head">${[...'일월화수목금토'].map(w => `<div>${w}</div>`).join('')}</div><div class="cal-grid">${cells.join('')}</div></section>
    <section class="card"><div class="card-h"><h2>${day ? dayLabel(day) : '날짜를 누르면 그날 거래가 보입니다'}</h2>${day && accounts().length ? `<button class="btn sm" data-action="addOn" data-d="${day}">＋ 이 날 거래 입력</button>` : ''}</div>${day ? txnList(dl, false) : ''}</section>`;
  }
  function monthOptions(sel) {
    const sd = monthStart(), months = new Set([thisMonth()]); S.live('txns').forEach(t => t.date && months.add(StoreUtil.periodOf(t.date, sd)));
    if (sel && sel !== 'all' && sel !== 'range') months.add(sel);
    return [...months].sort().reverse().map(m => `<option value="${m}" ${m === sel ? 'selected' : ''}>${ymLabel(m)}</option>`).join('');
  }
  function registerTable(list, showBal, balMap) {
    if (!list.length) return '<p class="muted pad">거래가 없습니다.</p>';
    return `<table class="reg desktop-only"><thead><tr><th>날짜</th><th>계좌</th><th>거래처</th><th>분류</th><th>메모</th><th class="num">금액</th>${showBal ? '<th class="num">잔액</th>' : ''}<th></th></tr></thead><tbody>
      ${list.map(t => `<tr class="clickable" data-action="editTxn" data-id="${t.id}"><td>${t.date}</td><td>${esc(acctLabel(t))}</td><td>${esc(t.payee)}</td>
      <td>${t.transferAccountId ? '⇄ ' + esc(acctName(t.transferAccountId)) : t.transfer ? '⇄ (상대 미상)' : t.splits && t.splits.length ? '분할' : esc(catPath(t.categoryId))}</td><td class="memo">${esc(t.memo)}</td>
      <td class="num ${amtClass(t.amount)}">${money(t.amount, { unit: false })}</td>${showBal ? `<td class="num">${money(balMap[t.id], { unit: false })}</td>` : ''}<td>${t.cleared ? '✓' : ''}</td></tr>`).join('')}
    </tbody></table><div class="mobile-only">${txnList(list, showBal, balMap)}</div>`;
  }
  afterRender.register = () => {
    $('#regAccount').onchange = e => { ui.regAccount = e.target.value; ui.regLimit = 200; if (e.target.value !== 'all' && ui.regMonth === thisMonth()) ui.regMonth = 'all'; location.hash = '#/register/' + e.target.value; rerender(); };
    $('#regMonthSel').onchange = e => {
      if (e.target.value === 'range' && !ui.regFrom && !ui.regTo) { ui.regFrom = periodRange(thisMonth())[0]; ui.regTo = today(); } // 처음에는 이번 달 시작일~오늘
      ui.regMonth = e.target.value; ui.regLimit = 200; rerender();
    };
    $('#regCat').onchange = e => { ui.regCat = e.target.value; ui.regLimit = 200; rerender(); };
    ['regFrom', 'regTo'].forEach(k => { const el = $('#' + k); if (el) el.onchange = () => { ui[k] = el.value; ui.regLimit = 200; rerender(); }; });
    const s = $('#regSearch'); let t;
    s.oninput = () => { clearTimeout(t); t = setTimeout(() => { ui.regSearch = s.value; ui.regLimit = 200; rerender(); const n = $('#regSearch'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 300); };
  };
  function holdingsPanel(acc) {
    const hs = S.live('holdings').filter(h => h.accountId === acc.id);
    const total = hs.reduce((s, h) => s + h.qty * h.price, 0);
    return `<section class="card"><div class="card-h"><h2>보유 종목</h2><button class="btn sm" data-action="editHolding" data-acc="${acc.id}">＋ 종목 추가</button></div>
    ${hs.length ? `<table class="reg"><thead><tr><th>종목</th><th class="num">수량</th><th class="num">현재가</th><th class="num">평가액</th><th class="num">손익</th><th>가격 기준일</th></tr></thead><tbody>
    ${hs.map(h => { const v = h.qty * h.price, pl = h.cost ? v - h.qty * h.cost : null; return `<tr class="clickable" data-action="editHolding" data-id="${h.id}"><td><b>${esc(h.name)}</b> <small class="muted">${esc(h.ticker || '')}</small></td><td class="num">${(+h.qty).toLocaleString('ko-KR')}</td><td class="num">${money(h.price, { unit: false })}</td><td class="num">${money(v, { unit: false })}</td><td class="num ${pl == null ? '' : amtClass(pl)}">${pl == null ? '—' : money(pl, { unit: false, plus: true })}</td><td>${esc(h.priceDate || '')}</td></tr>`; }).join('')}
    <tr class="total"><td>합계</td><td></td><td></td><td class="num">${money(total, { unit: false })}</td><td></td><td></td></tr></tbody></table>` : '<p class="muted">보유 종목을 추가하면 평가액이 계좌 잔액에 합산됩니다.</p>'}</section>`;
  }

  // ---------- 통계 ----------
  function groupTotals(list, by) {
    const m = new Map();
    list.forEach(t => pieces(t, by).forEach(p => {
      let key = p.key;
      if (by === 'category' && key) { const c = S.get('categories', key); if (c && c.parentId && ui.repTop) key = c.parentId; }
      const label = by === 'payee' ? key : key ? catPath(key) : '(분류 없음)';
      const r = m.get(label) || { label, inc: 0, exp: 0 };
      if (p.amount > 0) r.inc += p.amount; else r.exp -= p.amount;
      m.set(label, r);
    }));
    return [...m.values()];
  }
  // 한 달 요약 글: 공유 창(카톡·문자·메일)으로 보내거나 복사한다
  function monthSummary(ym, by) {
    const list = monthTxns(ym), ie = incomeExpense(list), [a, b] = periodRange(ym);
    const top = groupTotals(list, by).filter(r => r.exp > 0).sort((x, y) => y.exp - x.exp).slice(0, 5);
    const bud = budgetRows(ym, 'category').concat(budgetRows(ym, 'payee')).filter(r => r.budget > 0);
    const bt = bud.reduce((s, r) => s + r.budget, 0), bs = bud.reduce((s, r) => s + r.spent, 0);
    const lines = [`[우리집 가계부] ${ymLabel(ym)} (${md(a)} ~ ${md(b)})`, `수입 ${money(ie.inc)}`, `지출 ${money(ie.exp)}`, `차액 ${money(ie.inc - ie.exp, { plus: true })}`];
    if (top.length) lines.push('', `지출 많은 순 (${by === 'payee' ? '거래처별' : '분류별'})`, ...top.map((r, i) => `${i + 1}. ${r.label} ${money(r.exp)}`));
    if (bt) lines.push('', `예산 ${money(bt)} 중 ${money(bs)} 사용 (${Math.round(bs / bt * 100)}%)`);
    return lines.join('\n');
  }
  async function shareMonth() {
    const text = monthSummary(ui.repMonth, ui.repBy);
    if (navigator.share) {
      try { await navigator.share({ text }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; } // 취소는 그대로 끝, 그 밖의 실패는 복사로
    }
    try { await navigator.clipboard.writeText(text); toast('요약을 복사했습니다. 카톡이나 문자에 붙여넣으세요', 3500); }
    catch (e) {
      openModal(`<div class="form"><div class="modal-h"><h2>요약</h2><button type="button" class="x" data-action="close">✕</button></div><p class="small">아래 글을 길게 눌러 복사하세요.</p><textarea rows="12" readonly style="width:100%">${esc(text)}</textarea></div>`);
    }
  }
  // 지난달과 비교. 아직 안 끝난 달은 지난달의 같은 날까지만 견준다(그래야 공평하다)
  function cmpExp(ym) {
    const [f, t] = periodRange(ym), [pf, pt] = periodRange(addMonths(ym, -1)), td = today();
    const partial = td >= f && td < t;
    let cur = monthTxns(ym), prev = monthTxns(addMonths(ym, -1));
    if (partial) { const cut = addPeriod(pf, 'daily', dayN(td) - dayN(f)); cur = cur.filter(x => x.date <= td); prev = prev.filter(x => x.date <= (cut < pt ? cut : pt)); }
    const a = incomeExpense(cur).exp, b = incomeExpense(prev).exp;
    return { cur, prev, a, b, diff: round2(a - b), has: prev.length > 0, label: partial ? '지난달 같은 때' : ym === thisMonth() ? '지난달' : '전달' };
  }
  const cmpNote = c => (!c.has ? '' : `<small>${c.label}보다 ${c.diff > 0 ? `<span class="neg">${money(c.diff)} 더 씀</span>` : c.diff < 0 ? `<span class="pos">${money(-c.diff)} 덜 씀</span>` : '같음'}${c.b && c.diff ? ` (${c.diff > 0 ? '+' : ''}${Math.round(c.diff / c.b * 100)}%)` : ''}</small>`);
  function viewReports() {
    const ym = ui.repMonth, list = monthTxns(ym), by = ui.repBy;
    const g = groupTotals(list, by);
    const exp = g.filter(r => r.exp > 0).sort((a, b) => b.exp - a.exp);
    const inc = g.filter(r => r.inc > 0).sort((a, b) => b.inc - a.inc);
    const totalExp = exp.reduce((s, r) => s + r.exp, 0), totalInc = inc.reduce((s, r) => s + r.inc, 0);
    const top = exp.slice(0, 9).map((r, i) => ({ label: r.label, value: r.exp, color: PALETTE[i] }));
    const rest = exp.slice(9).reduce((s, r) => s + r.exp, 0); if (rest) top.push({ label: '기타', value: rest, color: PALETTE[11] });
    const months = []; for (let i = 11; i >= 0; i--) { const m = addMonths(ym, -i); const ie = incomeExpense(monthTxns(m)); months.push({ label: ymLabel(m), short: `${+m.slice(5)}월`, inc: ie.inc, exp: ie.exp }); }
    const yearRows = yearTable(ui.repYear, by);
    const cmp = cmpExp(ym), pg = new Map(groupTotals(cmp.prev, by).map(r => [r.label, r.exp])), cg = new Map(groupTotals(cmp.cur, by).map(r => [r.label, r.exp]));
    const changes = !cmp.has ? [] : [...new Set([...pg.keys(), ...cg.keys()])].map(l => ({ label: l, a: cg.get(l) || 0, b: pg.get(l) || 0, d: round2((cg.get(l) || 0) - (pg.get(l) || 0)) })).filter(r => r.d).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 6);
    const fixedExp = Math.min(totalExp, incomeExpense(list.filter(t => t.scheduleId)).exp), fixedPct = totalExp ? Math.round(fixedExp / totalExp * 100) : 0;
    return `<header class="page-h"><h1>통계</h1>
      <div class="row gap wrap"><button class="btn sm" data-action="shareMonth" title="이번 달 요약을 카톡·문자·메일로 보내거나 복사">📤 요약 공유</button><div class="seg"><button data-action="repBy" data-v="category" class="${by === 'category' ? 'on' : ''}">분류별</button><button data-action="repBy" data-v="payee" class="${by === 'payee' ? 'on' : ''}">거래처별</button></div>
      <div class="monthnav"><button class="btn sm ghost" data-action="repMonth" data-d="-1">‹</button><b>${ymLabel(ym)}${rangeNote(ym)}</b><button class="btn sm ghost" data-action="repMonth" data-d="1">›</button></div></div></header>
    <section class="kpis three"><div class="kpi"><span>수입</span><b class="pos">${money(totalInc)}</b></div><div class="kpi"><span>지출</span><b class="neg">${money(totalExp)}</b>${cmpNote(cmp)}</div><div class="kpi"><span>차액</span><b class="${amtClass(totalInc - totalExp)}">${money(totalInc - totalExp, { plus: true })}</b></div></section>
    ${changes.length ? `<section class="card"><div class="card-h"><h2>${cmp.label}보다 달라진 지출</h2><small class="muted">${by === 'payee' ? '거래처별' : '분류별'} · 차이가 큰 순</small></div>
      <ul class="list compact">${changes.map(r => `<li><div><b>${esc(r.label)}</b><small>${money(r.b)} → ${money(r.a)}</small></div><div class="right"><span class="${r.d > 0 ? 'neg' : 'pos'}">${r.d > 0 ? '▲' : '▼'} ${money(Math.abs(r.d))}</span></div></li>`).join('')}</ul></section>` : ''}
    ${fixedExp > 0 ? `<section class="card"><div class="card-h"><h2>고정비와 변동비</h2></div>
      <div class="fv-bar"><i style="width:${fixedPct}%"></i></div>
      <div class="row gap wrap fv-leg"><span><i class="sw fv-fix"></i>고정비 <b>${money(fixedExp)}</b> (${fixedPct}%)</span><span><i class="sw fv-var"></i>변동비 <b>${money(totalExp - fixedExp)}</b> (${100 - fixedPct}%)</span></div>
      <p class="muted small">고정비는 고정비·정기거래에서 기록된 지출입니다.</p></section>` : ''}
    <div class="grid2">
      <section class="card"><div class="card-h"><h2>${by === 'payee' ? '거래처별' : '분류별'} 지출</h2>${by === 'category' ? `<label class="chk"><input type="checkbox" id="repTop" ${ui.repTop ? 'checked' : ''}> 대분류로 묶기</label>` : ''}</div>
        <div class="donut-wrap">${donut(top)}<ul class="legend-list">${top.map(t => `<li><i class="sw" style="background:${t.color}"></i><span>${esc(t.label)}</span><b>${totalExp ? Math.round(t.value / totalExp * 100) : 0}%</b></li>`).join('')}</ul></div></section>
      <section class="card"><div class="card-h"><h2>최근 12개월</h2></div>${barChart(months)}</section>
    </div>
    <div class="grid2">
      <section class="card"><div class="card-h"><h2>지출 상세</h2></div>${rankTable(exp, 'exp', totalExp)}</section>
      <section class="card"><div class="card-h"><h2>수입 상세</h2></div>${rankTable(inc, 'inc', totalInc)}</section>
    </div>
    <section class="card"><div class="card-h"><h2>연간 지출표</h2><select id="repYear">${yearOptions(ui.repYear)}</select></div><div class="scroll-x">${yearRows}</div></section>`;
  }
  function rankTable(rows, k, total) {
    if (!rows.length) return '<p class="muted">자료가 없습니다.</p>';
    return `<table class="reg"><tbody>${rows.map(r => `<tr class="clickable" data-action="drill" data-label="${esc(r.label)}"><td>${esc(r.label)}</td><td class="num">${money(r[k])}</td><td class="num muted">${(r[k] / total * 100).toFixed(1)}%</td></tr>`).join('')}</tbody></table>`;
  }
  function yearOptions(sel) {
    const ys = new Set([String(new Date().getFullYear())]); S.live('txns').forEach(t => t.date && ys.add(t.date.slice(0, 4)));
    return [...ys].sort().reverse().map(y => `<option ${y === sel ? 'selected' : ''}>${y}</option>`).join('');
  }
  function yearTable(year, by) {
    const ms = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`);
    const rows = new Map();
    ms.forEach((m, i) => groupTotals(monthTxns(m), by).forEach(r => { const net = r.exp - r.inc; if (!net) return; const x = rows.get(r.label) || { label: r.label, v: Array(12).fill(0) }; x.v[i] += net; rows.set(r.label, x); }));
    const arr = [...rows.values()].map(r => ({ ...r, sum: r.v.reduce((a, b) => a + b, 0) })).filter(r => r.sum > 0).sort((a, b) => b.sum - a.sum);
    if (!arr.length) return '<p class="muted">자료가 없습니다.</p>';
    const col = ms.map((_, i) => arr.reduce((s, r) => s + r.v[i], 0));
    const f = v => v ? Math.round(v).toLocaleString('ko-KR') : '';
    return `<table class="reg year"><thead><tr><th>항목</th>${ms.map((_, i) => `<th class="num">${i + 1}월</th>`).join('')}<th class="num">합계</th></tr></thead><tbody>
      ${arr.map(r => `<tr><td>${esc(r.label)}</td>${r.v.map(v => `<td class="num">${f(v)}</td>`).join('')}<td class="num"><b>${f(r.sum)}</b></td></tr>`).join('')}
      <tr class="total"><td>순지출 합계</td>${col.map(v => `<td class="num">${f(v)}</td>`).join('')}<td class="num">${f(col.reduce((a, b) => a + b, 0))}</td></tr></tbody></table>`;
  }
  afterRender.reports = () => {
    const t = $('#repTop'); t && (t.onchange = () => { ui.repTop = t.checked; rerender(); });
    $('#repYear').onchange = e => { ui.repYear = e.target.value; rerender(); };
  };

  // ---------- 예산 ----------
  function budgetRows(ym, by) {
    const list = monthTxns(ym);
    const budgets = S.live('budgets').filter(b => (b.kind || 'category') === by);
    const spentBy = new Map();
    list.forEach(t => pieces(t, by).forEach(p => spentBy.set(p.key, (spentBy.get(p.key) || 0) - p.amount)));
    const rows = new Map();
    budgets.forEach(b => {
      const keys = by === 'category' ? descendants(b.key) : [b.key];
      const spent = keys.reduce((s, k) => s + (spentBy.get(k) || 0), 0);
      rows.set(b.key, { key: b.key, id: b.id, label: by === 'category' ? catPath(b.key) || '(삭제된 분류)' : b.key, budget: +b.amount || 0, spent: round2(spent) });
    });
    // 예산이 없지만 이번 달 지출이 있는 항목
    spentBy.forEach((v, k) => {
      if (v <= 0 || !k) return;
      if (by === 'category') { if ([...rows.keys()].some(rk => descendants(rk).includes(k))) return; }
      else if (rows.has(k)) return;
      rows.set(k, { key: k, label: by === 'category' ? catPath(k) : k, budget: 0, spent: round2(v) });
    });
    return [...rows.values()].sort((a, b) => (b.budget > 0) - (a.budget > 0) || b.spent - a.spent);
  }
  function viewBudget() {
    const ym = ui.budMonth, by = ui.budBy;
    const rows = budgetRows(ym, by);
    const withB = rows.filter(r => r.budget > 0), without = rows.filter(r => !r.budget);
    const mb = monthBudget();
    const tb = mb || withB.reduce((s, r) => s + r.budget, 0), ts = mb ? incomeExpense(monthTxns(ym)).exp : withB.reduce((s, r) => s + r.spent, 0);
    const [pf, pt] = periodRange(ym);
    const elapsed = today() < pf ? 0 : today() > pt ? 1 : (dayN(today()) - dayN(pf) + 1) / (dayN(pt) - dayN(pf) + 1);
    const line = r => {
      const pct = r.budget ? r.spent / r.budget * 100 : 0;
      return `<li><div class="b-top"><b>${esc(r.label)}</b><span><span class="${r.spent > r.budget && r.budget ? 'neg' : ''}">${money(r.spent)}</span> / <input class="b-in" inputmode="numeric" data-key="${esc(r.key)}" value="${r.budget ? Math.round(r.budget).toLocaleString('ko-KR') : ''}" placeholder="예산"></span></div>
      ${r.budget ? `<div class="bar"><i style="width:${Math.min(100, pct)}%" class="${pct > 100 ? 'over' : pct > elapsed * 100 + 10 ? 'warn' : ''}"></i><em style="left:${elapsed * 100}%"></em></div><small class="muted">${pct > 100 ? `<span class="neg">${money(r.spent - r.budget)} 초과</span>` : `${money(r.budget - r.spent)} 남음`} · ${Math.round(pct)}%</small>` : ''}</li>`;
    };
    return `<header class="page-h"><h1>예산</h1><div class="row gap">
      <div class="seg"><button data-action="budBy" data-v="category" class="${by === 'category' ? 'on' : ''}">분류별</button><button data-action="budBy" data-v="payee" class="${by === 'payee' ? 'on' : ''}">거래처별</button></div>
      <div class="monthnav"><button class="btn sm ghost" data-action="budMonth" data-d="-1">‹</button><b>${ymLabel(ym)}${rangeNote(ym)}</b><button class="btn sm ghost" data-action="budMonth" data-d="1">›</button></div></div></header>
    <section class="kpis three"><div class="kpi"><span>월 예산</span><b>${money(tb)}</b></div><div class="kpi"><span>사용</span><b class="${ts > tb ? 'neg' : ''}">${money(ts)}</b><div class="bar"><i style="width:${tb ? Math.min(100, ts / tb * 100) : 0}%" class="${ts > tb ? 'over' : ''}"></i><em style="left:${elapsed * 100}%"></em></div></div><div class="kpi"><span>남은 예산</span><b class="${tb - ts < 0 ? 'neg' : 'pos'}">${money(tb - ts)}</b></div></section>
    <p class="muted small">예산은 매월 같은 금액이 적용됩니다. 금액 칸에 입력하면 바로 저장되고, 비우면 예산이 삭제됩니다. 막대의 세로선은 이번 달 경과 비율입니다.${by === 'category' ? ' 상위 분류 예산에는 하위 분류 지출이 포함됩니다.' : ''}</p>
    <section class="card"><div class="card-h"><h2>전체 월 예산</h2></div>
      <div class="row gap wrap"><input class="b-all" id="monthBudget" inputmode="numeric" aria-label="전체 월 예산" value="${mb ? Math.round(mb).toLocaleString('ko-KR') : ''}" placeholder="예: 800,000"><span>원</span></div>
      <p class="muted small">한 달에 쓸 돈을 한 줄로 정합니다. 정해 두면 위의 숫자와 홈의 ‘남은 예산 · 하루 쓸 금액’이 이 금액과 이번 달 지출 전체로 계산됩니다. 비우면 아래 항목별 예산의 합계를 씁니다. 홈의 빠른 입력에 “월 예산 80만원”이라고 적어도 됩니다.</p></section>
    <section class="card"><div class="card-h"><h2>예산 항목</h2><button class="btn sm" data-action="addBudget">＋ 항목 추가</button></div>${withB.length ? `<ul class="list budget">${withB.map(line).join('')}</ul>` : '<p class="muted">아래 목록에서 금액을 입력하거나 항목을 추가하세요.</p>'}</section>
    ${without.length ? `<section class="card"><div class="card-h"><h2>예산 없는 지출</h2></div><ul class="list budget">${without.map(line).join('')}</ul></section>` : ''}`;
  }
  afterRender.budget = () => {
    const all = $('#monthBudget');
    if (all) { all.onfocus = () => all.select(); all.onkeydown = e => { if (e.key === 'Enter') all.blur(); };
      all.onchange = () => { const v = Math.max(0, parseNum(all.value) || 0); setSetting('monthBudget', v); toast(v ? '전체 월 예산을 저장했습니다' : '전체 월 예산을 지웠습니다'); rerender(); }; }
    $$('.b-in').forEach(inp => {
      inp.onfocus = () => inp.select();
      inp.onchange = () => setBudget(ui.budBy, inp.dataset.key, parseNum(inp.value));
      inp.onkeydown = e => { if (e.key === 'Enter') inp.blur(); };
    });
  };
  function setBudget(kind, key, amount) {
    const b = S.live('budgets').find(x => (x.kind || 'category') === kind && x.key === key);
    if (!amount) { if (b) S.remove('budgets', b.id); }
    else S.upsert('budgets', { id: b ? b.id : undefined, kind, key, amount });
    rerender();
  }

  // ---------- 정기거래 ----------
  const dayName = d => (d >= 31 ? '말일' : d + '일');
  const lastDay = (y, m) => new Date(y, m + 1, 0).getDate();
  // 오늘(포함) 이후 처음 오는 "매달 day일". 그 달에 없는 날(31일 등)은 말일로 당긴다
  function nextOnDay(day, from = today()) {
    const y = +from.slice(0, 4), m = +from.slice(5, 7) - 1, mk = (yy, mm) => dstr(new Date(yy, mm, Math.min(day, lastDay(yy, mm))));
    const d = mk(y, m); return d >= from ? d : mk(y, m + 1);
  }
  // 다음 예정일. "매달 31일"이 2월에 28일로 당겨진 뒤에도 3월에는 다시 31일이 되게 day를 따른다
  function nextOf(s) {
    const n = addPeriod(s.nextDate, s.freq, s.interval || 1);
    if (!s.day || (s.freq !== 'monthly' && s.freq !== 'yearly')) return n;
    const y = +n.slice(0, 4), m = +n.slice(5, 7) - 1;
    return dstr(new Date(y, m, Math.min(s.day, lastDay(y, m))));
  }
  const isExpenseSched = s => s.template && s.template.amount < 0 && !s.template.transferAccountId && !s.template.transfer;
  const isSimpleFixed = s => isExpenseSched(s) && s.freq === 'monthly' && (s.interval || 1) === 1 && !(s.template.splits && s.template.splits.length);
  function saveFixed(o) {
    const old = o.id ? S.get('schedules', o.id) : null;
    const tpl = Object.assign({ memo: '', cleared: false, splits: null, transferAccountId: null, transfer: false }, old ? old.template : {}, { amount: -Math.abs(o.amount), payee: o.name, categoryId: o.catId || null }, resolveCard(o.acc));
    const sameDay = old && (old.day || +old.nextDate.slice(8)) === o.day;
    S.upsert('schedules', { id: o.id, template: tpl, freq: 'monthly', interval: 1, day: o.day, autoPost: !!o.auto, paused: !!o.paused, endDate: old ? old.endDate || null : null, nextDate: sameDay ? old.nextDate : nextOnDay(o.day) });
  }
  function viewSchedules() {
    const list = S.live('schedules').sort((a, b) => (a.nextDate < b.nextDate ? -1 : 1));
    const perMonth = s => { const v = -s.template.amount, n = s.interval || 1; return s.freq === 'monthly' ? v / n : s.freq === 'yearly' ? v / 12 / n : s.freq === 'weekly' ? v * 52 / 12 / n : v * 365 / 12 / n; };
    const act = list.filter(s => !s.paused && isExpenseSched(s)), total = Math.round(act.reduce((t, s) => t + perMonth(s), 0));
    const when = s => (s.freq === 'monthly' && (s.interval || 1) === 1 ? '매달 ' + dayName(s.day || +s.nextDate.slice(8)) : FREQ[s.freq] + (s.interval > 1 ? ` (${s.interval}회마다)` : ''));
    const acc = t => { const c = t.cardId && S.get('accounts', t.cardId); return c ? c.name : acctName(t.accountId); };
    return `<header class="page-h"><h1>고정비 · 정기거래</h1><div class="row gap wrap"><button class="btn primary" data-action="editFixed">＋ 고정비 추가</button><button class="btn" data-action="editSchedule" title="수입·이체, 매주·매년 반복, 종료일 등을 자세히 정합니다">＋ 자세히 추가</button></div></header>
    ${act.length ? `<section class="kpis three"><div class="kpi"><span>매달 고정비</span><b class="neg">${money(-total)}</b><small>${act.length}건 · 일시 중지 제외</small></div></section>` : ''}
    <p class="muted small">월세·통신비·구독료처럼 매달 나가는 돈을 등록해 두면 지정한 날에 자동으로 기록됩니다. ‘자동 기록’을 끈 항목은 [기록]을 눌러 입력합니다. 홈의 빠른 입력에 “매달 25일 넷플릭스 17000원”처럼 적어도 등록됩니다.</p>
    <section class="card">${list.length ? `<ul class="list">${list.map(s => `<li class="clickable" data-action="${isSimpleFixed(s) ? 'editFixed' : 'editSchedule'}" data-id="${s.id}">
      <div><b>${esc(s.template.payee || (s.template.transferAccountId ? '이체' : '정기거래'))}</b>${s.autoPost ? ' <span class="tag">자동</span>' : ''}${s.paused ? ' <span class="tag gray">중지</span>' : ''}
      <small>${when(s)} · 다음 ${s.nextDate}${s.endDate ? ` · ~${s.endDate}` : ''} · ${esc(acc(s.template))}${s.template.transferAccountId ? ' → ' + esc(acctName(s.template.transferAccountId)) : ''}${s.template.categoryId && catPath(s.template.categoryId) ? ' · ' + esc(catPath(s.template.categoryId)) : ''}</small></div>
      <div class="right"><span class="${amtClass(s.template.amount)}">${money(s.template.amount)}</span>${!s.paused ? `<button class="btn sm" data-action="postSchedule" data-id="${s.id}">기록</button><button class="btn sm ghost" data-action="skipSchedule" data-id="${s.id}">건너뛰기</button>` : ''}</div></li>`).join('')}</ul>` : '<p class="muted">등록한 고정비가 없습니다. [＋ 고정비 추가]를 눌러 보세요.</p>'}</section>`;
  }
  // 고정비 간단 입력: 이름·금액·분류·매달 며칠·계좌만 묻는다
  function editFixed(id, seed) {
    if (!accounts().length) { toast('먼저 계좌를 추가하세요'); return; }
    const sc = id ? S.get('schedules', id) : null, t = sc ? sc.template : Object.assign({ amount: 0 }, seed || {});
    const day = sc ? (sc.day || +sc.nextDate.slice(8)) : +today().slice(8);
    const accId = t.cardId && S.get('accounts', t.cardId) ? t.cardId : t.accountId || localStorage.getItem('gagyebu.lastAccount');
    const days = Array.from({ length: 31 }, (_, i) => i + 1);
    openModal(`<form id="fixForm" class="form" autocomplete="off"><div class="modal-h"><h2>${id ? '고정비 수정' : '고정비 추가'}</h2><button type="button" class="x" data-action="close">✕</button></div>
      <label><span>이름</span><input name="name" required value="${esc(t.payee || '')}" placeholder="예: 월세, 통신비, 넷플릭스" ${id ? '' : 'autofocus'}></label>
      <label class="amount-field"><span>금액</span><input name="amount" inputmode="decimal" required value="${t.amount ? Math.abs(t.amount).toLocaleString('ko-KR') : ''}" placeholder="0"><em>원</em></label>
      <label><span>분류</span><select name="categoryId">${catOptions(t.categoryId).replace('<option value="__new">＋ 새 분류 만들기…</option>', '')}</select></label>
      <div class="two"><label><span>매달</span><select name="day">${days.map(d => `<option value="${d}" ${d === Math.min(day, 31) ? 'selected' : ''}>${d === 31 ? '말일' : d + '일'}</option>`).join('')}</select></label>
        <label><span>계좌·카드</span><select name="acc">${accounts().map(a => `<option value="${a.id}" ${a.id === accId ? 'selected' : ''}>${esc(a.name)}${isCheck(a) ? ' (체크)' : ''}</option>`).join('')}</select></label></div>
      <label class="chk"><input type="checkbox" name="auto" ${!sc || sc.autoPost ? 'checked' : ''}> 지정한 날에 자동으로 기록</label>
      ${id ? `<label class="chk"><input type="checkbox" name="paused" ${sc.paused ? 'checked' : ''}> 일시 중지</label>` : ''}
      <p class="muted small">29·30일은 그 날이 없는 달에 말일로 기록됩니다.${id ? ' 수입·이체나 매주·매년 반복은 [자세히]에서 정합니다.' : ''}</p>
      <div class="modal-f">${id ? `<button type="button" class="btn danger" data-action="deleteSchedule" data-id="${id}">삭제</button><button type="button" class="btn" data-action="editSchedule" data-id="${id}">자세히</button>` : ''}<button class="btn primary">저장</button></div></form>`,
      card => {
        const f = $('#fixForm', card);
        f.amount.oninput = () => { const n = f.amount.value.replace(/[^\d]/g, ''); f.amount.value = n ? (+n).toLocaleString('ko-KR') : ''; };
        f.name.onchange = () => { if (!f.categoryId.value) { const g = guessPayee({ payee: f.name.value.trim(), memo: '', kind: 'expense' }); if (g.catId) f.categoryId.value = g.catId; } };
        f.onsubmit = e => {
          e.preventDefault();
          const amount = +f.amount.value.replace(/[^\d.]/g, '');
          if (!amount) { toast('금액을 넣어 주세요'); f.amount.focus(); return; }
          saveFixed({ id, name: f.name.value.trim(), amount, catId: f.categoryId.value, day: +f.day.value, acc: f.acc.value, auto: f.auto.checked, paused: !!(f.paused && f.paused.checked) });
          closeModal(); runAutoSchedules(); rerender(); toast('고정비를 저장했습니다');
        };
      });
  }
  function postSchedule(id, silent) {
    const s = S.get('schedules', id); if (!s || s.paused) return;
    saveTxn(Object.assign({}, s.template, { id: undefined, date: s.nextDate, scheduleId: s.id, cleared: false }), null, true);
    s.nextDate = nextOf(s);
    if (s.endDate && s.nextDate > s.endDate) s.paused = true;
    S.upsert('schedules', s, { silent: true });
    S.save();
    if (!silent) { toast('정기거래를 기록했습니다'); rerender(); }
  }
  function runAutoSchedules() {
    let n = 0;
    S.live('schedules').forEach(s => { let guard = 0; while (s.autoPost && !s.paused && s.nextDate <= today() && guard++ < 60) { postSchedule(s.id, true); n++; } });
    if (n) toast(`정기거래 ${n}건을 자동 기록했습니다`);
  }

  // ---------- 설정 ----------
  function viewSettings() {
    const conn = Sync.connected();
    return `<header class="page-h"><h1>설정</h1></header>
    <section class="card"><div class="card-h"><h2>드롭박스 동기화</h2><span class="tag ${conn ? '' : 'gray'}">${conn ? '연결됨' : '연결 안 됨'}</span></div>
      ${conn ? `<p>PC와 휴대폰이 같은 드롭박스 파일(<code>앱/…/ledger.json</code>)을 함께 씁니다. 변경 후 몇 초 뒤, 그리고 앱을 열 때마다 자동으로 동기화됩니다.</p>
        <p class="muted small">마지막 동기화: ${Sync.lastSync ? new Date(Sync.lastSync).toLocaleString('ko-KR') : '없음'}${Sync.state === 'error' ? ` · <span class="neg">${esc(Sync.message)}</span>` : ''}</p>
        <div class="row gap"><button class="btn primary" data-action="syncNow">지금 동기화</button><button class="btn" data-action="dbxDisconnect">연결 해제</button></div>${encBlock()}`
      : `<ol class="steps small">
          <li><a href="https://www.dropbox.com/developers/apps/create" target="_blank" rel="noopener">드롭박스 개발자 페이지</a>에서 <b>Scoped access → App folder</b>로 앱을 만듭니다.</li>
          <li><b>Permissions</b> 탭에서 <code>files.content.write</code>, <code>files.content.read</code>를 체크하고 Submit.</li>
          <li><b>Settings</b> 탭의 OAuth 2 Redirect URIs에 <code>${esc(location.origin + location.pathname)}</code> 를 추가합니다.</li>
          <li>같은 탭의 <b>App key</b>를 아래에 붙여넣고 연결합니다. (휴대폰에서도 같은 App key로 한 번 연결)</li></ol>
        <div class="row gap"><input id="appKey" placeholder="App key" value="${esc(Sync.cfg.appKey || '')}"><button class="btn primary" data-action="dbxConnect">드롭박스 연결</button></div>`}
    </section>
    <section class="card"><div class="card-h"><h2>한 달 시작일 (월급일)</h2></div>
      <p class="small">월급일을 정하면 홈·통계·예산·달력의 “한 달”이 그날부터 다음 달 전날까지로 바뀝니다. 예: 25일 → 매달 25일부터 다음 달 24일까지.</p>
      <div class="row gap wrap"><select id="monthStart">${Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}" ${monthStart() === i + 1 ? 'selected' : ''}>매달 ${i + 1}일${i ? '' : ' (달력 그대로)'}</option>`).join('')}</select>
        <span class="muted small">지금 주기: ${ymLabel(thisMonth())} = ${periodRange(thisMonth()).map(md).join(' ~ ')}</span></div>
      <p class="muted small">이 설정은 드롭박스로 다른 기기에도 전달됩니다. 다른 기기도 v1.6.0 이상이어야 적용됩니다.</p></section>
    ${lookCard()}
    ${shareCard()}
    ${fxCard()}
    ${lockCard()}
    <section class="card"><div class="card-h"><h2>SplashMoney 가져오기 (QIF)</h2></div>
      <p class="small">SplashMoney Desktop에서 <b>File → Export → QIF</b>로 계좌별 파일을 만든 뒤, <b>모든 파일을 한 번에</b> 선택하세요. 계좌 간 이체가 자동으로 짝지어지고, 이미 있는 거래는 건너뜁니다.</p>
      <div class="row gap"><input type="file" id="qifFiles" accept=".qif,.QIF,text/plain" multiple></div>
      <div id="importPreview"></div></section>
    <section class="card"><div class="card-h"><h2>분류 관리</h2><span class="row gap"><button class="btn sm" data-action="addPresetCats" title="식생활·이동·주거 등 6묶음 20개 분류를 넣습니다">기본 분류 넣기</button><button class="btn sm" data-action="editCategory">＋ 분류 추가</button></span></div>
      <p class="muted small">[기본 분류 넣기]는 식생활·이동·주거·쇼핑·생활·건강·여가·사람·관계·돈·기타의 6묶음 20개 분류를 넣습니다. 지금 있는 분류와 거래는 그대로 두고, 같은 이름이 있으면 건너뜁니다. 넣어 두면 “커피”, “주유”, “넷플릭스” 같은 낱말로 분류를 자동으로 골라 줍니다.</p>${categoryList()}</section>
    <section class="card"><div class="card-h"><h2>백업·내보내기</h2></div>
      <div class="row gap wrap"><button class="btn" data-action="exportJson">전체 백업 (JSON)</button><button class="btn" data-action="exportCsv">거래 내역 (CSV, 엑셀용)</button>
      <label class="btn">백업 불러오기<input type="file" id="restoreFile" accept=".json" hidden></label></div>
      <p class="muted small">데이터는 이 기기(브라우저)와 본인 드롭박스에만 저장됩니다. 드롭박스에는 매월 1회 <code>backup/</code> 폴더에 백업본도 남습니다.</p>
      <details><summary class="small">위험 영역</summary><button class="btn danger sm" data-action="wipe">이 기기의 데이터 모두 지우기</button></details></section>
    <p class="muted small center">우리집 가계부 v${APP_VERSION} · 거래 ${S.live('txns').length.toLocaleString()}건 · 계좌 ${accounts(true).length}개</p>`;
  }
  // 화면 모드·강조색·글씨 크기: 기기마다 다르게 쓰는 값이라 localStorage에만 둔다(동기화하지 않는다)
  const LOOK = { theme: [['auto', '자동'], ['light', '밝게'], ['dark', '어둡게']], accent: [['navy', '남색', '#1f3a5f'], ['green', '초록', '#1f5a44'], ['purple', '보라', '#45306c'], ['brown', '갈색', '#5c3d20']], font: [['normal', '보통'], ['large', '크게'], ['xlarge', '아주 크게']] };
  function getLook() { let o = {}; try { o = JSON.parse(localStorage.getItem('gagyebu.look') || '{}') || {}; } catch (e) {} return { theme: o.theme || 'auto', accent: o.accent || 'navy', font: o.font || 'normal' }; }
  function applyLook() {
    const o = getLook(), r = document.documentElement;
    const set = (k, v, def) => (v === def ? r.removeAttribute(k) : r.setAttribute(k, v));
    set('data-theme', o.theme, 'auto'); set('data-accent', o.accent, 'navy'); set('data-font', o.font, 'normal');
    const mc = document.querySelector('meta[name="theme-color"]'); if (mc) mc.content = (LOOK.accent.find(a => a[0] === o.accent) || LOOK.accent[0])[2];
  }
  function setLook(key, value) {
    if (!LOOK[key] || !LOOK[key].some(x => x[0] === value)) return;
    const o = getLook(); o[key] = value;
    try { localStorage.setItem('gagyebu.look', JSON.stringify(o)); } catch (e) { toast('이 브라우저에서는 설정을 저장할 수 없습니다'); }
    applyLook(); rerender();
  }
  function lookCard() {
    const o = getLook();
    const seg = (key, label) => `<div class="look-row"><span>${label}</span><div class="seg">${LOOK[key].map(([v, name, color]) => `<button data-action="setLook" data-k="${key}" data-v="${v}" class="${o[key] === v ? 'on' : ''}" aria-pressed="${o[key] === v}">${color ? `<i class="swatch" style="background:${color}"></i>` : ''}${name}</button>`).join('')}</div></div>`;
    return `<section class="card"><div class="card-h"><h2>화면</h2></div>
      ${seg('theme', '밝기')}${seg('accent', '색')}${seg('font', '글씨 크기')}
      <p class="muted small">이 기기에만 적용됩니다. PC와 휴대폰을 서로 다르게 둘 수 있습니다.</p></section>`;
  }
  function shareCard() {
    return `<section class="card"><div class="card-h"><h2>문자·사진을 공유로 받기</h2></div>
      <p class="small">안드로이드 폰에서 이 앱을 <b>홈 화면에 설치</b>해 두면, 문자 앱에서 결제 문자를 길게 눌러 <b>공유 → 우리집 가계부</b>를 고르는 것만으로 문자 창이 내용이 채워진 채 열립니다. 결제 화면 스크린샷도 갤러리에서 같은 방법으로 보낼 수 있습니다. 내용을 확인하고 [기록]을 누르면 됩니다.</p>
      <p class="muted small">공유로 받은 글과 사진은 이 기기 안에서만 처리합니다. 아이폰은 웹앱이 공유를 받을 수 없어서, 문자를 복사한 뒤 [💬 문자 붙여넣기] → [📋 클립보드에서 붙여넣기]를 쓰거나 [📷 사진에서 읽기]를 씁니다. 공유 목록에 앱이 안 보이면 앱을 지웠다가 다시 설치해 보세요.</p></section>`;
  }
  function fxCard() {
    const fx = fxRates(), at = getSetting('fxDate');
    return `<section class="card"><div class="card-h"><h2>외화 환율</h2><button class="btn sm" data-action="fxFetch">환율 새로 받기</button></div>
      <p class="small">빠른 입력에 “커피 $12.50”, “700엔”처럼 적거나 해외 결제 문자를 붙여넣으면 이 환율로 원화 금액을 계산합니다. 카드사가 실제로 청구하는 금액과는 조금 다를 수 있습니다.</p>
      <div class="fx-grid">${FX_CUR.map(([c, name, per, unit]) => `<label><span>${name} ${per}${unit}</span><span class="row gap"><input class="fx-in" data-cur="${c}" data-per="${per}" inputmode="decimal" value="${fx[c] ? (Math.round(fx[c] * per * 100) / 100).toLocaleString('ko-KR') : ''}" placeholder="직접 입력"><em>원</em></span></label>`).join('')}</div>
      <p class="muted small">${at && +at.amount ? '받은 때: ' + new Date(+at.amount).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) + ' · ' : ''}[환율 새로 받기]를 누를 때만 공개 환율 서비스(open.er-api.com)에 접속합니다. 가계부 내용은 보내지 않습니다. 인터넷이 없으면 저장된 환율을 그대로 씁니다.</p></section>`;
  }
  async function fxFetch() {
    toast('환율을 받는 중…');
    try {
      const res = await fetch('https://open.er-api.com/v6/latest/KRW', { cache: 'no-store' });
      const j = await res.json();
      if (!res.ok || j.result !== 'success' || !j.rates) throw new Error('응답이 올바르지 않습니다');
      let n = 0;
      FX_CUR.forEach(([c]) => { const r = +j.rates[c]; if (r > 0) { setSetting('fx' + c, Math.round(1 / r * 10000) / 10000, { silent: true }); n++; } });
      if (!n) throw new Error('환율이 들어 있지 않습니다');
      setSetting('fxDate', Date.now(), { silent: true }); S.save(); rerender(); toast('환율을 새로 받았습니다');
    } catch (e) { toast('환율을 받지 못했습니다. 저장된 환율을 그대로 씁니다. (' + (e && e.message ? e.message : e) + ')', 4000); }
  }
  function categoryList() {
    const usage = new Map(); S.live('txns').forEach(t => { if (t.categoryId) usage.set(t.categoryId, (usage.get(t.categoryId) || 0) + 1); (t.splits || []).forEach(s => s.categoryId && usage.set(s.categoryId, (usage.get(s.categoryId) || 0) + 1)); });
    const tree = catTree();
    if (!tree.length) return '<p class="muted">분류가 없습니다.</p>';
    const row = (c, cls, label) => `<li class="clickable ${cls}" data-action="editCategory" data-id="${c.id}"><span>${esc(label || c.name)}</span><small class="muted">${c.group && !usage.get(c.id) ? '' : (usage.get(c.id) || 0) + '건'}</small></li>`;
    return `<ul class="list compact">${tree.map(g => row(g.top, g.kids.length ? 'cat-top' : '') + g.kids.map(k => row(k, 'cat-kid') + cats().filter(c => c.parentId === k.id).map(x => row(x, 'cat-kid', k.name + ' › ' + x.name)).join('')).join('')).join('')}</ul>`;
  }
  afterRender.settings = () => {
    const f = $('#qifFiles'); if (f) f.onchange = () => previewImport([...f.files]);
    const r = $('#restoreFile'); if (r) r.onchange = () => restoreBackup(r.files[0]);
    const ms = $('#monthStart'); if (ms) ms.onchange = () => {
      setSetting('monthStart', +ms.value);
      resetMonths(); rerender(); toast('한 달 시작일을 바꿨습니다');
    };
    $$('.fx-in').forEach(inp => { inp.onchange = () => { const v = parseNum(inp.value); setSetting('fx' + inp.dataset.cur, v > 0 ? Math.round(v / +inp.dataset.per * 10000) / 10000 : 0); rerender(); toast('환율을 저장했습니다'); }; });
    const li = $('#lockIdle'); if (li) li.onchange = () => { Lock.setIdleMin(li.value); toast('자동 잠금 시간을 바꿨습니다'); };
  };
  // 드롭박스 파일 암호화 (드롭박스 카드 안)
  function encBlock() {
    if (!Crypt.supported()) return '';
    const on = Sync.encrypted(), issue = Sync.encIssue;
    let body;
    if (issue === 'need-pass' || issue === 'wrong-pass') body = `<p class="neg small">${issue === 'need-pass' ? '드롭박스 파일이 암호화되어 있습니다. 다른 기기에서 정한 암호 문구를 입력해야 동기화됩니다.' : '다른 기기에서 암호 문구를 바꿨습니다. 새 암호 문구를 입력해야 동기화됩니다.'}</p>
      <div class="row gap"><button class="btn primary" data-action="encSetup" data-mode="join">암호 문구 입력</button></div>`;
    else if (issue === 'remote-plain') body = `<p class="neg small">드롭박스 파일의 암호화가 풀려 있습니다. 다른 기기에서 암호화를 껐다면 이 기기에서도 끄세요. 끈 적이 없다면 다시 암호화하세요.</p>
      <div class="row gap wrap"><button class="btn" data-action="encOff">이 기기에서도 끄기</button><button class="btn primary" data-action="encRe">다시 암호화</button></div>`;
    else if (on) body = `<div class="row gap wrap"><button class="btn" data-action="encSetup" data-mode="change">암호 문구 변경</button><button class="btn" data-action="encOff">암호화 끄기</button></div>`;
    else body = `<div class="row gap"><button class="btn" data-action="encSetup" data-mode="new">암호화 켜기</button></div>`;
    return `<div class="subsec"><div class="card-h"><h3>드롭박스 파일 암호화</h3><span class="tag ${on && !issue ? '' : 'gray'}">${issue ? '확인 필요' : on ? '켜짐' : '꺼짐'}</span></div>
      <p class="small">드롭박스에 올리는 가계부 파일과 월별 백업을 암호 문구로 암호화합니다. 드롭박스 계정이 뚫려도 암호 문구 없이는 내용을 볼 수 없습니다.</p>${body}</div>`;
  }
  function encSetup(mode) {
    const join = mode === 'join';
    openModal(`<form id="encForm" class="form" autocomplete="off"><div class="modal-h"><h2>${join ? '암호 문구 입력' : mode === 'change' ? '암호 문구 변경' : '드롭박스 파일 암호화 켜기'}</h2><button type="button" class="x" data-action="close">✕</button></div>
      <label><span>${join ? '다른 기기에서 정한 암호 문구' : `새 암호 문구 (${Crypt.MIN_LENGTH}자 이상)`}</span><input name="pw" type="password" autocomplete="off" minlength="${Crypt.MIN_LENGTH}" required autofocus></label>
      ${join ? '' : '<label><span>암호 문구 확인</span><input name="pw2" type="password" autocomplete="off" required></label>'}
      <p class="neg small" id="encMsg" role="alert"></p>
      ${join ? '' : `<ul class="muted small steps"><li><b>모든 기기의 앱을 먼저 최신 버전으로 업데이트하세요.</b> 예전 버전은 암호화된 파일을 읽지 못해 동기화가 멈춥니다.</li>
        <li>다른 기기에서도 같은 암호 문구를 한 번씩 입력해야 합니다.</li>
        <li>암호 문구는 어디에도 저장되지 않아 되찾을 수 없습니다. 잊지 않을 곳에 적어 두세요.</li></ul>`}
      <div class="modal-f"><button class="btn primary">${join ? '확인' : '암호화해서 올리기'}</button></div></form>`,
      card => { $('#encForm', card).onsubmit = async e => {
        e.preventDefault(); const f = e.target, msg = $('#encMsg', card), btn = $('button.primary', f);
        if (!join && f.pw.value !== f.pw2.value) { msg.textContent = '암호 문구가 서로 다릅니다.'; return; }
        const label = btn.textContent; btn.disabled = true; btn.textContent = '처리 중…'; msg.textContent = '';
        try {
          const r = await Sync.setPassphrase(f.pw.value);
          closeModal(); rerender();
          toast({ joined: '암호 문구를 확인했습니다. 동기화합니다', changed: '암호 문구를 바꿨습니다', enabled: '드롭박스 파일을 암호화했습니다' }[r], 3500);
        } catch (err) { msg.textContent = err.message; btn.disabled = false; btn.textContent = label; }
      }; });
  }
  async function encOff() {
    if (!confirm('드롭박스의 가계부 파일을 암호화하지 않은 상태로 되돌립니다. 계속할까요?')) return;
    try { await Sync.disableEncryption(); toast('드롭박스 파일 암호화를 껐습니다'); } catch (e) { alert('끄지 못했습니다: ' + e.message); }
    rerender();
  }
  async function encRe() {
    try { await Sync.reEncrypt(); toast('다시 암호화해서 올렸습니다'); } catch (e) { alert('암호화하지 못했습니다: ' + e.message); }
    rerender();
  }
  function lockCard() {
    if (!Lock.supported()) return `<section class="card"><div class="card-h"><h2>앱 잠금</h2><span class="tag gray">사용 불가</span></div><p class="muted small">이 브라우저에서는 앱 잠금을 쓸 수 없습니다.</p></section>`;
    const on = Lock.enabled(), idle = Lock.idleMin();
    return `<section class="card"><div class="card-h"><h2>앱 잠금 <span class="muted small">(이 기기만)</span></h2><span class="tag ${on ? '' : 'gray'}">${on ? '켜짐' : '꺼짐'}</span></div>
      <p class="small">앱을 열 때 비밀번호를 묻습니다. 이 기기에만 적용되고, 다른 기기는 각자 따로 켭니다.</p>
      ${on ? `<p class="row gap small"><label for="lockIdle">자동 잠금</label><select id="lockIdle">${Lock.IDLE_CHOICES.map(m => `<option value="${m}" ${m === idle ? 'selected' : ''}>${m ? `${m}분 동안 쓰지 않으면` : '앱을 열 때만'}</option>`).join('')}</select></p>
        <div class="row gap wrap"><button class="btn primary" data-action="lockNow">지금 잠그기</button><button class="btn" data-action="lockSetup">비밀번호 변경</button><button class="btn" data-action="lockOff">잠금 끄기</button></div>`
      : `<div class="row gap"><button class="btn primary" data-action="lockSetup">비밀번호 설정</button></div>`}
      <p class="muted small">화면을 가리는 기능이며, 저장된 데이터를 암호화하지는 않습니다. 비밀번호를 잊으면 이 기기의 데이터를 지우고 드롭박스에서 다시 받아야 합니다.</p></section>`;
  }

  // QIF 가져오기 미리보기 → 확정
  let pendingImport = null;
  async function readText(file) {
    const buf = await file.arrayBuffer();
    const utf = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    if (!utf.includes('\uFFFD')) return utf;
    try { return new TextDecoder('euc-kr').decode(buf); } catch (e) { return utf; } // SplashMoney는 한글을 CP949로 저장
  }
  async function previewImport(files) {
    if (!files.length) return;
    const texts = await Promise.all(files.map(async f => ({ name: f.name, text: await readText(f) })));
    pendingImport = QIF.buildImport(texts, S.data, { uid });
    const s = pendingImport.summary;
    const byAcc = new Map(); pendingImport.txns.forEach(t => byAcc.set(t.accountId, (byAcc.get(t.accountId) || 0) + 1));
    const nameOf = id => (pendingImport.accounts.find(a => a.id === id) || S.get('accounts', id) || { name: '?' }).name;
    $('#importPreview').innerHTML = `<div class="import-box">
      <p><b>${s.files}개 파일</b> → 새 계좌 ${s.accountsNew}개, 거래 <b>${s.txns.toLocaleString()}건</b>, 새 분류 ${pendingImport.categories.length}개</p>
      <p class="small">이체 짝맞춤 ${s.transfersLinked}건${s.transfersUnknown ? ` · <span class="neg">상대 계좌 미상 이체 ${s.transfersUnknown}건</span>` : ''}${s.transfersOneSided ? ` · <span class="neg">짝 없는 이체 ${s.transfersOneSided}건</span>` : ''}${s.dupSkipped ? ` · 이미 있는 거래 ${s.dupSkipped}건 건너뜀` : ''}${s.badDates ? ` · <span class="neg">날짜 오류 ${s.badDates}건 제외</span>` : ''}</p>
      <ul class="list compact">${[...byAcc].map(([id, n]) => `<li><span>${esc(nameOf(id))}</span><small>${n.toLocaleString()}건</small></li>`).join('')}</ul>
      <div class="row gap"><button class="btn primary" data-action="confirmImport">가져오기</button><button class="btn" data-action="cancelImport">취소</button></div></div>`;
  }
  function confirmImport() {
    const p = pendingImport; if (!p) return;
    p.accounts.forEach(a => S.upsert('accounts', a, { silent: true }));
    p.categories.forEach(c => S.upsert('categories', c, { silent: true }));
    p.txns.forEach(t => S.upsert('txns', t, { silent: true }));
    (p.existingUpdates || []).forEach(u => S.upsert('txns', { id: u.id, transferAccountId: u.transferAccountId, transferTxnId: u.transferTxnId, transfer: false }, { silent: true }));
    p.openingUpdates.forEach(u => { const a = S.get('accounts', u.id); if (a && !a.openingBalance) S.upsert('accounts', { id: a.id, openingBalance: u.openingBalance }, { silent: true }); });
    S.save(); pendingImport = null;
    toast(`거래 ${p.txns.length.toLocaleString()}건을 가져왔습니다`);
    location.hash = '#/accounts';
  }

  function download(name, text, type) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function exportCsv() {
    const rows = [['날짜', '계좌', '거래처', '분류', '메모', '금액', '이체상대계좌', '확인']];
    S.live('txns').sort((a, b) => (a.date < b.date ? -1 : 1)).forEach(t => rows.push([t.date, acctName(t.accountId), t.payee || '', t.splits && t.splits.length ? '분할' : catPath(t.categoryId), t.memo || '', t.amount, t.transferAccountId ? acctName(t.transferAccountId) : '', t.cleared ? 'Y' : '']));
    const csv = '\uFEFF' + rows.map(r => r.map(v => { v = String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\r\n');
    download(`가계부_거래내역_${today()}.csv`, csv, 'text/csv');
  }
  async function restoreBackup(file) {
    if (!file) return;
    try {
      let text = await file.text();
      const h = Crypt.header(text);
      if (h) { // 암호화된 백업(드롭박스 backup 폴더에서 받은 파일)
        let plain = null;
        if (Sync.enc) { try { plain = await Crypt.decrypt(text, Sync.enc); } catch (e) {} }
        if (plain === null) {
          const p = prompt('암호화된 백업입니다. 암호 문구를 입력하세요'); if (!p) return;
          try { plain = await Crypt.decrypt(text, await Crypt.deriveKey(p, h.salt, h.iter)); } catch (e) { throw new Error('암호 문구가 맞지 않습니다'); }
        }
        text = plain;
      }
      const d = JSON.parse(text);
      if (!d.schema) throw new Error('형식 오류');
      const mode = confirm('백업을 현재 데이터와 합칠까요?\n[확인] 합치기  [취소] 그만두기');
      if (!mode) return;
      S.data = StoreUtil.merge(S.data, StoreUtil.normalize(d)); S.save();
      toast('백업을 합쳤습니다'); rerender();
    } catch (e) { alert('백업 파일을 읽지 못했습니다: ' + e.message); }
  }

  // ---------- 모달: 거래 ----------
  function openModal(html, onMount) {
    $('#modalCard').innerHTML = html; $('#modal').classList.remove('hidden'); document.body.classList.add('modal-open');
    onMount && onMount($('#modalCard'));
    const first = $('#modalCard [autofocus]'); first && setTimeout(() => first.focus(), 50);
  }
  function closeModal() { $('#modal').classList.add('hidden'); document.body.classList.remove('modal-open'); $('#modalCard').innerHTML = ''; }

  function txnForm(t, opts = {}) {
    const kind = t.transferAccountId || t.transfer ? 'transfer' : t.amount > 0 ? 'income' : 'expense';
    const accs = accounts(!!t.id);
    // 체크카드는 "카드 이름 (체크 → 통장)"으로 보여 주고, 이체의 받는 계좌에는 넣지 않는다
    const accSel = (id, name, blank) => `<select name="${name}">${blank ? `<option value="" ${!id ? 'selected' : ''}>(상대 계좌 미상)</option>` : ''}${accs.filter(a => !(blank && isCheck(a))).map(a => `<option value="${a.id}" ${a.id === id ? 'selected' : ''}>${esc(a.name)}${isCheck(a) ? ` (체크 → ${esc(S.get('accounts', a.linkedAccountId) ? acctName(a.linkedAccountId) : '연결 없음')})` : ''}</option>`).join('')}</select>`;
    const payees = [...payeeStats().entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 400);
    const splits = t.splits && t.splits.length ? t.splits : null;
    return `<form id="txnForm" class="form" autocomplete="off">
      <div class="modal-h"><h2>${opts.title || (t.id ? '거래 수정' : '거래 입력')}</h2><span class="row gap">${!t.id && !opts.title ? '<button type="button" class="btn sm ghost" id="voiceBtn" title="누르고 있는 동안 말하기">🎤 말하기</button><button type="button" class="btn sm ghost" data-action="smsImport" title="결제 문자 붙여넣기">💬 문자</button>' : ''}<button type="button" class="x" data-action="close">✕</button></span></div>
      ${!t.id && !opts.title ? `<div id="voiceBox" class="voice hidden"><div class="row gap"><input id="voiceText" aria-label="말한 내용" placeholder="예: 어제 스타벅스 신한카드로 만 이천 원"><button type="button" class="btn sm" id="voiceApply">채우기</button></div><small class="muted" id="voiceMsg" role="status"></small></div>` : ''}
      <div class="seg full" id="kindSeg">${[['expense', '지출'], ['income', '수입'], ['transfer', '이체']].map(([k, l]) => `<button type="button" data-kind="${k}" class="${k === kind ? 'on' : ''}">${l}</button>`).join('')}</div>
      <input type="hidden" name="kind" value="${kind}">
      <label class="amount-field"><span>금액</span><input name="amount" inputmode="decimal" required value="${t.amount ? Math.abs(t.amount).toLocaleString('ko-KR') : ''}" placeholder="0" autofocus><em>원</em></label>
      <div class="two"><label><span>날짜</span><input type="date" name="date" value="${t.date || today()}" required></label>
        <label><span id="accLabel">${kind === 'transfer' ? '보내는 계좌' : '계좌·카드'}</span>${accSel(txnCard(t) ? t.cardId : t.accountId, 'accountId')}</label></div>
      <label class="transfer-only"><span>받는 계좌</span>${accSel(t.transfer && !t.transferAccountId ? '' : t.transferAccountId || (accs.find(a => a.id !== t.accountId) || {}).id, 'transferAccountId', true)}</label>
      <label><span>거래처</span><input name="payee" list="payeeList" value="${esc(t.payee || '')}" placeholder="예: 교통_자동차, 이마트"><datalist id="payeeList">${payees.map(([p]) => `<option value="${esc(p)}">`).join('')}</datalist></label>
      <label class="cat-only ${splits ? 'hidden' : ''}"><span>분류</span><select name="categoryId">${catOptions(t.categoryId)}</select></label>
      <div class="splits cat-only ${splits ? '' : 'hidden'}" id="splitBox">${(splits || []).map(splitRow).join('')}<div class="row gap"><button type="button" class="btn sm" data-action="addSplit">＋ 분할 줄 추가</button><small id="splitSum" class="muted"></small></div></div>
      <label><span>메모</span><input name="memo" value="${esc(t.memo || '')}"></label>
      <div class="row between"><label class="chk"><input type="checkbox" name="cleared" ${t.cleared ? 'checked' : ''}> 확인됨(통장 대조)</label>
        <button type="button" class="btn sm ghost cat-only" data-action="toggleSplit">${splits ? '분할 해제' : '분할 거래'}</button></div>
      <div class="modal-f">${t.id ? `<button type="button" class="btn danger" data-action="deleteTxn" data-id="${t.id}">삭제</button>` : ''}
        ${!t.id && !opts.noContinue ? `<button type="submit" class="btn" name="again" value="1">저장 후 계속</button>` : ''}
        <button type="submit" class="btn primary">${opts.submitLabel || '저장'}</button></div>
    </form>`;
  }
  const splitRow = s => `<div class="split-row"><select class="sp-cat">${catOptions(s.categoryId)}</select><input class="sp-amt" inputmode="decimal" placeholder="금액" value="${s.amount ? Math.abs(s.amount).toLocaleString('ko-KR') : ''}"><input class="sp-memo" placeholder="메모" value="${esc(s.memo || '')}"><button type="button" class="x" data-action="rmSplit">✕</button></div>`;

  function mountTxnForm(card, t, onSubmit) {
    const f = $('#txnForm', card);
    const setKind = k => {
      f.kind.value = k; $$('#kindSeg button', card).forEach(b => b.classList.toggle('on', b.dataset.kind === k));
      card.classList.toggle('is-transfer', k === 'transfer');
      $('#accLabel', card).textContent = k === 'transfer' ? '보내는 계좌' : '계좌·카드';
    };
    setKind(f.kind.value);
    $$('#kindSeg button', card).forEach(b => (b.onclick = () => setKind(b.dataset.kind)));
    const fmtInput = inp => inp.addEventListener('input', () => {
      const raw = inp.value.replace(/[^0-9.]/g, ''); if (!raw) return;
      const [i, d] = raw.split('.'); inp.value = (+i).toLocaleString('ko-KR') + (d !== undefined ? '.' + d.slice(0, 2) : '');
    });
    fmtInput(f.amount);
    const updSum = () => { const sum = $$('.sp-amt', card).reduce((s, i) => s + parseNum(i.value), 0); const el = $('#splitSum', card); if (el) el.textContent = `분할 합계 ${money(sum)} / 금액 ${money(parseNum(f.amount.value))}`; };
    card.addEventListener('input', e => { if (e.target.classList.contains('sp-amt') || e.target === f.amount) updSum(); });
    $$('.sp-amt', card).forEach(fmtInput); updSum();
    card.addEventListener('change', e => {
      if (e.target.tagName === 'SELECT' && e.target.value === '__new') {
        const name = prompt('새 분류 이름 (하위 분류는 "상위:하위")'); if (!name) { e.target.value = ''; return; }
        const id = createCategoryPath(name);
        $$('select[name=categoryId], .sp-cat', card).forEach(s => { const v = s === e.target ? id : s.value; s.innerHTML = catOptions(v); });
      }
    });
    // 거래처를 고르면 지난번 분류·유형을 채워줌
    f.payee.addEventListener('change', () => {
      if (t.id) return;
      const st = payeeStats().get(f.payee.value.trim()); if (!st) return;
      if (st.transferAccountId) { setKind('transfer'); f.transferAccountId.value = st.transferAccountId; }
      else { setKind(st.sign > 0 ? 'income' : 'expense'); if (st.categoryId && !f.categoryId.value) f.categoryId.value = st.categoryId; }
      if (st.accountId && !opts_hasAccount) f.accountId.value = st.accountId;
    });
    const opts_hasAccount = !!t.accountId;
    mountVoice(card, f, setKind, updSum);
    card.addEventListener('click', e => {
      const a = e.target.closest('[data-action]'); if (!a) return;
      if (a.dataset.action === 'addSplit') { a.parentElement.insertAdjacentHTML('beforebegin', splitRow({})); fmtInput($$('.sp-amt', card).pop()); }
      if (a.dataset.action === 'rmSplit') { a.closest('.split-row').remove(); updSum(); }
      if (a.dataset.action === 'toggleSplit') {
        const box = $('#splitBox', card), on = box.classList.contains('hidden');
        box.classList.toggle('hidden', !on); f.categoryId.closest('label').classList.toggle('hidden', on);
        if (on && !$$('.split-row', card).length) { box.insertAdjacentHTML('afterbegin', splitRow({ categoryId: f.categoryId.value }) + splitRow({})); $$('.sp-amt', card).forEach(fmtInput); }
        a.textContent = on ? '분할 해제' : '분할 거래';
      }
    });
    f.onsubmit = e => {
      e.preventDefault();
      const kind = f.kind.value, amt = Math.abs(parseNum(f.amount.value));
      if (!amt) { alert('금액을 입력하세요'); return; }
      const sign = kind === 'income' ? 1 : -1;
      const rc = resolveCard(f.accountId.value);
      const rec = { id: t.id, accountId: rc.accountId, cardId: kind === 'transfer' ? null : rc.cardId, date: f.date.value, amount: round2(sign * amt), payee: f.payee.value.trim(), memo: f.memo.value.trim(), cleared: f.cleared.checked, categoryId: null, splits: null, transferAccountId: null, transfer: false };
      if (kind === 'transfer') {
        rec.transferAccountId = f.transferAccountId.value || null;
        rec.transfer = !rec.transferAccountId;
        if (rec.transferAccountId === rec.accountId) { alert('보내는 계좌와 받는 계좌가 같습니다'); return; }
      } else if (!$('#splitBox', card).classList.contains('hidden')) {
        const sp = $$('.split-row', card).map(r => ({ categoryId: $('.sp-cat', r).value || null, amount: round2(sign * parseNum($('.sp-amt', r).value)), memo: $('.sp-memo', r).value.trim() })).filter(s => s.amount);
        const sum = round2(sp.reduce((s, x) => s + x.amount, 0));
        if (Math.abs(sum - rec.amount) > 0.009) { alert(`분할 합계(${money(sum)})가 금액(${money(rec.amount)})과 다릅니다`); return; }
        rec.splits = sp;
      } else rec.categoryId = f.categoryId.value || null;
      onSubmit(rec, e.submitter && e.submitter.name === 'again');
    };
  }

  // 거래처를 못 찾았으면, 같은 메모(가맹점)를 지난번에 어떻게 기록했는지 본다
  function guessPayee(v) {
    let payee = v.payee, catId = payee ? (payeeStats().get(payee) || {}).categoryId : null;
    if (!payee && v.memo) {
      const prev = StoreUtil.sortTxns(S.live('txns').filter(x => x.payee && (x.merchant === v.memo || x.memo === v.memo)), S.data.txns, true)[0];
      if (prev) { payee = prev.payee; catId = prev.categoryId; }
    }
    if (!(catId && S.get('categories', catId) && !S.get('categories', catId).deleted)) {
      // 전에 쓴 적이 없으면 낱말로 기본 분류를 짐작한다(그 이름의 분류가 있을 때만)
      const c = catByName(Voice.guessCategory((payee || '') + ' ' + (v.memo || ''), v.kind));
      catId = c ? c.id : null;
    }
    return { payee: payee || '', catId };
  }

  // 말로 입력: 마이크 버튼을 누르고 있는 동안 듣고, 들은 문장으로 거래 입력 칸을 채운다(저장은 사용자가 확인 후).
  // 브라우저가 음성 인식을 지원하지 않으면 입력 칸을 열어 키보드 받아쓰기로 쓰게 한다.
  function mountVoice(card, f, setKind, updSum) {
    const vb = $('#voiceBtn', card); if (!vb) return;
    const box = $('#voiceBox', card), vt = $('#voiceText', card), vm = $('#voiceMsg', card);
    const apply = () => {
      const text = vt.value.trim(); if (!text) return;
      const accs = accounts();
      const v = Voice.parse(text, { accounts: accs.map(a => a.name), payees: [...payeeStats().entries()].sort((a, b) => b[1].n - a[1].n).map(([p]) => p) });
      if (!v.amount && !v.payee && !v.memo && !v.account && !v.date) { vm.textContent = '알아듣지 못했습니다. 금액을 넣어 다시 말해 보세요. 예: "점심 팔천 원"'; return; }
      const got = [];
      if (v.kindFound || f.kind.value === 'transfer') setKind(v.kind);
      if (v.amount) { f.amount.value = v.amount.toLocaleString('ko-KR'); updSum(); got.push((v.kind === 'income' ? '수입 ' : '') + money(v.amount)); }
      if (v.date) { f.date.value = v.date; got.push(dayLabel(v.date)); }
      const a = v.account && accs.find(x => x.name === v.account);
      if (a) { f.accountId.value = a.id; got.push(a.name); }
      const { payee, catId } = guessPayee(v);
      if (payee) { f.payee.value = payee; got.push(payee); if (catId) f.categoryId.value = catId; }
      if (v.memo) { f.memo.value = v.memo; got.push('메모 ' + v.memo); }
      vm.textContent = '채웠습니다: ' + got.join(' · ') + (v.amount ? '' : ' (금액은 못 들었습니다)');
    };
    $('#voiceApply', card).onclick = apply;
    vt.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
    attachMic(vb, {
      label: '🎤 말하기',
      open: () => box.classList.remove('hidden'),
      focus: () => vt.focus(),
      text: v => { vt.value = v; },
      msg: v => { vm.textContent = v; },
      done: () => { if (vt.value.trim()) apply(); else vm.textContent = MIC_ERR['no-speech']; },
    });
  }

  // 마이크 버튼: 누르고 있는 동안 듣는다. o = { label, open(), focus(), text(글자), msg(안내), done() }
  const MIC_ERR = { 'not-allowed': '마이크 사용이 허용되지 않았습니다. 브라우저의 마이크 권한을 확인하세요.', 'service-not-allowed': '이 기기에서 음성 인식을 쓸 수 없습니다. 키보드의 마이크(받아쓰기)를 써 보세요.', 'no-speech': '말소리를 듣지 못했습니다. 다시 눌러 말하세요.', 'network': '음성 인식에는 인터넷 연결이 필요합니다.', 'audio-capture': '마이크를 찾지 못했습니다.' };
  function attachMic(vb, o) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      vb.onclick = () => { o.open(); o.msg('이 브라우저는 앱에서 바로 듣지 못합니다. 입력 칸을 누르고 키보드의 마이크(받아쓰기)로 말한 뒤 Enter를 누르세요.'); o.focus(); };
      return;
    }
    let rec = null, listening = false, downAt = 0, failed = false;
    const stop = () => { try { rec && rec.stop(); } catch (e) {} };
    const start = () => {
      rec = new SR(); rec.lang = 'ko-KR'; rec.interimResults = true; rec.continuous = false;
      failed = false;
      rec.onresult = ev => { let s = ''; for (let i = 0; i < ev.results.length; i++) s += ev.results[i][0].transcript; o.text(s.trim()); };
      rec.onerror = ev => { if (ev.error === 'aborted') return; failed = true; o.msg(MIC_ERR[ev.error] || '음성 인식 오류: ' + ev.error); };
      rec.onend = () => { listening = false; vb.classList.remove('on'); vb.textContent = o.label; if (!failed) o.done(); };
      o.open(); o.text(''); o.msg('듣는 중… 말이 끝나면 손을 떼세요. (음성은 브라우저의 음성 인식 서비스로 글자로 바뀝니다)');
      try { rec.start(); listening = true; vb.classList.add('on'); vb.textContent = '🎙 듣는 중'; }
      catch (e) { o.msg('음성 인식을 시작하지 못했습니다. 잠시 뒤 다시 눌러 보세요.'); }
    };
    // 누르고 있다가 떼면 끝. 짧게 톡 누르면 말이 끝날 때까지 듣고, 다시 누르면 멈춘다
    vb.addEventListener('pointerdown', e => { e.preventDefault(); if (listening) { stop(); return; } downAt = Date.now(); start(); });
    const up = () => { if (listening && Date.now() - downAt > 600) stop(); };
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => vb.addEventListener(ev, up));
    vb.addEventListener('click', e => { if (e.detail === 0) { if (listening) stop(); else start(); } }); // 키보드(Enter·Space)로 누른 경우
    vb.addEventListener('contextmenu', e => e.preventDefault());
  }

  // 거래 저장 (이체는 상대편 거래도 함께 관리)
  function saveTxn(rec, prev, silent) {
    prev = prev || (rec.id ? S.get('txns', rec.id) : null);
    const sopt = { silent: true };
    if (rec.transferAccountId) {
      const otherId = prev && prev.transferTxnId && S.get('txns', prev.transferTxnId) ? prev.transferTxnId : uid();
      rec.transferTxnId = otherId;
      rec.categoryId = null; rec.splits = null;
      const main = S.upsert('txns', rec, sopt);
      S.upsert('txns', { id: otherId, accountId: rec.transferAccountId, transferAccountId: rec.accountId, transferTxnId: main.id, date: rec.date, amount: -rec.amount, payee: rec.payee, memo: rec.memo, cleared: (S.get('txns', otherId) || {}).cleared || false, categoryId: null, splits: null }, sopt);
    } else {
      if (prev && prev.transferTxnId) S.remove('txns', prev.transferTxnId, sopt);
      rec.transferTxnId = null;
      S.upsert('txns', rec, sopt);
    }
    if (!silent) S.save();
  }

  function editTxn(id, preset = {}) {
    if (!accounts().length && !id) { toast('먼저 계좌를 추가하세요'); editAccount(); return; }
    const t = id ? Object.assign({}, S.get('txns', id)) : Object.assign({ date: today(), amount: 0, accountId: ui.regAccount !== 'all' ? ui.regAccount : (S.get('accounts', localStorage.getItem('gagyebu.lastAccount')) ? localStorage.getItem('gagyebu.lastAccount') : (accounts()[0] || {}).id) }, preset);
    if (!t) return;
    openModal(txnForm(t), card => mountTxnForm(card, t, (rec, again) => {
      saveTxn(rec);
      try { localStorage.setItem('gagyebu.lastAccount', rec.cardId || rec.accountId); } catch (e) {}
      toast(id ? '수정했습니다' : '저장했습니다');
      if (again) { editTxn(null, { accountId: rec.cardId || rec.accountId, date: rec.date }); rerender(); return; }
      closeModal(); rerender();
    }));
  }
  function quickUndo() {
    const ids = (ui.quickUndo || []).filter(id => S.get('txns', id));
    ids.forEach(id => S.remove('txns', id, { silent: true }));
    ui.quickUndo = []; S.save(); rerender(); toast(`${ids.length}건을 되돌렸습니다`);
  }
  function deleteTxn(id) {
    const t = S.get('txns', id); if (!t) return;
    if (!confirm(t.transferTxnId ? '이 이체(양쪽 계좌 모두)를 삭제할까요?' : '이 거래를 삭제할까요?')) return;
    if (t.transferTxnId) S.remove('txns', t.transferTxnId, { silent: true });
    S.remove('txns', id); closeModal(); rerender(); toast('삭제했습니다');
  }

  // ---------- 모달: 계좌 ----------
  function editAccount(id, preset) {
    const a = id ? Object.assign({}, S.get('accounts', id)) : Object.assign({ type: 'checking', openingBalance: 0, currency: 'KRW' }, preset);
    const used = id && S.live('txns').some(t => t.accountId === id);
    const kind0 = acctKind(a), cardish = k => k === 'card' || k === 'check';
    const banks = accounts(true).filter(x => x.type !== 'card' && x.id !== id);
    openModal(`<form id="accForm" class="form"><div class="modal-h"><h2 id="accTitle"></h2><button type="button" class="x" data-action="close">✕</button></div>
      <label><span id="accNameLabel">계좌 이름</span><input name="name" required value="${esc(a.name || '')}" autofocus></label>
      <div class="two"><label><span>종류</span><select name="type">${UI_TYPES.map(([k, l]) => `<option value="${k}" ${k === kind0 ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="not-check"><span>시작 잔액</span><input name="openingBalance" inputmode="decimal" value="${a.openingBalance ? a.openingBalance.toLocaleString('ko-KR') : '0'}"></label></div>
      <label class="check-only"><span>연결 계좌 (결제 금액이 빠져나가는 통장)</span><select name="linkedAccountId">${banks.length ? '' : '<option value="">먼저 통장 계좌를 추가하세요</option>'}${banks.map(b => `<option value="${b.id}" ${b.id === a.linkedAccountId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
      <p class="muted small check-only">체크카드로 쓴 금액은 연결 계좌의 거래로 기록되어 그 통장 잔액에서 바로 빠집니다. 카드별 사용 내역은 따로 모아 볼 수 있습니다.</p>
      ${id ? `<label class="not-check"><span>현재 잔액으로 맞추기 (선택)</span><input name="target" inputmode="decimal" placeholder="SplashMoney에 보이는 잔액 입력 → 시작 잔액 자동 계산"></label>` : ''}
      <p class="muted small not-check">대출·신용카드는 갚아야 할 금액을 마이너스(-)로 입력합니다. ‘현재 잔액으로 맞추기’는 미래 날짜 거래까지 포함한 최종 잔액 기준입니다.</p>
      <label><span>문자 인식 이름 (선택, 쉼표로 여러 개)</span><input name="smsMatch" value="${esc(a.smsMatch || '')}" placeholder="예: 신한 1234"></label>
      <p class="muted small">결제 문자에 들어 있는 카드사·은행 이름과 번호 끝자리를 적어 두면, 문자를 붙여넣을 때 자동으로 고릅니다. 비워 두어도 한 번 고르면 기억합니다.</p>
      <label><span>메모 (계좌번호 끝자리, 만기일 등)</span><input name="note" value="${esc(a.note || '')}"></label>
      <div class="two"><label><span>표시 순서</span><input name="order" type="number" value="${a.order || 0}"></label><label class="chk"><input type="checkbox" name="closed" ${a.closed ? 'checked' : ''}> 해지(목록에서 숨김)</label></div>
      <div class="modal-f">${id ? `<button type="button" class="btn danger" data-action="deleteAccount" data-id="${id}" ${used ? 'title="거래가 있는 계좌는 해지로 숨기는 것을 권합니다"' : ''}>삭제</button>` : ''}<button class="btn primary">저장</button></div></form>`,
      card => {
        const f = $('#accForm', card);
        const sync = () => {
          const k = f.type.value;
          $$('.check-only', card).forEach(el => el.classList.toggle('hidden', k !== 'check'));
          $$('.not-check', card).forEach(el => el.classList.toggle('hidden', k === 'check'));
          $('#accTitle', card).textContent = (cardish(k) ? '카드 ' : '계좌 ') + (id ? '수정' : '추가');
          $('#accNameLabel', card).textContent = cardish(k) ? '카드 이름' : '계좌 이름';
        };
        f.type.onchange = sync; sync();
        f.onsubmit = e => {
          e.preventDefault();
          const k = f.type.value, chk = k === 'check';
          if (chk && !f.linkedAccountId.value) { alert('체크카드는 연결할 통장 계좌가 필요합니다. 먼저 통장 계좌를 추가하세요.'); return; }
          let ob = chk ? 0 : round2(parseNum(f.openingBalance.value));
          if (!chk && f.target && f.target.value.trim()) { const sum = S.live('txns').filter(t => t.accountId === id).reduce((x, t) => x + (+t.amount || 0), 0); ob = round2(parseNum(f.target.value) - sum); }
          S.upsert('accounts', { id: a.id, name: f.name.value.trim(), type: chk ? 'card' : k, cardKind: chk ? 'check' : k === 'card' ? 'credit' : null, linkedAccountId: chk ? f.linkedAccountId.value : null, smsMatch: f.smsMatch.value.trim(), openingBalance: ob, note: f.note.value.trim(), order: id ? (+f.order.value || 0) : Math.max(0, ...S.live('accounts').map(x => x.order || 0)) + 1, closed: f.closed.checked, currency: a.currency || 'KRW' });
          closeModal(); rerender();
        };
      });
  }
  // ---------- 모달: 결제 문자 붙여넣기 ----------
  // 문자를 읽어 거래 후보를 보여 주고, 사용자가 확인·수정한 뒤 한꺼번에 기록한다.
  // 다른 앱에서 "공유"로 보낸 글·사진(서비스 워커가 보관해 둔 것)을 꺼내 문자 창을 연다
  async function takeShared() {
    if (!('caches' in window)) return;
    try {
      const c = await caches.open('gagyebu-share'), keys = await c.keys();
      if (!keys.length) return;
      let text = ''; const files = [];
      for (const k of keys) {
        const r = await c.match(k); if (!r) continue;
        if (/shared\/text$/.test(k.url)) text = await r.text();
        else { const b = await r.blob(); files.push(new File([b], 'shared.png', { type: b.type || 'image/png' })); }
        await c.delete(k);
      }
      if (location.hash === '#/share') history.replaceState(null, '', location.pathname + '#/home');
      if (text || files.length) smsImport({ text, files });
    } catch (e) { /* 공유 받은 것이 없으면 그냥 넘어간다 */ }
  }
  function smsImport(shared) {
    if (!accounts().length) { toast('먼저 계좌나 카드를 추가하세요'); editAccount(); return; }
    const accs = accounts();
    const payees = [...payeeStats().entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 400);
    const catOpts = sel => catOptions(sel).replace(/<option value="__new">[^<]*<\/option>/, '');
    let msgs = [];
    // 같은 가맹점을 지난번에 어떻게 기록했는지(거래처·분류) 찾아 채워 준다
    const lastFor = merchant => (merchant ? StoreUtil.sortTxns(S.live('txns').filter(t => t.merchant === merchant), S.data.txns, true)[0] : null);
    const isDup = (m, date) => S.live('txns').some(t => t.date === date && Math.abs(Math.abs(+t.amount) - m.amount) < 0.005 && (t.merchant || '') === m.merchant && !!m.merchant);
    const itemHtml = (m, i) => {
      const acc = Sms.matchAccount(m, accs) || S.get('accounts', localStorage.getItem('gagyebu.lastAccount')) || accs[0];
      const prev = lastFor(m.merchant), dup = isDup(m, m.date), foreign = m.currency !== 'KRW';
      const rate = foreign ? fxRates()[m.currency] || 0 : 0, won = rate ? Math.round(m.amount * rate) : 0;
      return `<div class="sms-item" data-i="${i}">
        <label class="chk sms-head"><input type="checkbox" class="s-on" ${dup ? '' : 'checked'}> <b>${esc(m.merchant || '(가맹점을 못 읽음)')}</b>
          <span class="${m.kind === 'income' ? 'pos' : 'neg'}">${foreign ? esc(m.currency) + ' ' + m.amount : money(m.kind === 'income' ? m.amount : -m.amount)}</span>
          ${m.cancel ? '<span class="tag">취소</span>' : ''}${m.installment && m.installment !== '일시불' ? `<span class="tag">${esc(m.installment)}</span>` : ''}${dup ? '<span class="tag gray">이미 기록됨</span>' : ''}</label>
        ${foreign ? (won ? `<p class="small">외화 결제입니다. ${esc(m.currency)} ${m.amount} × ${rate.toLocaleString('ko-KR')}원으로 계산했습니다. 카드사 청구 금액과 다를 수 있으니 확인하세요.</p>` : '<p class="neg small">외화 결제입니다. 원화 금액을 직접 입력하세요. (설정 → 외화 환율을 넣어 두면 자동으로 계산합니다)</p>') : ''}${m.dateFound ? '' : '<p class="neg small">날짜를 못 읽어 오늘로 넣었습니다.</p>'}
        <div class="two"><label><span>날짜</span><input type="date" class="s-date" value="${m.date}" required></label>
          <label><span>금액 (원)</span><input class="s-amt" inputmode="decimal" value="${foreign ? (won ? won.toLocaleString('ko-KR') : '') : m.amount.toLocaleString('ko-KR')}"></label></div>
        <div class="two"><label><span>종류</span><select class="s-kind"><option value="expense" ${m.kind === 'expense' ? 'selected' : ''}>지출</option><option value="income" ${m.kind === 'income' ? 'selected' : ''}>수입·환불</option></select></label>
          <label><span>카드·계좌</span><select class="s-acc">${accs.map(a => `<option value="${a.id}" ${acc && a.id === acc.id ? 'selected' : ''}>${esc(a.name)}${isCheck(a) ? ' (체크)' : ''}</option>`).join('')}</select></label></div>
        <div class="two"><label><span>거래처</span><input class="s-payee" list="smsPayees" value="${esc(prev ? prev.payee || '' : '')}" placeholder="예: 식비_외식"></label>
          <label><span>분류</span><select class="s-cat">${catOpts(prev ? prev.categoryId : '')}</select></label></div>
        <label><span>메모</span><input class="s-memo" value="${esc(m.merchant)}"></label></div>`;
    };
    openModal(`<form id="smsForm" class="form" autocomplete="off"><div class="modal-h"><h2>결제 문자 붙여넣기</h2><button type="button" class="x" data-action="close">✕</button></div>
      <textarea name="text" rows="5" placeholder="카드·은행 결제 문자를 여기에 붙여넣으세요.&#10;여러 통을 한꺼번에 넣어도 됩니다." autofocus></textarea>
      <div class="row gap wrap"><button type="button" class="btn sm" id="smsPaste">📋 클립보드에서 붙여넣기</button>
        ${Ocr.supported() ? '<label class="btn sm" id="smsPhotoBtn">📷 사진에서 읽기<input type="file" id="smsPhoto" accept="image/*" multiple hidden></label>' : ''}</div>
      <small class="muted" id="smsInfo" role="status">문자와 사진은 이 기기 안에서만 읽습니다. 어디로도 보내지 않습니다.</small>
      <datalist id="smsPayees">${payees.map(([p]) => `<option value="${esc(p)}">`).join('')}</datalist>
      <div id="smsItems"></div>
      <div class="modal-f"><button class="btn primary" id="smsSave" disabled>기록</button></div></form>`,
      card => {
        const f = $('#smsForm', card), box = $('#smsItems', card), info = $('#smsInfo', card), save = $('#smsSave', card);
        const count = () => { const n = $$('.s-on', box).filter(c => c.checked).length; save.disabled = !n; save.textContent = n ? `${n}건 기록` : '기록'; };
        const read = () => {
          const text = f.text.value;
          msgs = Sms.parse(text);
          box.innerHTML = msgs.map(itemHtml).join('');
          const total = Sms.split(text).length;
          info.textContent = !text.trim() ? '문자와 사진은 이 기기 안에서만 읽습니다. 어디로도 보내지 않습니다.'
            : msgs.length ? `${msgs.length}건을 읽었습니다.${total > msgs.length ? ` (결제 문자가 아닌 ${total - msgs.length}통은 건너뜀)` : ''} 내용을 확인하고 필요하면 고치세요.`
            : '결제 문자를 찾지 못했습니다. 금액이 들어 있는 문자인지 확인하세요.';
          count();
        };
        let timer; f.text.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(read, 250); });
        box.addEventListener('change', count);
        $('#smsPaste', card).onclick = async () => {
          try { const t = await navigator.clipboard.readText(); if (!t.trim()) { toast('클립보드가 비어 있습니다'); return; } f.text.value = t; read(); }
          catch (e) { toast('클립보드를 읽지 못했습니다. 입력 칸을 길게 눌러 붙여넣으세요', 3500); f.text.focus(); }
        };
        // 사진에서 읽기: 아이폰에서는 "사진 보관함 / 사진 찍기 / 파일 선택"이 뜬다. 읽은 글자를 위 칸에 넣고 문자처럼 해석한다
        const ph = $('#smsPhoto', card);
        if (ph) ph.onchange = () => { const files = [...ph.files]; ph.value = ''; readPhotos(files); };
        const readPhotos = async files => {
          if (!files.length) return;
          if (!ph) { info.textContent = '이 브라우저에서는 사진을 읽을 수 없습니다.'; return; }
          const btn = $('#smsPhotoBtn', card); btn.classList.add('disabled'); ph.disabled = true;
          try {
            const text = Sms.cleanOcr(await Ocr.read(files, (label, p) => { info.textContent = `${label}… ${Math.round(p * 100)}% (처음에는 인식기를 내려받느라 더 걸립니다)`; }));
            if (!text) { info.textContent = '사진에서 글자를 찾지 못했습니다. 글자가 크고 또렷하게 나온 사진으로 다시 해 보세요.'; return; }
            f.text.value = (f.text.value.trim() ? f.text.value.trim() + '\n\n' : '') + text;
            read();
            info.textContent = msgs.length ? `사진에서 ${msgs.length}건을 읽었습니다. 사진 인식은 글자가 틀릴 수 있으니 금액과 날짜를 꼭 확인하세요.`
              : '사진에서 결제 내용을 찾지 못했습니다. 읽은 글자는 위 칸에 있으니 틀린 곳을 고쳐 보세요.';
          } catch (err) { info.textContent = '사진을 읽지 못했습니다: ' + (err && err.message ? err.message : err); }
          finally { btn.classList.remove('disabled'); ph.disabled = false; }
        };
        if (shared) {
          if (shared.text) { f.text.value = shared.text; read(); }
          if (shared.files && shared.files.length) readPhotos(shared.files);
        }
        f.onsubmit = e => {
          e.preventDefault(); clearTimeout(timer);
          const recs = [];
          for (const el of $$('.sms-item', box)) {
            if (!$('.s-on', el).checked) continue;
            const m = msgs[+el.dataset.i], amt = Math.abs(parseNum($('.s-amt', el).value)), date = $('.s-date', el).value;
            if (!amt || !date) { alert(`"${m.merchant || '문자'}"의 ${amt ? '날짜' : '금액'}를 입력하세요`); $(amt ? '.s-date' : '.s-amt', el).focus(); return; }
            recs.push({ m, sel: $('.s-acc', el).value, rec: { date, amount: round2(($('.s-kind', el).value === 'income' ? 1 : -1) * amt), payee: $('.s-payee', el).value.trim(), categoryId: $('.s-cat', el).value || null, memo: $('.s-memo', el).value.trim(), merchant: m.merchant, cleared: false, splits: null, transferAccountId: null, transfer: false } });
          }
          if (!recs.length) return;
          recs.forEach(({ m, sel, rec }) => {
            Object.assign(rec, resolveCard(sel));
            saveTxn(rec, null, true);
            // 이 문자의 카드사·끝자리를 고른 카드에 기억시켜 다음부터 자동으로 고른다
            const a = S.get('accounts', sel);
            if (m.key && a && Sms.matchAccount(m, accs) !== a) S.upsert('accounts', { id: a.id, smsMatch: [a.smsMatch, m.key].filter(Boolean).join(', ') }, { silent: true });
          });
          try { localStorage.setItem('gagyebu.lastAccount', recs[recs.length - 1].sel); } catch (err) {}
          S.save(); closeModal(); rerender(); toast(`${recs.length}건 기록했습니다`);
        };
      });
  }

  function deleteAccount(id) {
    const n = S.live('txns').filter(t => t.accountId === id).length;
    if (!confirm(n ? `이 계좌의 거래 ${n}건도 함께 삭제됩니다. 계속할까요?\n(보관하려면 ‘해지’를 체크하세요)` : '계좌를 삭제할까요?')) return;
    S.live('txns').filter(t => t.accountId === id).forEach(t => { if (t.transferTxnId) { const o = S.get('txns', t.transferTxnId); if (o) S.upsert('txns', { id: o.id, transferAccountId: null, transferTxnId: null }, { silent: true }); } S.remove('txns', t.id, { silent: true }); });
    S.live('holdings').filter(h => h.accountId === id).forEach(h => S.remove('holdings', h.id, { silent: true }));
    S.remove('accounts', id); closeModal(); location.hash = '#/accounts'; rerender();
  }

  // ---------- 모달: 분류 ----------
  function createCategoryPath(path) {
    let parentId = null, id = null;
    path.split(':').map(s => s.trim()).filter(Boolean).forEach(p => {
      let c = cats().find(x => x.name === p && (x.parentId || null) === parentId);
      if (!c) c = S.upsert('categories', { name: p, parentId }, { silent: true });
      id = parentId = c.id;
    });
    S.save(); return id;
  }
  function editCategory(id) {
    const c = id ? S.get('categories', id) : { name: '', parentId: null };
    const parents = cats().filter(x => !x.parentId && x.id !== id).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    openModal(`<form id="catForm" class="form"><div class="modal-h"><h2>${id ? '분류 수정' : '분류 추가'}</h2><button type="button" class="x" data-action="close">✕</button></div>
      <label><span>이름</span><input name="name" required value="${esc(c.name)}" autofocus></label>
      <label><span>상위 분류</span><select name="parentId"><option value="">(없음 — 대분류)</option>${parents.map(p => `<option value="${p.id}" ${p.id === c.parentId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      ${id ? `<label><span>다른 분류로 합치기 (선택)</span><select name="mergeInto"><option value="">합치지 않음</option>${cats().filter(x => x.id !== id).map(x => ({ x, p: catPath(x.id) })).sort((a, b) => a.p.localeCompare(b.p, 'ko')).map(({ x, p }) => `<option value="${x.id}">${esc(p)}</option>`).join('')}</select></label>` : ''}
      <div class="modal-f">${id ? `<button type="button" class="btn danger" data-action="deleteCategory" data-id="${id}">삭제</button>` : ''}<button class="btn primary">저장</button></div></form>`,
      card => { $('#catForm', card).onsubmit = e => {
        e.preventDefault(); const f = e.target;
        if (id && f.mergeInto.value) { reassignCategory(id, f.mergeInto.value); S.remove('categories', id); }
        else S.upsert('categories', { id, name: f.name.value.trim(), parentId: f.parentId.value || null });
        closeModal(); rerender();
      }; });
  }
  function reassignCategory(from, to) {
    S.live('txns').forEach(t => {
      let ch = false; const u = { id: t.id };
      if (t.categoryId === from) { u.categoryId = to; ch = true; }
      if (t.splits && t.splits.some(s => s.categoryId === from)) { u.splits = t.splits.map(s => s.categoryId === from ? Object.assign({}, s, { categoryId: to }) : s); ch = true; }
      if (ch) S.upsert('txns', u, { silent: true });
    });
    cats().filter(c => c.parentId === from).forEach(c => S.upsert('categories', { id: c.id, parentId: to }, { silent: true }));
    S.live('budgets').filter(b => b.key === from).forEach(b => S.upsert('budgets', { id: b.id, key: to }, { silent: true }));
  }
  function deleteCategory(id) {
    if (!confirm('분류를 삭제할까요? 이 분류의 거래는 ‘분류 없음’이 됩니다.')) return;
    reassignCategory(id, null); S.remove('categories', id); closeModal(); rerender();
  }

  // ---------- 모달: 정기거래 ----------
  function editSchedule(id) {
    const s = id ? JSON.parse(JSON.stringify(S.get('schedules', id))) : { freq: 'monthly', interval: 1, nextDate: today(), autoPost: false, template: { amount: 0, accountId: (accounts()[0] || {}).id } };
    if (!accounts().length) { toast('먼저 계좌를 추가하세요'); return; }
    const t = Object.assign({}, s.template, { date: s.nextDate });
    openModal(`<div class="sched-extra form">
        <div class="two"><label><span>반복</span><select id="sFreq">${Object.entries(FREQ).map(([k, l]) => `<option value="${k}" ${k === s.freq ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label><span>간격</span><input id="sInt" type="number" min="1" value="${s.interval || 1}"></label></div>
        <div class="two"><label><span>종료일 (선택)</span><input id="sEnd" type="date" value="${s.endDate || ''}"></label>
        <div><label class="chk"><input type="checkbox" id="sAuto" ${s.autoPost ? 'checked' : ''}> 예정일에 자동 기록</label><label class="chk"><input type="checkbox" id="sPause" ${s.paused ? 'checked' : ''}> 일시 중지</label></div></div>
        <p class="muted small">아래 날짜가 ‘다음 예정일’입니다.</p></div>` + txnForm(t, { title: id ? '정기거래 수정' : '정기거래 추가', noContinue: true }).replace('<button type="button" class="btn danger" data-action="deleteTxn"', '<button type="button" class="btn danger" data-action="deleteSchedule"').replace(`data-id="${t.id}"`, `data-id="${id || ''}"`),
      card => {
        const form = $('#txnForm', card); form.prepend($('.sched-extra', card));
        mountTxnForm(card, Object.assign({}, t, { id: undefined }), rec => {
          const nextDate = rec.date; delete rec.date; delete rec.id;
          S.upsert('schedules', { id, template: rec, nextDate, day: s.day && nextDate === s.nextDate ? s.day : null, freq: $('#sFreq', card).value, interval: Math.max(1, +$('#sInt', card).value || 1), endDate: $('#sEnd', card).value || null, autoPost: $('#sAuto', card).checked, paused: $('#sPause', card).checked });
          closeModal(); runAutoSchedules(); rerender(); toast('정기거래를 저장했습니다');
        });
        if (id) { const del = card.querySelector('[data-action=deleteSchedule]'); if (!del) $('.modal-f', card).insertAdjacentHTML('afterbegin', `<button type="button" class="btn danger" data-action="deleteSchedule" data-id="${id}">삭제</button>`); }
      });
  }

  // ---------- 모달: 보유 종목 ----------
  function editHolding(id, accId) {
    const h = id ? Object.assign({}, S.get('holdings', id)) : { accountId: accId, qty: 0, price: 0, priceDate: today() };
    openModal(`<form id="hForm" class="form"><div class="modal-h"><h2>${id ? '종목 수정' : '종목 추가'}</h2><button type="button" class="x" data-action="close">✕</button></div>
      <div class="two"><label><span>종목명</span><input name="name" required value="${esc(h.name || '')}" autofocus></label><label><span>종목코드 (선택)</span><input name="ticker" value="${esc(h.ticker || '')}"></label></div>
      <div class="two"><label><span>보유 수량</span><input name="qty" inputmode="decimal" value="${h.qty || ''}"></label><label><span>평균 매입가 (선택)</span><input name="cost" inputmode="decimal" value="${h.cost || ''}"></label></div>
      <div class="two"><label><span>현재가</span><input name="price" inputmode="decimal" value="${h.price || ''}"></label><label><span>가격 기준일</span><input name="priceDate" type="date" value="${h.priceDate || today()}"></label></div>
      <p class="muted small">현재가는 직접 갱신합니다. 매수·매도 대금은 계좌 거래(이체/지출)로 기록하세요.</p>
      <div class="modal-f">${id ? `<button type="button" class="btn danger" data-action="deleteHolding" data-id="${id}">삭제</button>` : ''}<button class="btn primary">저장</button></div></form>`,
      card => { $('#hForm', card).onsubmit = e => {
        e.preventDefault(); const f = e.target;
        S.upsert('holdings', { id, accountId: h.accountId, name: f.name.value.trim(), ticker: f.ticker.value.trim(), qty: parseNum(f.qty.value), cost: parseNum(f.cost.value) || null, price: parseNum(f.price.value), priceDate: f.priceDate.value });
        closeModal(); rerender();
      }; });
  }

  function addBudget() {
    const by = ui.budBy;
    if (by === 'category') {
      openModal(`<form id="bForm" class="form"><div class="modal-h"><h2>예산 항목 추가</h2><button type="button" class="x" data-action="close">✕</button></div>
        <label><span>분류</span><select name="key" required>${catOptions('').replace('<option value="__new">＋ 새 분류 만들기…</option>', '')}</select></label>
        <label><span>월 예산</span><input name="amount" inputmode="decimal" required></label><div class="modal-f"><button class="btn primary">저장</button></div></form>`,
        card => { $('#bForm', card).onsubmit = e => { e.preventDefault(); if (!e.target.key.value) return; closeModal(); setBudget('category', e.target.key.value, parseNum(e.target.amount.value)); }; });
    } else {
      const payees = [...payeeStats().keys()].sort((a, b) => a.localeCompare(b, 'ko'));
      openModal(`<form id="bForm" class="form"><div class="modal-h"><h2>예산 항목 추가</h2><button type="button" class="x" data-action="close">✕</button></div>
        <label><span>거래처</span><input name="key" list="bPayees" required><datalist id="bPayees">${payees.map(p => `<option value="${esc(p)}">`).join('')}</datalist></label>
        <label><span>월 예산</span><input name="amount" inputmode="decimal" required></label><div class="modal-f"><button class="btn primary">저장</button></div></form>`,
        card => { $('#bForm', card).onsubmit = e => { e.preventDefault(); closeModal(); setBudget('payee', e.target.key.value.trim(), parseNum(e.target.amount.value)); }; });
    }
  }

  // ---------- 클릭 처리 ----------
  const actions = {
    close: closeModal,
    editTxn: el => editTxn(el.dataset.id),
    regView: el => { ui.regView = el.dataset.v; rerender(); },
    calDay: el => { ui.calDay = el.dataset.d; const y = $('#main').scrollTop; rerender(); $('#main').scrollTop = y; },
    addOn: el => editTxn(null, { date: el.dataset.d }),
    deleteTxn: el => deleteTxn(el.dataset.id),
    editAccount: el => editAccount(el.dataset.id),
    addCard: () => editAccount(null, { type: 'card', cardKind: 'credit' }),
    smsImport: () => smsImport(),
    quickUndo: () => quickUndo(),
    quickShow: el => { ui.regCat = ''; ui.regAccount = 'all'; ui.regMonth = el.dataset.ym; ui.regSearch = el.dataset.term; ui.regView = 'list'; ui.regLimit = 200; location.hash = '#/register/all'; },
    shareMonth: () => { shareMonth(); },
    fxFetch: () => { fxFetch(); },
    setLook: el => setLook(el.dataset.k, el.dataset.v),
    deleteAccount: el => deleteAccount(el.dataset.id),
    openAccount: el => { ui.regCat = ''; ui.regMonth = 'all'; ui.regSearch = ''; ui.regLimit = 200; location.hash = '#/register/' + el.dataset.id; },
    editCategory: el => editCategory(el.dataset.id),
    addPresetCats: () => addPresetCats(),
    editFixed: el => editFixed(el.dataset.id),
    deleteCategory: el => deleteCategory(el.dataset.id),
    editSchedule: el => editSchedule(el.dataset.id),
    deleteSchedule: el => { if (el.dataset.id && confirm('정기거래를 삭제할까요? (이미 기록된 거래는 남습니다)')) { S.remove('schedules', el.dataset.id); closeModal(); rerender(); } },
    postSchedule: el => postSchedule(el.dataset.id),
    skipSchedule: el => { const s = S.get('schedules', el.dataset.id); s.nextDate = nextOf(s); S.upsert('schedules', s); rerender(); },
    editHolding: el => editHolding(el.dataset.id, el.dataset.acc),
    deleteHolding: el => { if (confirm('종목을 삭제할까요?')) { S.remove('holdings', el.dataset.id); closeModal(); rerender(); } },
    more: () => { ui.regLimit += 300; rerender(); },
    regMonth: el => { ui.regMonth = addMonths(ui.regMonth, +el.dataset.d); rerender(); },
    repMonth: el => { ui.repMonth = addMonths(ui.repMonth, +el.dataset.d); rerender(); },
    repBy: el => { ui.repBy = el.dataset.v; rerender(); },
    budMonth: el => { ui.budMonth = addMonths(ui.budMonth, +el.dataset.d); rerender(); },
    budBy: el => { ui.budBy = el.dataset.v; rerender(); },
    addBudget,
    drill: el => { ui.regCat = ''; ui.regAccount = 'all'; ui.regMonth = ui.repMonth; ui.regSearch = el.dataset.label.replace(/^.* › /, '').replace(/^\(.*\)$/, ''); location.hash = '#/register/all'; },
    syncNow: () => Sync.sync().then(() => { toast('동기화했습니다'); rerender(); }).catch(e => toast('동기화 실패: ' + e.message, 4000)),
    dbxConnect: () => Sync.connect($('#appKey').value).catch(e => alert(e.message)),
    dbxDisconnect: () => { if (confirm('드롭박스 연결을 해제할까요? (데이터는 지워지지 않습니다)')) { Sync.disconnect(); rerender(); } },
    confirmImport, cancelImport: () => { pendingImport = null; $('#importPreview').innerHTML = ''; $('#qifFiles').value = ''; },
    exportJson: () => download(`가계부_백업_${today()}.json`, JSON.stringify(S.data), 'application/json'),
    exportCsv,
    wipe: () => { if (confirm('이 기기에 저장된 가계부 데이터를 모두 지웁니다. 드롭박스 사본은 남습니다. 계속할까요?') && prompt('확인을 위해 "삭제"라고 입력하세요') === '삭제') { S.data = StoreUtil.emptyData(); S.save(false); Sync.cfg.rev = null; Sync.persist(); rerender(); } },
  };
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el || el.closest('#txnForm') && ['addSplit', 'rmSplit', 'toggleSplit'].includes(el.dataset.action)) return;
    const fn = actions[el.dataset.action]; if (!fn) return;
    e.preventDefault(); e.stopPropagation(); fn(el);
  });
  $('#modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', e => {
    if (locked) return;
    if (e.key === 'Escape' && !$('#modal').classList.contains('hidden')) closeModal();
    if (e.key === 'n' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) && $('#modal').classList.contains('hidden')) { e.preventDefault(); editTxn(); }
  });
  $('#fab').onclick = () => editTxn();

  // ---------- 동기화 상태 표시 ----------
  function renderSync() {
    const box = $('#syncBox'); if (!box) return;
    const st = Sync.state;
    const label = { off: '동기화 꺼짐', idle: '동기화됨', syncing: '동기화 중…', error: '동기화 오류', offline: '오프라인' }[st];
    box.innerHTML = `<a href="#/settings" class="sync ${st}" title="${esc(Sync.message || '')}"><i></i>${label}${st === 'idle' && S.dirty ? ' (대기)' : ''}</a>`;
  }
  Sync.onStatus(renderSync);
  S.onChange(dirty => { if (dirty) Sync.schedule(); renderSync(); });

  // ---------- 앱 잠금 ----------
  // 화면을 가리고 뒤쪽을 조작할 수 없게(inert) 한다. 비밀번호가 맞으면 풀린다.
  let locked = false, unlockWaiters = [], lastActive = Date.now(), lockTick = null;
  function lockNow() {
    if (!Lock.enabled()) return Promise.resolve();
    const p = new Promise(res => unlockWaiters.push(res));
    if (locked) return p;
    locked = true;
    $('#app').inert = true; $('#modal').inert = true;
    $('#toast').classList.add('hidden');
    $('#lock').classList.remove('hidden');
    $('#lockPw').value = ''; showLockWait();
    setTimeout(() => $('#lockPw').focus(), 50);
    return p;
  }
  function unlock() {
    locked = false; lastActive = Date.now();
    clearInterval(lockTick);
    $('#lock').classList.add('hidden'); $('#lockPw').value = ''; $('#lockMsg').textContent = '';
    $('#app').inert = false; $('#modal').inert = false;
    unlockWaiters.splice(0).forEach(res => res());
  }
  // 여러 번 틀려 기다려야 하면 남은 시간을 보여 주고 입력을 막는다
  function showLockWait() {
    clearInterval(lockTick);
    const tick = () => {
      const w = Lock.waitMs();
      $('#lockPw').disabled = $('#lockBtn').disabled = w > 0;
      if (w > 0) $('#lockMsg').textContent = `여러 번 틀렸습니다. ${Math.ceil(w / 1000)}초 뒤에 다시 시도하세요.`;
      else { clearInterval(lockTick); if (/초 뒤에/.test($('#lockMsg').textContent)) { $('#lockMsg').textContent = ''; $('#lockPw').focus(); } }
    };
    tick(); if (Lock.waitMs() > 0) lockTick = setInterval(tick, 500);
  }
  $('#lockForm').onsubmit = async e => {
    e.preventDefault();
    const pw = $('#lockPw').value; if (!pw) return;
    $('#lockBtn').disabled = true;
    let r; try { r = await Lock.verify(pw); } catch (err) { r = { ok: false, waitMs: 0, left: 0, error: err }; }
    $('#lockBtn').disabled = false;
    if (r.ok) return unlock();
    $('#lockPw').value = '';
    if (r.waitMs > 0) return showLockWait();
    $('#lockMsg').textContent = r.error ? '확인하지 못했습니다. 다시 시도하세요.' : `비밀번호가 맞지 않습니다.${r.left ? ` (${r.left}번 더 틀리면 30초 대기)` : ''}`;
    $('#lockPw').focus();
  };
  // 비밀번호를 잊었을 때: 잠금만 풀어 주면 잠금의 의미가 없으므로 이 기기의 데이터와 드롭박스 연결까지 함께 지운다
  $('#lockForgot').onclick = async () => {
    if (!confirm('비밀번호를 초기화하면 이 기기에 저장된 가계부 데이터와 드롭박스 연결이 함께 지워집니다.\n\n드롭박스에 있는 사본은 그대로 남습니다. 초기화한 뒤 드롭박스에 다시 연결하면 데이터를 내려받습니다.\n드롭박스로 동기화하지 않았거나 아직 올라가지 않은 변경은 되살릴 수 없습니다.\n\n계속할까요?')) return;
    if (prompt('확인을 위해 "초기화"라고 입력하세요') !== '초기화') return;
    try { await StoreUtil.idbSet('ledger', StoreUtil.emptyData()); await StoreUtil.idbSet('dirty', false); } catch (e) {}
    try { localStorage.removeItem('ledger'); } catch (e) {}
    Sync.init(); Sync.disconnect();
    try { await Sync._keyStore.set(null); } catch (e) {} // 드롭박스 암호화 키도 지운다(새로고침 전에 확실히)
    Lock.clear();
    location.reload();
  };
  // 일정 시간 쓰지 않으면 다시 잠근다
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => document.addEventListener(ev, () => { if (!locked) lastActive = Date.now(); }, { passive: true, capture: true }));
  function lockIfIdle() { const m = Lock.idleMin(); if (!locked && m > 0 && Date.now() - lastActive >= m * 60000) lockNow(); }
  setInterval(lockIfIdle, 10000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') lockIfIdle(); });

  // 비밀번호 설정·변경 창
  function lockSetup() {
    const on = Lock.enabled();
    openModal(`<form id="lockSetForm" class="form" autocomplete="off"><div class="modal-h"><h2>${on ? '비밀번호 변경' : '앱 잠금 비밀번호 설정'}</h2><button type="button" class="x" data-action="close">✕</button></div>
      ${on ? '<label><span>현재 비밀번호</span><input name="cur" type="password" autocomplete="off" required autofocus></label>' : ''}
      <label><span>새 비밀번호 (${Lock.MIN_LENGTH}자 이상)</span><input name="pw" type="password" autocomplete="new-password" minlength="${Lock.MIN_LENGTH}" required ${on ? '' : 'autofocus'}></label>
      <label><span>새 비밀번호 확인</span><input name="pw2" type="password" autocomplete="new-password" required></label>
      <p class="neg small" id="lockSetMsg" role="alert"></p>
      <p class="muted small">비밀번호를 잊으면 되찾을 수 없습니다. 그때는 이 기기의 데이터를 지우고 드롭박스에서 다시 받아야 합니다.</p>
      <div class="modal-f"><button class="btn primary">저장</button></div></form>`,
      card => { $('#lockSetForm', card).onsubmit = async e => {
        e.preventDefault(); const f = e.target, msg = $('#lockSetMsg', card);
        if (f.pw.value !== f.pw2.value) { msg.textContent = '새 비밀번호가 서로 다릅니다.'; return; }
        try {
          if (on) { const r = await Lock.verify(f.cur.value); if (!r.ok) { msg.textContent = r.waitMs > 0 ? `여러 번 틀렸습니다. ${Math.ceil(r.waitMs / 1000)}초 뒤에 다시 시도하세요.` : '현재 비밀번호가 맞지 않습니다.'; f.cur.value = ''; f.cur.focus(); return; } }
          await Lock.set(f.pw.value, on ? Lock.idleMin() : 5);
        } catch (err) { msg.textContent = err.message; return; }
        closeModal(); rerender(); toast(on ? '비밀번호를 바꿨습니다' : '앱 잠금을 켰습니다');
      }; });
  }
  function lockOff() {
    openModal(`<form id="lockOffForm" class="form" autocomplete="off"><div class="modal-h"><h2>앱 잠금 끄기</h2><button type="button" class="x" data-action="close">✕</button></div>
      <label><span>현재 비밀번호</span><input name="cur" type="password" autocomplete="off" required autofocus></label>
      <p class="neg small" id="lockOffMsg" role="alert"></p>
      <div class="modal-f"><button class="btn primary">잠금 끄기</button></div></form>`,
      card => { $('#lockOffForm', card).onsubmit = async e => {
        e.preventDefault(); const f = e.target;
        let r; try { r = await Lock.verify(f.cur.value); } catch (err) { r = { ok: false, waitMs: 0 }; }
        if (!r.ok) { $('#lockOffMsg', card).textContent = r.waitMs > 0 ? `여러 번 틀렸습니다. ${Math.ceil(r.waitMs / 1000)}초 뒤에 다시 시도하세요.` : '비밀번호가 맞지 않습니다.'; f.cur.value = ''; f.cur.focus(); return; }
        Lock.clear(); closeModal(); rerender(); toast('앱 잠금을 껐습니다');
      }; });
  }
  Object.assign(actions, { lockSetup, lockOff, lockNow: () => { lockNow(); }, encSetup: el => encSetup(el.dataset.mode), encOff, encRe });

  // ---------- 시작 ----------
  async function start() {
    applyLook();
    await lockNow(); // 앱 잠금이 켜져 있으면 비밀번호가 맞을 때까지 아무것도 그리지 않는다
    await S.load();
    resetMonths(); // 월급일 설정은 데이터를 읽은 뒤에야 알 수 있다
    Sync.init();
    await Sync.loadKey();
    try { if (await Sync.handleRedirect()) toast('드롭박스에 연결했습니다'); } catch (e) { alert(e.message); }
    runAutoSchedules();
    window.addEventListener('hashchange', route);
    route(); renderSync();
    takeShared();
    if (Sync.connected()) Sync.sync().then(() => { runAutoSchedules(); rerenderIfIdle(); }).catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Sync.connected()) Sync.sync().then(rerenderIfIdle).catch(() => {}); });
    window.addEventListener('online', () => Sync.schedule(500));
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  // 입력 중일 때는 화면을 갈아엎지 않음
  function rerenderIfIdle() { if ($('#modal').classList.contains('hidden') && !/INPUT|SELECT|TEXTAREA/.test((document.activeElement || {}).tagName || '')) rerender(); }
  start();
})();
