/*
 * 말로 입력 해석 테스트: node tests/voice.test.js  (지어낸 문장)
 */
'use strict';
const assert = require('assert');
require('../voice.js');
const { Voice } = globalThis;

let pass = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ✓', name); }
  catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; }
}
const NOW = new Date(2026, 11, 21, 15, 0); // 2026-12-21 (월)
const ctx = { now: NOW, accounts: ['신한 주거래통장', '신한카드', '국민 체크카드', '현금', 'Kdb direct'], payees: ['식비_외식', '식비_장보기', '교통_자동차', '급여_정기', '이마트'] };
function check(text, want) {
  const v = Voice.parse(text, ctx);
  for (const k of Object.keys(want)) assert.deepStrictEqual(v[k], want[k], `"${text}" → ${k}: ${JSON.stringify(v[k])} ≠ ${JSON.stringify(want[k])}`);
  return v;
}

console.log('금액');

test('한글 숫자와 아라비아 숫자', () => {
  const n = Voice.koNumber;
  assert.strictEqual(n('만이천삼백'), 12300);
  assert.strictEqual(n('만 이천 삼백'), 12300);
  assert.strictEqual(n('12,300'), 12300);
  assert.strictEqual(n('1만 2300'), 12300);
  assert.strictEqual(n('만 2,300'), 12300);
  assert.strictEqual(n('2만5천'), 25000);
  assert.strictEqual(n('삼만'), 30000);
  assert.strictEqual(n('천'), 1000);
  assert.strictEqual(n('오천'), 5000);
  assert.strictEqual(n('백이십만'), 1200000);
  assert.strictEqual(n('1억 2천만'), 120000000);
  assert.strictEqual(n('십오만 육천칠백'), 156700);
  assert.ok(isNaN(n('스타벅스')));
});

test('문장 속 금액: 낱말 속 숫자 글자에 속지 않음', () => {
  check('이마트 만원', { amount: 10000, payee: '이마트' });
  check('김밥천국 오천 원', { amount: 5000, memo: '김밥천국' });
  check('스타벅스 만 이천 삼백 원', { amount: 12300, memo: '스타벅스' });
  check('스타벅스 12,300원', { amount: 12300, memo: '스타벅스' });
  check('주유 5만 원 썼어', { amount: 50000, memo: '주유' });
  check('택시 12300', { amount: 12300, memo: '택시' });
  check('일요일 오일 교환 삼만 원', { amount: 30000 });
  check('그냥 메모', { amount: 0 });
});

console.log('날짜');

test('오늘·어제·그제·며칠 전·날짜', () => {
  check('오늘 커피 4,500원', { date: '2026-12-21', amount: 4500, memo: '커피' });
  check('어제 커피 4,500원', { date: '2026-12-20' });
  check('그제 커피 4,500원', { date: '2026-12-19' });
  check('3일 전 커피 4,500원', { date: '2026-12-18', amount: 4500 });
  check('12월 5일 커피 4,500원', { date: '2026-12-05', amount: 4500 });
  check('15일에 커피 4,500원', { date: '2026-12-15', amount: 4500 });
  check('25일 커피 4,500원', { date: '2026-11-25' }); // 아직 안 온 날 → 지난달
  check('커피 4,500원', { date: '' });
});

test('날짜의 "일"을 금액으로 읽지 않음', () => {
  check('20일 만원 주차', { date: '2026-12-20', amount: 10000, memo: '주차' });
});

console.log('계좌·거래처·종류');

test('계좌와 카드: 이름 전체 또는 일부로', () => {
  check('신한카드로 스타벅스 12,300원', { account: '신한카드', amount: 12300, memo: '스타벅스' });
  check('현금으로 붕어빵 삼천 원', { account: '현금', amount: 3000, memo: '붕어빵' });
  check('국민 체크카드 편의점 2,000원', { account: '국민 체크카드', memo: '편의점' });
  check('국민으로 편의점 2,000원', { account: '국민 체크카드', memo: '편의점' });
  check('주거래통장에서 관리비 15만 원', { account: '신한 주거래통장', amount: 150000, memo: '관리비' });
  check('카드로 편의점 2,000원', { account: '' }); // "카드"만으로는 고르지 않음
  // 말한 낱말이 이름의 일부일 때
  const v = Voice.parse('스타벅스에서 신한카드로 만 원', { now: NOW, accounts: ['가짜통장', '우리집신한카드'], payees: ['식비_커피'] });
  assert.strictEqual(v.account, '우리집신한카드'); assert.strictEqual(v.memo, '스타벅스');
  assert.strictEqual(Voice.parse('커피 오천 원', { now: NOW, accounts: [], payees: ['식비_커피'] }).payee, '식비_커피');
});

test('거래처: 밑줄 없이 말해도, 일부만 말해도', () => {
  check('식비 외식 만 오천 원', { payee: '식비_외식', amount: 15000, memo: '' });
  check('외식 만 오천 원 삼겹살', { payee: '식비_외식', memo: '삼겹살' });
  check('장보기 5만 원 동네마트', { payee: '식비_장보기', memo: '동네마트' });
  check('장보기 이마트 5만 원', { payee: '이마트' }); // 이름 전체가 들어 있는 쪽이 이김
  check('교통 자동차 주유 7만 원', { payee: '교통_자동차', memo: '주유' });
});

test('수입과 지출', () => {
  check('급여 정기 입금 300만 원', { kind: 'income', kindFound: true, payee: '급여_정기', amount: 3000000, memo: '' });
  check('환불 받았어 만 원', { kind: 'income', amount: 10000 });
  check('점심 팔천 원 썼어', { kind: 'expense', kindFound: true, amount: 8000, memo: '점심' });
  check('점심 팔천 원', { kind: 'expense', kindFound: false });
});

test('한 문장에 다 들어 있을 때', () => {
  check('어제 스타벅스에서 신한카드로 만 이천 삼백 원 결제 식비 외식',
    { date: '2026-12-20', account: '신한카드', amount: 12300, payee: '식비_외식', memo: '스타벅스', kind: 'expense' });
});

console.log('한 줄에 여러 건');

const many = (text, c) => Voice.parseMany(text, c || ctx);
const brief = list => list.map(i => [i.memo || i.payee, i.amount]);

test('금액마다 한 건으로 끊음', () => {
  assert.deepStrictEqual(brief(many('커피 4500원 김밥 3000원')), [['커피', 4500], ['김밥', 3000]]);
  const a = many('어제 타이어 15만원 곰탕 5천원');
  assert.deepStrictEqual(brief(a), [['타이어', 150000], ['곰탕', 5000]]);
  assert.ok(a.every(i => i.date === '2026-12-20'));
  assert.deepStrictEqual(brief(many('점심 김밥 6500원')), [['점심 김밥', 6500]]);
  assert.deepStrictEqual(brief(many('택시 12300 편의점 2,000')), [['택시', 12300], ['편의점', 2000]]);
  assert.deepStrictEqual(brief(many('김밥천국 오천 원 이마트 만 이천 원')), [['김밥천국', 5000], ['이마트', 12000]]);
  assert.deepStrictEqual(many('그냥 메모'), []);
  assert.deepStrictEqual(many(''), []);
});

test('계좌는 한 번 말하면 모든 건에, 거래처는 건마다', () => {
  const a = many('신한카드로 외식 만 오천 원 주유 5만 원');
  assert.ok(a.every(i => i.account === '신한카드'));
  assert.deepStrictEqual(a.map(i => [i.payee, i.memo, i.amount]), [['식비_외식', '', 15000], ['', '주유', 50000]]);
});

test('수량: 금액 뒤에 오면 곱함, 앞에 오면 그대로', () => {
  const a = many('아메리카노 4,500원 두 잔');
  assert.deepStrictEqual(brief(a), [['아메리카노', 9000]]); assert.strictEqual(a[0].note, '두잔');
  assert.deepStrictEqual(brief(many('생수 800원 6개 라면 4000원')), [['생수', 4800], ['라면', 4000]]);
  assert.deepStrictEqual(brief(many('아메리카노 두 잔 9000원')), [['아메리카노 두 잔', 9000]]);
});

test('할인', () => {
  const a = many('치킨 2만원 10% 할인');
  assert.deepStrictEqual(brief(a), [['치킨', 18000]]); assert.strictEqual(a[0].note, '10% 할인');
  assert.deepStrictEqual(brief(many('치킨 2만원 2천원 할인 콜라 2000원')), [['치킨', 18000], ['콜라', 2000]]);
});

test('나눠 내기: 내 몫만', () => {
  assert.deepStrictEqual(brief(many('민수랑 치킨 2만원 반반')), [['민수랑 치킨', 10000]]);
  assert.deepStrictEqual(brief(many('치킨 반반 2만원')), [['치킨', 10000]]);
  assert.deepStrictEqual(brief(many('회식 9만원 3명이서 나눠')), [['회식', 30000]]);
  assert.deepStrictEqual(brief(many('회식 9만원 3분의 1')), [['회식', 30000]]);
});

test('할부는 전체 금액으로 적고 메모에 남김', () => {
  assert.deepStrictEqual(brief(many('노트북 120만원 3개월 할부')), [['노트북 3개월 할부', 1200000]]);
  assert.deepStrictEqual(brief(many('옷 5만원 일시불 양말 3000원')), [['옷', 50000], ['양말', 3000]]);
});

test('"포함" 금액은 따로 세지 않음', () => {
  assert.deepStrictEqual(brief(many('배달비 3,000원 포함 23,000원')), [['배달비', 23000]]);
});

test('수입과 지출이 섞여도', () => {
  const a = many('급여 정기 입금 300만 원 점심 8천 원');
  assert.deepStrictEqual(a.map(i => [i.kind, i.amount]), [['income', 3000000], ['expense', 8000]]);
  assert.strictEqual(a[0].payee, '급여_정기');
});

test('금액을 먼저 말한 경우', () => {
  assert.deepStrictEqual(brief(many('5000원 커피')), [['커피', 5000]]);
});

console.log('외화');

const FX = { USD: 1400, JPY: 9.5, EUR: 1500, CNY: 195 };
const fxc = Object.assign({}, ctx, { fx: FX });

test('기호·통화 이름·한글 단위를 환율로 바꿈', () => {
  assert.deepStrictEqual(brief(many('커피 $12.50', fxc)), [['커피 USD 12.5', 17500]]);
  assert.deepStrictEqual(brief(many('세븐일레븐 700엔', fxc)), [['세븐일레븐 JPY 700', 6650]]);
  assert.deepStrictEqual(brief(many('마라탕 35위안', fxc)), [['마라탕 CNY 35', 6825]]);
  assert.deepStrictEqual(brief(many('커피 4.5유로', fxc)), [['커피 EUR 4.5', 6750]]);
  assert.deepStrictEqual(brief(many('택시 5달러', fxc)), [['택시 USD 5', 7000]]);
  assert.deepStrictEqual(brief(many('호텔 USD 120', fxc)), [['호텔 USD 120', 168000]]);
  assert.deepStrictEqual(brief(many('라멘 천 엔', fxc)), [['라멘 JPY 1000', 9500]]);
  const a = many('커피 $12.50', fxc)[0];
  assert.deepStrictEqual(a.fx, { currency: 'USD', amount: 12.5, rate: 1400 });
  assert.strictEqual(a.note, 'USD 12.5 × 1,400');
});

test('원화와 섞여도, 수량과 함께도', () => {
  assert.deepStrictEqual(brief(many('라멘 900엔 커피 4500원', fxc)), [['라멘 JPY 900', 8550], ['커피', 4500]]);
  assert.deepStrictEqual(brief(many('맥주 5달러 두 잔', fxc)), [['맥주 USD 5', 14000]]);
});

test('환율이 없으면 금액 0으로 두고 통화를 알려 줌', () => {
  const a = many('커피 $12.50')[0];
  assert.strictEqual(a.amount, 0); assert.strictEqual(a.fx.currency, 'USD'); assert.strictEqual(a.fx.rate, 0);
});

test('낱말 속 글자에 속지 않음', () => {
  assert.deepStrictEqual(brief(many('백엔드 책 3만원', fxc)), [['백엔드 책', 30000]]);
  assert.deepStrictEqual(brief(many('이유로 만원', fxc)).length, 1);
});

console.log('질문');

const q = t => Voice.parseQuery(t);

test('질문이면 기간과 찾을 말을 돌려줌', () => {
  assert.deepStrictEqual(q('지난달 스타벅스 얼마 썼지'), { period: { type: 'month', offset: -1, label: '지난달' }, term: '스타벅스', kind: 'expense' });
  assert.deepStrictEqual(q('이번 주 식비 외식 얼마'), { period: { type: 'week', offset: 0, label: '이번 주' }, term: '식비 외식', kind: 'expense' });
  assert.deepStrictEqual(q('올해 주유 합계'), { period: { type: 'year', offset: 0, label: '올해' }, term: '주유', kind: 'expense' });
  assert.deepStrictEqual(q('스타벅스에서 얼마나 썼어?').term, '스타벅스');
  assert.deepStrictEqual(q('스타벅스 얼마 썼지').period, { type: 'month', offset: 0, label: '이번 달' }); // 기간을 안 말하면 이번 달
  assert.deepStrictEqual(q('이번 달 얼마 썼지').term, ''); // 찾을 말이 없으면 전체
  assert.deepStrictEqual(q('11월 커피 몇 번').period, { type: 'monthNum', year: null, month: 11, label: '11월' });
  assert.deepStrictEqual(q('2025년 3월 마트 얼마').period, { type: 'monthNum', year: 2025, month: 3, label: '2025년 3월' });
  assert.deepStrictEqual(q('2025년 병원 얼마').period, { type: 'yearNum', year: 2025, label: '2025년' });
  assert.strictEqual(q('어제 얼마 썼지').period.type, 'day');
  assert.strictEqual(q('지난달 수입 얼마').kind, 'income');
});

test('질문이 아니면 null', () => {
  assert.strictEqual(q('커피 4500원'), null);
  assert.strictEqual(q('어제 스타벅스 만 이천 원'), null);
  assert.strictEqual(q(''), null);
});

test('분류 추천: 낱말로 기본 분류를 짐작', () => {
  const g = Voice.guessCategory;
  assert.strictEqual(g('점심 김밥'), '식비');
  assert.strictEqual(g('스타벅스 라떼'), '카페/간식');
  assert.strictEqual(g('택시'), '교통');
  assert.strictEqual(g('주유소 주유'), '자동차/주유');
  assert.strictEqual(g('넷플릭스'), '구독/디지털');
  assert.strictEqual(g('건강검진'), '의료/건강');   // 긴 낱말이 이긴다
  assert.strictEqual(g('친구 축의금'), '경조사/선물');
  assert.strictEqual(g('알 수 없는 말'), '');
  assert.strictEqual(g('월급', 'income'), '수입');
  assert.strictEqual(g('아무거나', 'income'), '수입');
  assert.strictEqual(g('월급'), '');               // 지출일 때는 수입 분류를 고르지 않는다
  assert.strictEqual(g(''), '');
});

test('기본 분류: 6묶음 20종, 이름이 겹치지 않는다', () => {
  assert.strictEqual(Voice.CATS.length, 6);
  const names = Voice.CATS.flatMap(([, l]) => l.map(c => c[0]));
  assert.strictEqual(names.length, 20);
  assert.strictEqual(new Set(names).size, 20);
});

test('고정비 말: 매달 ○일', () => {
  const f = Voice.parseFixed;
  assert.deepStrictEqual(f('매달 25일 넷플릭스 17000원'), { day: 25, text: '넷플릭스 17000원' });
  assert.deepStrictEqual(f('월세 50만원 매월 말일'), { day: 31, text: '월세 50만원' });
  assert.deepStrictEqual(f('매달 5일에 통신비 55000원'), { day: 5, text: '통신비 55000원' });
  assert.deepStrictEqual(f('매달 관리비 12만원'), { day: 0, text: '관리비 12만원' });
  assert.strictEqual(f('넷플릭스 17000원'), null);
  assert.strictEqual(f('매달 40일 이상한 말'), null);
});

test('월 예산 말', () => {
  const b = Voice.parseBudget;
  assert.strictEqual(b('월 예산 80만원'), 800000);
  assert.strictEqual(b('한 달 예산은 1,200,000원'), 1200000);
  assert.strictEqual(b('이번 달 예산 백만 원으로'), 1000000);
  assert.strictEqual(b('월 예산 얼마 남았지'), null);
  assert.strictEqual(b('예산 회의 커피 4500원'), null);
  assert.strictEqual(b('월 예산'), null);
});

test('빈 입력', () => {
  check('', { amount: 0, memo: '', payee: '', account: '' });
});

console.log(`\n${pass}개 통과${process.exitCode ? ' · 실패 있음' : ''}`);
