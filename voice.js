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

  const CUR = { '$': 'USD', 'US$': 'USD', USD: 'USD', 달러: 'USD', JPY: 'JPY', '¥': 'JPY', '￥': 'JPY', 엔: 'JPY', EUR: 'EUR', '€': 'EUR', 유로: 'EUR', CNY: 'CNY', 위안: 'CNY' };

  // ---------- 질문으로 찾기 ----------
  // "지난달 스타벅스 얼마 썼지" → { period: { type: 'month', offset: -1 }, term: '스타벅스' }. 질문이 아니면 null.
  // 기간을 실제 날짜로 바꾸는 일(월급일 주기 등)은 화면 쪽에서 한다.
  const PERIODS = [
    [/그저께|그제|엊그제/, { type: 'day', offset: -2, label: '그제' }], [/어제|어저께/, { type: 'day', offset: -1, label: '어제' }], [/오늘/, { type: 'day', offset: 0, label: '오늘' }],
    [/지지난\s?주/, { type: 'week', offset: -2, label: '지지난주' }], [/지난\s?주|저번\s?주/, { type: 'week', offset: -1, label: '지난주' }], [/이번\s?주|금주/, { type: 'week', offset: 0, label: '이번 주' }],
    [/지지난\s?달/, { type: 'month', offset: -2, label: '지지난달' }], [/지난\s?달|저번\s?달|전월/, { type: 'month', offset: -1, label: '지난달' }], [/이번\s?달|이달|금월/, { type: 'month', offset: 0, label: '이번 달' }],
    [/재작년/, { type: 'year', offset: -2, label: '재작년' }], [/작년|지난\s?해/, { type: 'year', offset: -1, label: '작년' }], [/올해|금년|이번\s?해/, { type: 'year', offset: 0, label: '올해' }],
    [/전체|지금까지|여태|모두|전부/, { type: 'all', label: '전체 기간' }],
  ];
  function parseQuery(text) {
    let s = ' ' + String(text || '').replace(/\s+/g, ' ').trim() + ' ';
    if (!/얼마|몇\s?(?:건|번|회)|합계|총액|총\s?지출|총\s?수입|썼지|썼나|썼니|썼어\s?\?|[?？]\s*$/.test(s)) return null;
    let period = null, m;
    if ((m = s.match(/(?:(\d{4})\s?년\s?)?(\d{1,2})\s?월(?!\s?\d)/)) && +m[2] >= 1 && +m[2] <= 12) { period = { type: 'monthNum', year: m[1] ? +m[1] : null, month: +m[2], label: (m[1] ? m[1] + '년 ' : '') + (+m[2]) + '월' }; s = s.replace(m[0], ' '); }
    else if ((m = s.match(/(\d{4})\s?년/))) { period = { type: 'yearNum', year: +m[1], label: m[1] + '년' }; s = s.replace(m[0], ' '); }
    else for (const [re, p] of PERIODS) if ((m = s.match(re))) { period = Object.assign({}, p); s = s.replace(m[0], ' '); break; }
    const kind = /수입|입금|벌었|들어왔|받았/.test(s) ? 'income' : 'expense';
    const term = s.split(' ')
      .map(w => w.replace(/[?？.,!]+$/, '').replace(/(에서|으로|에는|에|은|는|을|를|로|이|가)$/, w2 => (w.length - w2.length >= 2 ? '' : w2)))
      .filter(w => w && !/^(얼마(나|를|야|지|예요|에요|임|인지)?|몇|건|번|회|합계|총액?|지출|수입|입금|사용|결제|돈|쓴|썼(지|나|니|어|어요|는지|을까)?|벌었(지|나|어|어요)?|들어왔(지|나|어|어요)?|받았(지|나|어|어요)?|알려줘|알려|줘|보여줘|보여|동안|에|에서|은|는|총|한|했(지|나|어|어요)?|이야|야|요|지|쓴거|쓴게|거|게)$/.test(w))
      .join(' ').trim();
    return { period: period || { type: 'month', offset: 0, label: '이번 달' }, term, kind };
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
    [/^(\d{1,2})\s?개월(?:\s?무이자)?(?:\s?할부)?/, (it, m) => { it.memoTail = [it.memoTail, m[1] + '개월 할부'].filter(Boolean).join(' '); }],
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
    let found = [];
    let m;
    // 외화: "$12.50", "USD 12.50", "700엔", "5달러", "4.5유로", "35위안" → 환율(ctx.fx, 1단위당 원)로 바꾼다
    const fx = ctx.fx || {};
    const foreign = [];
    const fre = new RegExp('(US\\$|USD|JPY|EUR|CNY|\\$|€|¥|￥)\\s?(\\d[\\d,]*(?:\\.\\d+)?)|((?:\\d[\\d,]*(?:\\.\\d+)?)|(?:[' + N + ']+ ?)+)\\s?(달러|유로|위안|엔|USD|JPY|EUR|CNY)(?=[\\s.,]|$)', 'gi');
    while ((m = fre.exec(s))) {
      const cur = CUR[(m[1] || m[4]).toUpperCase()], raw = (m[2] || m[3]).replace(/[\s,]/g, '');
      const v = /^[\d.]+$/.test(raw) ? parseFloat(raw) : koNumber(raw);
      if (!cur || !(v > 0)) continue;
      // 한글 숫자 한 글자가 단위에 바로 붙은 것은 낱말일 수 있다("이유로", "오엔") → 건너뜀
      if (m[3] && !/^[\d.]+$/.test(raw) && raw.length === 1 && !/\s/.test(m[0])) continue;
      foreign.push({ at: m.index, end: m.index + m[0].length, v: fx[cur] > 0 ? Math.round(v * fx[cur]) : 0, fx: { currency: cur, amount: v, rate: fx[cur] > 0 ? +fx[cur] : 0 } });
    }
    while ((m = re.exec(s))) {
      const v = koNumber(m[1] || m[2]), at = m.index, end = m.index + m[0].length;
      if (foreign.some(f => at < f.end && end > f.at)) continue; // 외화 금액과 겹치는 숫자는 건너뜀
      if (v > 0 && (m[1] || v >= 100)) found.push({ at, end, v });
    }
    found = found.concat(foreign).sort((a, b) => a.at - b.at);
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
      const it = { amount: f.v, notes: [], memoTail: '', desc, fx: f.fx || null };
      if (f.fx) { it.memoTail = f.fx.currency + ' ' + f.fx.amount; if (f.fx.rate) it.notes.push(f.fx.currency + ' ' + f.fx.amount + ' × ' + f.fx.rate.toLocaleString('ko-KR')); }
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
      return { amount: it.amount, kind: k.kind, kindFound: k.kindFound, date, account, payee, memo, note: it.notes.join(' · '), fx: it.fx };
    });
  }

  // ---------- 기본 분류(6묶음 20종)와 분류 추천 ----------
  // [묶음 이름, [[분류 이름, 이 분류로 보는 낱말들], …]]
  const CATS = [
    ['식생활', [
      ['식비', '점심 저녁 아침 식사 밥 김밥 국밥 찌개 분식 떡볶이 라면 라멘 짜장 짬뽕 치킨 피자 햄버거 버거 족발 보쌈 삼겹살 고기 초밥 스시 돈까스 파스타 샐러드 도시락 배달 반찬 장보기 마트 식당 식료품 과일 정육 야식 외식 마라탕'],
      ['카페/간식', '커피 카페 라떼 아메리카노 스타벅스 디저트 케이크 빵 베이커리 간식 과자 아이스크림 음료 버블티 도넛 편의점'],
    ]],
    ['이동·주거', [
      ['교통', '버스 지하철 택시 기차 KTX SRT 고속버스 교통카드 교통비 따릉이 킥보드'],
      ['자동차/주유', '주유 기름 휘발유 경유 세차 주차 주차비 톨게이트 하이패스 통행료 자동차 정비 타이어 엔진오일 대리운전 충전'],
      ['주거/통신', '월세 관리비 전기 전기요금 가스 가스비 수도 수도요금 난방 인터넷 통신비 휴대폰 핸드폰 요금 전세 이사'],
    ]],
    ['쇼핑·생활', [
      ['쇼핑', '쇼핑 쿠팡 네이버페이 백화점 아울렛 가전 가구 전자제품'],
      ['생활용품', '다이소 생활용품 세제 휴지 화장지 샴푸 치약 칫솔 주방 청소 수건 건전지'],
      ['미용/패션', '미용실 헤어 커트 펌 염색 네일 화장품 옷 신발 가방 의류 세탁 세탁소 수선'],
    ]],
    ['건강·여가', [
      ['의료/건강', '병원 약국 약값 진료 치과 안과 한의원 검진 건강검진 영양제 주사 처방'],
      ['운동/레저', '헬스 헬스장 필라테스 요가 수영 골프 등산 테니스 볼링 운동 자전거 캠핑 낚시'],
      ['문화/여가', '영화 공연 전시 콘서트 뮤지컬 책 도서 서점 게임 노래방 피시방 만화 취미'],
      ['구독/디지털', '구독 넷플릭스 유튜브 멜론 스포티파이 디즈니 티빙 웨이브 왓챠 아이클라우드 클라우드 앱 결제 멤버십'],
      ['여행/숙박', '여행 숙박 호텔 모텔 펜션 리조트 항공 항공권 비행기 렌터카 에어비앤비 면세점'],
    ]],
    ['사람·관계', [
      ['모임/회식', '모임 회식 술 술자리 맥주 소주 호프 동창회 뒤풀이 회비 2차'],
      ['경조사/선물', '축의금 부의금 조의금 경조사 결혼식 장례 돌잔치 선물 용돈 꽃 화환 세뱃돈'],
      ['교육/육아', '학원 학원비 과외 등록금 수업료 교재 문제집 학습지 어린이집 유치원 기저귀 분유 장난감 육아 급식'],
      ['반려동물', '사료 동물병원 강아지 고양이 반려 애견 펫 간식캔'],
    ]],
    ['돈·기타', [
      ['금융/보험', '보험 보험료 이자 대출 수수료 세금 적금 연금 카드값 연회비 과태료 범칙금'],
      ['수입', '월급 급여 보너스 상여 수당 용돈받음 환급 이자수입 배당 부수입'],
      ['기타', ''],
    ]],
  ];
  // 글에 든 낱말로 분류 이름을 짐작한다. 가장 긴 낱말이 맞은 분류를 고른다. 못 찾으면 ''
  function guessCategory(text, kind) {
    const s = String(text || '').replace(/\s+/g, '').toLowerCase();
    if (!s) return '';
    let best = '', len = 0;
    for (const [, list] of CATS) for (const [name, words] of list) {
      if ((name === '수입') !== (kind === 'income')) continue;
      for (const w of words.split(' ')) if (w && w.length > len && s.includes(w.toLowerCase())) { best = name; len = w.length; }
    }
    return best || (kind === 'income' ? '수입' : '');
  }
  // "매달 25일 넷플릭스 17000원" → { day: 25, text: '넷플릭스 17000원' }. 말일은 31. 고정비 말이 아니면 null
  function parseFixed(text) {
    const s = String(text || '');
    const m = s.match(/(?:매달|매월|달마다|다달이)\s*(?:(\d{1,2})\s*일|(말일|월말))?\s*(?:에|마다)?/);
    if (!m) return null;
    const day = m[2] ? 31 : m[1] ? +m[1] : 0;
    if (day < 0 || day > 31) return null;
    return { day, text: (s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim() };
  }

  // "월 예산 80만원" → 800000. 예산을 정하는 말이 아니면 null
  function parseBudget(text) {
    const s = String(text || ''), re = /(?:이번\s?달|한\s?달|전체|월)\s*예산(?:은|을|이)?/;
    if (!re.test(s) || /얼마|몇|[?？]/.test(s)) return null;
    const a = parse(s.replace(re, ' '), {}).amount;
    return a > 0 ? a : null;
  }

  global.Voice = { parse, parseMany, parseQuery, koNumber, guessCategory, parseFixed, parseBudget, CATS };
})(typeof window !== 'undefined' ? window : globalThis);
