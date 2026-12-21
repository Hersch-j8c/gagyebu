/*
 * 결제 문자 인식 테스트: node tests/sms.test.js
 * 문자 내용은 모두 지어낸 것이다(실제 문자 형식을 흉내 낸 가짜).
 */
'use strict';
const assert = require('assert');
require('../sms.js');
const { Sms } = globalThis;

let pass = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ✓', name); }
  catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; }
}
const NOW = new Date(2026, 11, 21, 15, 0); // 2026-12-21
const one = text => { const r = Sms.parse(text, NOW); assert.strictEqual(r.length, 1, '한 통으로 읽혀야 함: ' + JSON.stringify(r)); return r[0]; };
function check(text, want) {
  const m = one(text);
  for (const k of Object.keys(want)) assert.deepStrictEqual(m[k], want[k], `${k}: ${JSON.stringify(m[k])} ≠ ${JSON.stringify(want[k])}`);
  return m;
}

console.log('카드 문자');

test('신한카드: 한 줄 형식', () => {
  check('[Web발신]\n신한카드(1234)승인 홍*동 12,300원(일시불)12/21 14:30 스타벅스강남점 누적1,234,567원',
    { issuer: '신한', id: '1234', kind: 'expense', amount: 12300, date: '2026-12-21', time: '14:30', merchant: '스타벅스강남점', installment: '일시불', isCard: true });
});

test('KB국민카드: 여러 줄 형식, 가려진 카드번호', () => {
  check('[Web발신]\nKB국민카드1*3*승인\n홍*동\n45,000원 일시불\n12/20 19:05\n이마트 성수점\n누적1,200,000원',
    { issuer: 'KB국민', id: '1*3*', amount: 45000, date: '2026-12-20', merchant: '이마트 성수점' });
});

test('삼성카드: 이름 뒤 끝자리', () => {
  check('[Web발신]\n삼성1234승인 홍*동\n8,900원 일시불\n12/19 08:12 지에스25역삼\n누적567,800원',
    { issuer: '삼성', id: '1234', amount: 8900, date: '2026-12-19', merchant: '지에스25역삼' });
});

test('현대카드: 카드 이름에 영문', () => {
  check('[Web발신]\n현대카드 M 승인\n홍*동\n32,000원 일시불\n12/18 12:40\n쿠팡\n누적890,000원',
    { issuer: '현대', amount: 32000, date: '2026-12-18', merchant: '쿠팡' });
});

test('롯데·하나·우리·NH·BC 카드', () => {
  check('[Web발신]\n롯데카드 홍*동님 15,000원 일시불 승인 12/17 13:00 김밥천국', { issuer: '롯데', amount: 15000, merchant: '김밥천국' });
  check('[Web발신]\n하나카드(5*7*) 홍*동님 12/16 18:30 일시불 27,500원 올리브영 누적 300,000원', { issuer: '하나', amount: 27500, date: '2026-12-16', merchant: '올리브영' });
  check('[Web발신]\n우리카드(9876)승인\n홍*동님\n6,500원 일시불\n12/15 09:10\n파리바게뜨', { issuer: '우리', id: '9876', amount: 6500, merchant: '파리바게뜨' });
  check('[Web발신]\nNH카드1*2*승인\n홍*동\n110,000원 3개월\n12/14 20:00\n하이마트', { issuer: 'NH농협', amount: 110000, installment: '3개월', merchant: '하이마트' });
  check('[Web발신]\nBC카드(4321)승인 홍*동님 4,800원 일시불 12/13 07:55 메가커피', { issuer: 'BC', amount: 4800, merchant: '메가커피' });
});

test('체크카드: 잔액은 금액이 아님', () => {
  const m = check('[Web발신]\n신한체크(5678)승인 홍*동 3,500원 12/21 08:01 씨유역삼점 잔액1,234,500원',
    { issuer: '신한', id: '5678', amount: 3500, merchant: '씨유역삼점', balance: 1234500, isCard: true });
  assert.strictEqual(m.kind, 'expense');
});

test('승인취소는 환불(수입)로', () => {
  check('[Web발신]\n신한카드(1234)승인취소 홍*동 12,300원(일시불)12/21 15:00 스타벅스강남점',
    { kind: 'income', cancel: true, amount: 12300, merchant: '스타벅스강남점' });
  check('[Web발신]\nKB국민카드1*3*취소\n홍*동\n45,000원\n12/20 19:30\n이마트 성수점', { kind: 'income', cancel: true, amount: 45000, merchant: '이마트 성수점' });
});

test('해외 결제: 외화로 표시', () => {
  check('[Web발신]\n신한카드(1234)해외승인 홍*동 USD 12.34 12/21 03:10 AMAZON.COM',
    { amount: 12.34, currency: 'USD', date: '2026-12-21', merchant: 'AMAZON.COM' });
});

console.log('은행 문자');

test('KB국민은행: 출금, 원 표시 없음', () => {
  check('[Web발신]\n[KB]12/21 14:30\n123456**789\n김가게\n출금\n50,000\n잔액1,234,567',
    { issuer: 'KB국민', kind: 'expense', amount: 50000, date: '2026-12-21', id: '123456**789', balance: 1234567, isCard: false, merchant: '김가게' });
});

test('신한·우리·농협: 입금과 출금', () => {
  check('[Web발신]\n신한 12/21 09:00\n110-***-123456\n입금 2,500,000\n잔액 3,000,000\n급여', { issuer: '신한', kind: 'income', amount: 2500000, merchant: '급여', id: '110-***-123456' });
  check('[Web발신]\n우리 12/20 11:20\n*123456\n출금 30,000원\n관리비\n잔액 970,000원', { issuer: '우리', kind: 'expense', amount: 30000, merchant: '관리비', id: '*123456' });
  check('[Web발신]\n농협 출금70,000원\n12/19 16:45 302-****-1234-56 통신요금 잔액900,000원', { issuer: 'NH농협', kind: 'expense', amount: 70000, date: '2026-12-19', merchant: '통신요금' });
});

test('카카오뱅크·토스', () => {
  check('[카카오뱅크] 홍*동님 12/21 10:00 출금 15,000원 배달의민족 잔액 85,000원', { issuer: '카카오뱅크', kind: 'expense', amount: 15000, merchant: '배달의민족' });
  check('토스뱅크 입금 100,000원 12/21 김철수 잔액 500,000원', { issuer: '토스뱅크', kind: 'income', amount: 100000, merchant: '김철수' });
});

console.log('날짜와 묶음');

test('연도가 없으면 올해, 미래가 되면 작년', () => {
  const jan = new Date(2027, 0, 3);
  assert.strictEqual(Sms.parse('신한카드(1234)승인 홍*동 1,000원 12/30 10:00 편의점', jan)[0].date, '2026-12-30');
  assert.strictEqual(Sms.parse('신한카드(1234)승인 홍*동 1,000원 01/02 10:00 편의점', jan)[0].date, '2027-01-02');
  assert.strictEqual(Sms.parse('신한카드(1234)승인 홍*동 1,000원 2025-03-04 10:00 편의점', jan)[0].date, '2025-03-04');
});

test('날짜가 없으면 오늘 날짜를 쓰고 표시', () => {
  const m = one('신한카드(1234)승인 홍*동 1,000원 편의점');
  assert.strictEqual(m.date, '2026-12-21'); assert.strictEqual(m.dateFound, false);
});

test('여러 통을 한꺼번에 붙여넣기', () => {
  const r = Sms.parse('[Web발신]\n신한카드(1234)승인 홍*동 12,300원(일시불)12/21 14:30 스타벅스\n[Web발신]\nKB국민카드1*3*승인\n홍*동\n45,000원 일시불\n12/20 19:05\n이마트\n누적1,200,000원', NOW);
  assert.deepStrictEqual(r.map(m => [m.amount, m.merchant]), [[12300, '스타벅스'], [45000, '이마트']]);
  const r2 = Sms.parse('신한카드(1234)승인 홍*동 1,000원 12/21 10:00 가게하나\n\n삼성1234승인 홍*동\n2,000원 일시불\n12/21 11:00 가게둘', NOW);
  assert.deepStrictEqual(r2.map(m => m.amount), [1000, 2000]);
});

test('결제 문자가 아닌 것은 건너뜀', () => {
  assert.strictEqual(Sms.parse('[Web발신]\n신한카드 승인거절 홍*동 12,300원 한도초과', NOW).length, 0);
  assert.strictEqual(Sms.parse('[Web발신] 인증번호 123456 을 입력하세요', NOW).length, 0);
  assert.strictEqual(Sms.parse('[Web발신]\n삼성카드 12월 결제예정금액 345,000원', NOW).length, 0);
  assert.strictEqual(Sms.parse('안녕하세요 내일 만나요', NOW).length, 0);
  assert.strictEqual(Sms.parse('', NOW).length, 0);
});

console.log('계좌 고르기');

test('기억해 둔 열쇠로 계좌를 고름: 더 구체적인 쪽, 카드 문자는 카드 우선', () => {
  const accounts = [
    { id: 'bank', type: 'checking', smsMatch: '신한' },
    { id: 'credit', type: 'card', smsMatch: '신한 1234' },
    { id: 'check', type: 'card', smsMatch: '신한 5678, 신한체크' },
    { id: 'none', type: 'card' },
  ];
  const pick = text => (Sms.matchAccount(one(text), accounts) || {}).id;
  assert.strictEqual(pick('신한카드(1234)승인 홍*동 1,000원 12/21 10:00 편의점'), 'credit');
  assert.strictEqual(pick('신한체크(5678)승인 홍*동 1,000원 12/21 10:00 편의점'), 'check');
  assert.strictEqual(pick('신한 12/21 09:00\n110-***-123456\n입금 2,500,000\n잔액 3,000,000'), 'bank');
  assert.strictEqual(pick('삼성1234승인 홍*동\n2,000원 일시불\n12/21 11:00 가게'), undefined);
});

test('인식한 열쇠를 그대로 기억시키면 다음에 같은 카드로 맞음', () => {
  const m = one('[Web발신]\nKB국민카드1*3*승인\n홍*동\n45,000원 일시불\n12/20 19:05\n이마트');
  assert.strictEqual(m.key, 'KB국민 1*3*');
  const acc = { id: 'kb', type: 'card', smsMatch: m.key };
  assert.strictEqual(Sms.matchAccount(one('[Web발신]\nKB국민카드1*3*승인\n홍*동\n9,000원 일시불\n12/21 10:00\n다이소'), [acc]), acc);
});

console.log('사진에서 읽은 글자');

test('사진 인식의 흔한 실수를 바로잡은 뒤 읽음', () => {
  const raw = '[ Web 발신 ]\r\n신한카드( 1234 )승인 홍*동\r\n12.300 윈 일시불\r\n12 / 20 14 : 05 가짜커피점\r\n누적 345,600원';
  const clean = Sms.cleanOcr(raw);
  assert.ok(clean.includes('[Web발신]') && clean.includes('12,300원') && clean.includes('12/20 14:05') && clean.includes('(1234)'), clean);
  const m = Sms.parse(clean, new Date(2026, 11, 21));
  assert.strictEqual(m.length, 1);
  assert.strictEqual(m[0].amount, 12300);
  assert.strictEqual(m[0].date, '2026-12-20');
  assert.strictEqual(m[0].merchant, '가짜커피점');
  assert.strictEqual(m[0].issuer, '신한');
});

test('머리말을 잘못 읽고 빈 줄이 끼어도 한 통으로 읽음', () => {
  const now = new Date(2026, 11, 21);
  const a = Sms.parse(Sms.cleanOcr('[//66발신]\n\n신한카드(1234)승인 홍*동\n12,300원 일시불\n\n12/20 14:05 가짜커피점\n누적 345,600원'), now);
  assert.strictEqual(a.length, 1);
  assert.strictEqual(a[0].date, '2026-12-20'); assert.strictEqual(a[0].merchant, '가짜커피점'); assert.strictEqual(a[0].amount, 12300);
  // 머리말이 아예 없는 경우(말풍선만 찍힌 사진)
  const b = Sms.parse(Sms.cleanOcr('신한카드(1234)승인 홍*동\n12,300원 일시불\n\n12/20 14:05 가짜커피점\n누적 345,600원\n\n신한카드(1234)승인 홍*동\n4,500원 일시불\n12/21 09:10 가짜빵집'), now);
  assert.strictEqual(b.length, 2);
  assert.deepStrictEqual(b.map(m => [m.date, m.amount, m.merchant]), [['2026-12-20', 12300, '가짜커피점'], ['2026-12-21', 4500, '가짜빵집']]);
  // 머리말이 있는 두 통
  const c = Sms.parse(Sms.cleanOcr('[Web 발신]\n신한카드(1234)승인 홍*동\n\n12,300원 일시불\n12/20 14:05 가짜커피점\n\n[Web발신]\n신한카드(1234)승인 홍*동\n4,500원 일시불\n\n12/21 09:10 가짜빵집'), now);
  assert.deepStrictEqual(c.map(m => [m.date, m.amount, m.merchant]), [['2026-12-20', 12300, '가짜커피점'], ['2026-12-21', 4500, '가짜빵집']]);
});

test('멀쩡한 문자는 그대로 둠', () => {
  const t = '[Web발신]\n신한카드(1234)승인 홍*동\n12,300원 일시불\n12/20 14:05 가짜커피점\n누적 345,600원';
  assert.strictEqual(Sms.cleanOcr(t), t);
  assert.strictEqual(Sms.cleanOcr(''), '');
});

console.log(`\n${pass}개 통과${process.exitCode ? ' · 실패 있음' : ''}`);
