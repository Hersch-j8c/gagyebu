/* 말로 입력: "어제 스타벅스에서 신한카드로 만 이천 삼백 원" 같은 문장에서
 * 금액·날짜·수입/지출·계좌(카드)·거래처를 찾아낸다. 남은 말은 메모가 된다.
 * 음성 인식 자체는 브라우저(또는 키보드 받아쓰기)가 하고, 여기서는 글자만 해석한다. */
(function (global) {
  'use strict';
  const DIGIT = { 영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
  const SMALL = { 십: 10, 백: 100, 천: 1000 };
  const BIG = { 만: 1e4, 억: 1e8 };
  const N = '0-9,일이삼사오육칠팔구십백천만억영공';
  const GENERIC = /^(카드|통장|계좌|체크|신용|은행|입출금|적금|예금|체크카드|신용카드)$/;
  const pad = n => String(n).padStart(2, '0');
  const dstr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const norm = s => String(s || '').replace(/[\s_\-·]+/g, '').toLowerCase();
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // "만이천삼백", "1만 2,300", "2만5천", "12,300" → 숫자
  function koNumber(str) {
    const s = String(str).replace(/[\s,]/g, '');
    let total = 0, section = 0, num = 0, seen = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (/\d/.test(c)) { let j = i; while (j < s.length && /\d/.test(s[j])) j++; num = parseInt(s.slice(i, j), 10); i = j - 1; seen = true; }
      else if (c in DIGIT) { num = DIGIT[c]; seen = true; }
      else if (c in SMALL) { section += (num || 1) * SMALL[c]; num = 0; seen = true; }
      else if (c in BIG) { total += ((section + num) || 1) * BIG[c]; section = 0; num = 0; seen = true; }
      else return NaN;
    }
    return seen ? total + section + num : NaN;
  }

  function takeDate(s, now) {
    const day = k => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k); return dstr(d); };
    let m;
    if ((m = s.match(/(\d{1,3})\s?일\s?전/))) return [day(-m[1]), s.replace(m[0], ' ')];
    for (const [re, k] of [[/그저께|그제|엊그제/, -2], [/어제|어저께/, -1], [/오늘/, 0]]) if ((m = s.match(re))) return [day(k), s.replace(m[0], ' ')];
    if ((m = s.match(/(\d{1,2})\s?월\s?(\d{1,2})\s?일/))) {
      let y = now.getFullYear();
      if (new Date(y, m[1] - 1, +m[2]) - now > 7 * 86400000) y--; // 미래가 되면 작년
      return [`${y}-${pad(m[1])}-${pad(m[2])}`, s.replace(m[0], ' ')];
    }
    if ((m = s.match(/(?:^|\s)(\d{1,2})\s?일(?=[\s에은는]|$)/)) && +m[1] >= 1 && +m[1] <= 31) {
      const d = new Date(now.getFullYear(), now.getMonth(), +m[1]);
      if (d - now > 86400000) d.setMonth(d.getMonth() - 1); // 아직 안 온 날이면 지난달
      return [dstr(d), s.replace(m[0], ' ')];
    }
    return ['', s];
  }

  function takeAmount(s) {
    // 1) "…원" 바로 앞의 숫자(한글 숫자 포함)
    let m = s.match(new RegExp('((?:[' + N + ']+ ?)+)원'));
    if (m) { const v = koNumber(m[1]); if (v > 0) return [v, s.replace(m[0], ' ')]; }
    // 2) "원" 없이 숫자로 말한 경우: 12300, 1만 2천
    m = s.match(/\d[\d,]*(?:\s?[억만천백십]\s?[\d,]*)*/);
    if (m) { const v = koNumber(m[0]); if (v >= 100) return [v, s.replace(m[0], ' ')]; }
    return [0, s];
  }

  // 이름 목록에서 문장에 들어 있는 것을 고른다. 이름 전체가 들어 있으면 가장 좋고, 아니면 이름의 일부(낱말)로도 찾는다
  function pick(s, names) {
    const hay = norm(s);
    let best = '', bestScore = 0, bestParts = [];
    for (const name of names || []) {
      const full = norm(name); if (full.length < 2) continue;
      const parts = String(name).split(/[\s_\-·]+/).filter(p => p.length >= 2 && !GENERIC.test(p));
      let score = 0, used = [];
      if (hay.includes(full)) { score = full.length * 2; used = String(name).split(/[\s_\-·]+/).filter(Boolean); }
      else { used = parts.filter(p => hay.includes(norm(p))); score = used.reduce((n, p) => n + p.length, 0); }
      if (score > bestScore) { best = name; bestScore = score; bestParts = used; }
    }
    // 거꾸로도 찾는다: 말한 낱말이 이름의 일부일 때 ("신한카드로" → 계좌 "우리집 신한카드")
    let word = '';
    for (const w of s.split(' ')) {
      const stem = w.replace(/(으로|로|에서|에)$/, '');
      if (stem.length < 2 || GENERIC.test(stem) || /^[\d,]+$/.test(stem)) continue;
      const hit = (names || []).find(name => norm(name).includes(norm(stem)));
      if (hit && stem.length > bestScore) { best = hit; bestScore = stem.length; word = w; }
    }
    if (word) return [best, s.replace(word, ' ')];
    if (!best) return ['', s];
    // 문장에서 그 이름을 지운다(붙어 있는 "으로/로/에서"도 함께)
    const whole = new RegExp(bestParts.map(esc).join('[\\s_\\-·]*') + '(?:으로|로|에서)?', 'i');
    if (whole.test(s)) s = s.replace(whole, ' ');
    else bestParts.forEach(p => { s = s.replace(new RegExp(esc(p) + '(?:으로|로|에서)?', 'i'), ' '); });
    return [best, s];
  }

  // ctx: { now, accounts: [이름], payees: [이름(자주 쓰는 순)] }
  function parse(text, ctx) {
    ctx = ctx || {};
    const now = ctx.now || new Date();
    let s = ' ' + String(text || '').replace(/\s+/g, ' ').trim() + ' ';
    const out = { text: s.trim(), amount: 0, kind: 'expense', kindFound: false, date: '', account: '', payee: '', memo: '' };
    if (!s.trim()) return out;
    [out.date, s] = takeDate(s, now);
    [out.amount, s] = takeAmount(s);
    Object.assign(out, kindOf(s));
    [out.account, s] = pick(s, ctx.accounts);
    [out.payee, s] = pick(s, ctx.payees);
    out.memo = memoOf(s);
    return out;
  }
  function kindOf(s) {
    if (/입금|수입|받았|받음|월급|급여|환불|들어왔|들어옴/.test(s)) return { kind: 'income', kindFound: true };
    return { kind: 'expense', kindFound: /지출|결제|썼|샀|냈|사용|출금/.test(s) };
  }
  function memoOf(s) {
    return s.split(' ')
      .map(w => w.replace(/(에서|으로)$/, '').replace(/[.,!?]+$/, ''))
      .filter(w => w && !/^(입금|수입|지출|결제|사용|출금|환불|원|에|로|을|를|은|는|이|가|으로|에서|카드|통장)$/.test(w) && !/^(썼|샀|냈|했|먹었|받았|결제했|사용했|들어왔)[가-힣]*$/.test(w))
      .join(' ').trim();
  }

  // ---------- 한 줄에 여러 건 ----------
  // "어제 타이어 15만원 곰탕 5천원" → 2건. 금액이 나올 때마다 한 건으로 끊는다.
  // 금액 바로 뒤의 말로 계산도 한다: "두 잔"(수량), "10% 할인", "반반"(나눠 내기), "3개월 할부"(메모에만 적음)
  const COUNT = { 한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10 };
  const CNT = '(\\d{1,3}|하나|다섯|여섯|일곱|여덟|아홉|한|두|둘|세|셋|네|넷|열)';
  const UNIT = '(?:잔|개|병|장|그릇|인분|번|판|봉지|봉|캔|컵|매|권|마리|박스|상자|통|줄|켤레|벌|팩|회|곳|조각)';
  const cnt = w => (w in COUNT ? COUNT[w] : parseInt(w, 10));
  const MODS = [
    [new RegExp('^' + CNT + '\\s?' + UNIT + '(?=\\s|$)'), (it, m) => { const n = cnt(m[1]); if (n > 1) { it.amount *= n; it.notes.push(m[0].replace(/\s/g, '')); } }],
    [/^(\d{1,2})\s?(?:%|퍼센트|프로)\s?(?:할인|세일|디씨|DC)/i, (it, m) => { it.amount = Math.round(it.amount * (100 - m[1]) / 100); it.notes.push(m[1] + '% 할인'); }],
    [/^(?:반반|반띵|반씩|더치페이|더치)/, it => { it.amount = Math.round(it.amount / 2); it.notes.push('반반'); }],
    [new RegExp('^' + CNT + '\\s?(?:명|이서|명이서)\\s?(?:이서\\s?)?(?:나눠서?|나눔|엔빵|n빵|더치페이|더치)?', 'i'), (it, m) => { const n = cnt(m[1]); if (n > 1) { it.amount = Math.round(it.amount / n); it.notes.push(n + '명이 나눔'); } }],
    [/^(\d{1,2})\s?분의\s?(?:1|일)/, (it, m) => { if (m[1] > 1) { it.amount = Math.round(it.amount / m[1]); it.notes.push(m[1] + '분의 1'); } }],
    [/^(\d{1,2})\s?개월(?:\s?무이자)?(?:\s?할부)?/, (it, m) => { it.memoTail = m[1] + '개월 할부'; }],
    [/^(?:일시불|씩|짜리|어치|이야|입니다|이에요|예요|요)(?=\s|$)/, () => {}],
  ];
  function parseMany(text, ctx) {
    ctx = ctx || {};
    const now = ctx.now || new Date();
    let s = ' ' + String(text || '').replace(/[\n\r]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
    let date, account;
    [date, s] = takeDate(s, now);
    [account, s] = pick(s, ctx.accounts);
    s = ' ' + s.replace(/\s+/g, ' ').trim() + ' ';
    // 금액 찾기: "…원"으로 끝나는 수(한글 숫자 포함), 또는 "원" 없이 쓴 100 이상의 숫자
    const re = new RegExp('((?:[' + N + ']+ ?)+)원|(\\d[\\d,]*(?:\\s?[억만천]\\s?[\\d,]*)*)(?![\\d,]|\\s?(?:%|퍼센트|프로|개월|명|분의|' + UNIT + '))', 'g');
    const found = [];
    let m;
    while ((m = re.exec(s))) {
      const v = koNumber(m[1] || m[2]);
      if (v > 0 && (m[1] || v >= 100)) found.push({ at: m.index, end: m.index + m[0].length, v });
    }
    const items = [];
    let pos = 0, carry = '';
    for (const f of found) {
      if (f.at < pos) continue;
      const desc = carry + s.slice(pos, f.at);
      let rest = s.slice(f.end), used = 0;
      const lead = () => { const sp = rest.match(/^\s*/)[0].length; return rest.slice(sp); };
      // "배달비 3,000원 포함 23,000원": 앞 금액은 뒤 금액에 들어 있다
      if (/^포함/.test(lead())) { carry = desc + ' '; pos = f.end + rest.indexOf('포함') + 2; continue; }
      // "치킨 2만원 2천원 할인": 앞 건에서 깎는다
      if (/^(?:할인|깎|빼고)/.test(lead()) && items.length) {
        const last = items[items.length - 1];
        last.amount = Math.max(0, last.amount - f.v); last.notes.push(f.v.toLocaleString('ko-KR') + '원 할인');
        const w = rest.match(/^\s*\S+/)[0].length; pos = f.end + w; carry = desc.trim() ? desc + ' ' : ''; continue;
      }
      const it = { amount: f.v, notes: [], memoTail: '', desc };
      for (let again = true; again;) {
        again = false;
        const sp = rest.match(/^\s*/)[0].length, body = rest.slice(sp);
        for (const [mre, fn] of MODS) {
          const mm = body.match(mre);
          if (mm && mm[0]) { fn(it, mm); rest = body.slice(mm[0].length); used += sp + mm[0].length; again = true; break; }
        }
      }
      items.push(it); carry = ''; pos = f.end + used;
    }
    if (!items.length) return [];
    const tail = carry + s.slice(pos);
    const hasDesc = it => memoOf(it.desc) !== '';
    // 금액 뒤에 남은 말: 설명이 없는 건이 있으면 거기에("5000원 커피"), 아니면 마지막 건에 붙인다
    if (tail.trim()) { const t = items.find(it => !hasDesc(it)) || items[items.length - 1]; t.desc += ' ' + tail; }
    return items.map(it => {
      let d = ' ' + it.desc.replace(/\s+/g, ' ').trim() + ' ';
      if (/(?:^|\s)(?:반반|반띵|더치페이|더치)(?=\s|$)/.test(d) && !it.notes.includes('반반')) { it.amount = Math.round(it.amount / 2); it.notes.push('반반'); d = d.replace(/(?:반반|반띵|더치페이|더치)/, ' '); }
      const k = kindOf(d);
      let payee;
      [payee, d] = pick(d, ctx.payees);
      const memo = [memoOf(d), it.memoTail].filter(Boolean).join(' ');
      return { amount: it.amount, kind: k.kind, kindFound: k.kindFound, date, account, payee, memo, note: it.notes.join(' · ') };
    });
  }

  global.Voice = { parse, parseMany, koNumber };
})(typeof window !== 'undefined' ? window : globalThis);
