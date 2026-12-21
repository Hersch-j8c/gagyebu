/* 카드·은행 결제 문자 인식
 * 문자 형식은 회사마다, 시기마다 다르다. 그래서 회사별 틀을 외우지 않고
 * "금액·날짜·승인/취소/입금/출금·카드 끝자리·가맹점"을 각각 찾아내는 방식으로 읽는다.
 * 못 읽은 부분은 화면에서 사용자가 고칠 수 있다. */
(function (global) {
  'use strict';

  const ISSUERS = ['KB국민', '국민', 'KB', '신한', '삼성', '현대', '롯데', '하나', '우리', 'NH농협', '농협', 'NH', 'BC', '비씨', '씨티',
    '카카오뱅크', '카카오페이', '카카오', '토스뱅크', '토스', '케이뱅크', 'K뱅크', 'IBK기업', '기업', 'IBK', 'SC제일', '새마을금고', '새마을', 'MG',
    '우체국', '수협', '신협', '광주', '전북', '경남', '부산', '대구', 'iM뱅크', '제주', '산업', 'KDB', '네이버페이', '페이코', '저축은행'];
  // 같은 회사를 다르게 부르는 이름은 하나로 모은다
  const ALIAS = { '국민': 'KB국민', 'KB': 'KB국민','농협': 'NH농협', 'NH': 'NH농협', '비씨': 'BC', '기업': 'IBK기업', 'IBK': 'IBK기업', 'K뱅크': '케이뱅크', '새마을': '새마을금고', 'MG': '새마을금고', '카카오': '카카오뱅크', '산업': 'KDB' };
  const ISSUER_RE = new RegExp('(' + ISSUERS.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'i');
  const SKIP_RE = /거절|인증번호|결제예정|청구금액|명세서|납부하실|연체/;
  const NUM = '-?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
  const CUR = { USD: 'USD', US$: 'USD', $: 'USD', JPY: 'JPY', EUR: 'EUR', CNY: 'CNY', GBP: 'GBP' };

  const pad = n => String(n).padStart(2, '0');
  const num = s => parseFloat(String(s).replace(/,/g, ''));

  // 여러 통을 한꺼번에 붙여넣었을 때 한 통씩 나눈다
  function split(text) {
    const t = String(text || '').replace(/\r\n?/g, '\n').trim();
    if (!t) return [];
    let parts = t.split(/\n?(?=\[(?:Web|국외|국제|해외)\s?발신\])/i);
    if (parts.length < 2) parts = t.split(/\n\s*\n+/);
    return parts.map(s => s.trim()).filter(Boolean);
  }

  function findDate(flat, now) {
    let y, m, d, mt;
    if ((mt = flat.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/))) { y = +mt[1]; m = +mt[2]; d = +mt[3]; }
    else if ((mt = flat.match(/(?:^|[^\d,.])(\d{1,2})\/(\d{1,2})(?!\d)/)) || (mt = flat.match(/(\d{1,2})월\s?(\d{1,2})일/)) || (mt = flat.match(/(?:^|[^\d,.])(\d{1,2})\.(\d{1,2})\s+\d{1,2}:\d{2}/))) { m = +mt[1]; d = +mt[2]; }
    if (!m || m < 1 || m > 12 || d < 1 || d > 31) return null;
    if (!y) {
      // 문자에는 연도가 없다. 올해로 보되, 그러면 미래가 되는 날짜(예: 1월에 본 12월 문자)는 작년으로 본다
      y = now.getFullYear();
      if (new Date(y, m - 1, d).getTime() - now.getTime() > 7 * 86400000) y--;
    }
    return `${y}-${pad(m)}-${pad(d)}`;
  }

  function findAmount(flat) {
    // 1) 외화 표기
    let mt = flat.match(new RegExp('(USD|US\\$|JPY|EUR|CNY|GBP|\\$)\\s?(' + NUM + ')', 'i'));
    if (mt) return { amount: Math.abs(num(mt[2])), currency: CUR[mt[1].toUpperCase()] || 'USD' };
    // 2) "12,300원" — 누적·잔액·한도 뒤의 숫자는 제외
    const re = new RegExp('(' + NUM + ')\\s?원', 'g');
    while ((mt = re.exec(flat))) {
      const before = flat.slice(Math.max(0, mt.index - 8), mt.index);
      if (/(누적|잔액|잔여|한도|가능|합계)[^\d]*$/.test(before)) continue;
      return { amount: Math.abs(num(mt[1])), currency: 'KRW' };
    }
    // 3) "출금 50,000" 처럼 '원'이 없는 은행 문자
    mt = flat.match(new RegExp('(?:입금|출금|결제|승인|사용|이체)\\s*(' + NUM + ')(?![\\d/:*])'));
    if (mt) return { amount: Math.abs(num(mt[1])), currency: 'KRW' };
    return null;
  }

  function findId(flat) {
    let mt;
    if ((mt = flat.match(/\((\d{4})\)/))) return mt[1];                       // 신한카드(1234)
    if ((mt = flat.match(/(\d\*\d\*)/))) return mt[1];                         // KB국민카드1*3*
    if ((mt = flat.match(/[가-힣A-Za-z](\d{4})\s?(?:승인|취소|체크|결제)/))) return mt[1]; // 삼성1234승인
    if ((mt = flat.match(/(?:^|\s)((?:\d+[-*])+[\d*]*\*[\d*-]*|\*+\d{3,})(?=\s|$)/))) return mt[1].trim(); // 110-***-123456, 1234**567, *123456
    return '';
  }

  function findMerchant(lines) {
    const out = [];
    for (let s of lines) {
      s = s.replace(/\[[^\]]*발신\]/g, ' ');
      // 카드사 이름부터 "승인/취소"까지는 머리말
      if (ISSUER_RE.test(s) && /(승인|취소)/.test(s)) s = s.replace(/^.*?(?:승인\s?취소|취소\s?승인|승인|취소)/, ' ');
      s = s.replace(/\[[^\]]*\]/g, ' ')
        .replace(new RegExp(ISSUER_RE.source + '(?:카드|은행|체크|뱅크)?', 'gi'), ' ')
        .replace(/\(\d{4}\)|\d\*\d\*/g, ' ')
        .replace(/(?:\d+[-*])+[\d*]*\*[\d*-]*|\*+\d{3,}/g, ' ')
        .replace(/[가-힣]\*+[가-힣]*님?/g, ' ')                                  // 홍*동님
        .replace(new RegExp('(누적|잔액|잔여한도|잔여|사용가능|가능|한도|합계)[^\\d-]{0,6}' + NUM + '\\s?원?', 'g'), ' ')
        .replace(new RegExp('(USD|US\\$|JPY|EUR|CNY|GBP|\\$)\\s?' + NUM, 'gi'), ' ')
        .replace(new RegExp(NUM + '\\s?원', 'g'), ' ')
        .replace(/\(?(일시불|\d{1,2}개월)\)?/g, ' ')
        .replace(/20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}\/\d{1,2}|\d{1,2}월\s?\d{1,2}일|\d{1,2}:\d{2}(?::\d{2})?/g, ' ')
        .replace(/승인\s?취소|승인|취소|출금|입금|결제|사용|해외|국내|체크|신용|카드|ATM|스마트폰|인터넷|모바일/g, ' ')
        .replace(new RegExp('(?:^|\\s)' + NUM + '(?=\\s|$)', 'g'), ' ')
        .replace(/[()\[\]:·|,]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (s && !/^[\d\s.,-]+$/.test(s)) out.push(s);
    }
    return out.join(' ').trim();
  }

  // 문자 한 통 → 거래 정보. 결제 문자가 아니면 null
  function parseOne(raw, now) {
    const lines = raw.split('\n').map(s => s.trim()).filter(Boolean);
    const flat = lines.join(' ').replace(/\[[^\]]*발신\]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!flat || SKIP_RE.test(flat)) return null;
    const amt = findAmount(flat);
    if (!amt || !amt.amount) return null;
    const cancel = /취소/.test(flat);
    const income = cancel || (/입금|환불/.test(flat) && !/출금/.test(flat));
    const im = flat.match(ISSUER_RE);
    const issuer = im ? (ALIAS[im[1]] || ALIAS[im[1].toUpperCase()] || im[1]) : '';
    const isCard = /카드|승인|일시불|개월|체크/.test(flat);
    const tm = flat.match(/(\d{1,2}):(\d{2})/);
    const date = findDate(flat, now);
    const inst = flat.match(/(일시불|\d{1,2}개월)/);
    const bal = flat.match(new RegExp('잔액\\s?(' + NUM + ')'));
    const id = findId(flat);
    return {
      raw, issuer, isCard, id,
      key: [issuer, id].filter(Boolean).join(' '), // 계좌에 기억시켜 다음부터 자동으로 고르는 열쇠
      kind: income ? 'income' : 'expense', cancel,
      amount: amt.amount, currency: amt.currency,
      date: date || `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, dateFound: !!date,
      time: tm ? `${pad(tm[1])}:${tm[2]}` : '',
      installment: inst ? inst[1] : '',
      balance: bal ? num(bal[1]) : null,
      merchant: findMerchant(lines),
    };
  }

  function parse(text, now) {
    now = now || new Date();
    return split(text).map(s => parseOne(s, now)).filter(Boolean);
  }

  // 문자에 맞는 계좌 고르기. 계좌의 smsMatch("신한 1234, 신한카드")에 적힌 낱말이 문자에 모두 들어 있으면 후보.
  // 더 구체적인(긴) 열쇠가 이긴다. 같으면 카드 문자는 카드 계좌를 우선한다.
  const norm = s => String(s || '').replace(/\s+/g, '').toLowerCase();
  function matchAccount(msg, accounts) {
    const hay = norm(msg.raw);
    let best = null, bestScore = 0;
    for (const a of accounts) {
      for (const entry of String(a.smsMatch || '').split(',')) {
        const tokens = entry.trim().split(/\s+/).map(norm).filter(Boolean);
        // 숫자 열쇠(카드 끝자리)는 더 긴 번호의 일부로 우연히 맞지 않게 앞뒤가 숫자가 아닐 때만 인정
        const has = t => (/^\d+$/.test(t) ? new RegExp('(?:^|\\D)' + t + '(?:\\D|$)').test(hay) : hay.includes(t));
        if (!tokens.length || !tokens.every(has)) continue;
        const score = tokens.join('').length * 2 + ((a.type === 'card') === !!msg.isCard ? 1 : 0);
        if (score > bestScore) { best = a; bestScore = score; }
      }
    }
    return best;
  }

  // 사진에서 읽은 글자(OCR)의 흔한 실수를 바로잡는다: "12.300 윈" → "12,300원", "12 / 21" → "12/21"
  function cleanOcr(text) {
    let t = String(text || '').replace(/\r\n?/g, '\n')
      .replace(/\[\s*(Web|국외|국제|해외)\s*발신\s*\]/gi, '[$1발신]')
      .replace(/^[\[\(\{|]?[^\n가-힣]{0,6}발\s?신\s?[\]\)\}|]?[ \t]*$/gm, m => (/^\[(Web|국외|국제|해외)발신\]$/.test(m.trim()) ? m.trim() : '[Web발신]'))
      .replace(/(^|[\s\[(])[<«(|]?[Kk<]\s?[B8]\s?(?=국민)/gm, '$1KB')
      .replace(/(\d)\s?[윈웬]/g, '$1원')
      .replace(/(\d{1,3}(?:\s?[.,]\s?\d{3})+)(\s?원)/g, (_, n) => n.replace(/\s/g, '').replace(/\./g, ',') + '원')
      .replace(/(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/g, '$1/$2')
      .replace(/(\d{1,2})\s*:\s*(\d{2})(?!\d)/g, '$1:$2')
      .replace(/\(\s*(\d{4})\s*\)/g, '($1)')
      .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    // 사진 인식은 한 통 안에도 빈 줄을 끼워 넣는다. 빈 줄 때문에 한 통이 둘로 쪼개지지 않게 한다
    if (/\[(?:Web|국외|국제|해외)발신\]/.test(t)) return t.replace(/\n{2,}/g, '\n'); // 머리말이 있으면 머리말로 나눈다
    const out = [];
    for (const part of t.split(/\n{2,}/)) {
      // 혼자서는 결제 문자가 못 되는 조각, 또는 앞 조각이 아직 날짜가 없는 경우는 앞 조각에 붙인다
      const prev = out.length ? parse(out[out.length - 1]) : null;
      if (out.length && (!parse(part).length || (prev.length && !prev[0].dateFound && !/승인|입금|출금|결제|사용/.test(part)))) out[out.length - 1] += '\n' + part;
      else out.push(part);
    }
    return out.join('\n\n');
  }

  global.Sms = { parse, split, matchAccount, cleanOcr };
})(typeof window !== 'undefined' ? window : globalThis);
