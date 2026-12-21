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

test('빈 입력', () => {
  check('', { amount: 0, memo: '', payee: '', account: '' });
});

console.log(`\n${pass}개 통과${process.exitCode ? ' · 실패 있음' : ''}`);
