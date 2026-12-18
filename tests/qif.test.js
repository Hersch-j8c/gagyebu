/*
 * QIF 가져오기 회귀 테스트 (가짜 데이터만 사용 — 실제 가계부 데이터를 넣지 말 것)
 * 실행: node tests/qif.test.js   또는   npm test
 */
'use strict';
const assert = require('assert');
require('../qif.js');
const { QIF } = globalThis;

let n = 0;
const uid = () => 'id' + n++;
const q = lines => lines.join('\r\n') + '\r\n';
let pass = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ✓', name); }
  catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; }
}

console.log('QIF 가져오기');

test('날짜 형식: M/D/YYYY, M/D\'YY, YYYY-MM-DD, D/M/YYYY', () => {
  assert.strictEqual(QIF.parseDate('1/31/2027', 'MDY'), '2027-01-31');
  assert.strictEqual(QIF.parseDate("1/ 5'26", 'MDY'), '2026-01-05');
  assert.strictEqual(QIF.parseDate('2026-12-18', 'MDY'), '2026-12-18');
  assert.strictEqual(QIF.parseDate('31/1/2027', 'DMY'), '2027-01-31');
  assert.strictEqual(QIF.detectDateOrder(['12/18/2026', '1/31/2027']), 'MDY');
  assert.strictEqual(QIF.detectDateOrder(['18/12/2026']), 'DMY');
});

test('금액: 쉼표, 음수, 소수', () => {
  assert.strictEqual(QIF.parseAmount('-45,000.00'), -45000);
  assert.strictEqual(QIF.parseAmount('16500000.00'), 16500000);
  assert.strictEqual(QIF.parseAmount('1,234.5'), 1234.5);
});

test('SplashMoney 형식: !Type 머리말 없음, 분류/클래스, 하위 분류', () => {
  const text = q(['D12/18/2026', 'T-20000.00', 'C*', 'P회비 및 후원금', 'M메모', 'LMisc/Business', '^',
    'D12/17/2026', 'T-5000.00', 'PTaxi', 'LAuto:Payment/Personal', '^']);
  const r = QIF.buildImport([{ name: '현금.qif', text }], {}, { uid });
  assert.strictEqual(r.accounts.length, 1);
  assert.strictEqual(r.accounts[0].name, '현금');
  assert.strictEqual(r.txns.length, 2);
  const t = r.txns.find(x => x.amount === -20000);
  assert.strictEqual(t.date, '2026-12-18');
  assert.strictEqual(t.cleared, true);
  const cat = r.categories.find(c => c.id === t.categoryId);
  assert.strictEqual(cat.name, 'Misc');
  const sub = r.categories.find(c => c.name === 'Payment');
  assert.ok(sub && r.categories.find(c => c.id === sub.parentId).name === 'Auto');
});

test('상대 계좌 없는 "Transfer"끼리 같은 날·반대 금액으로 짝맞춤', () => {
  const a = q(['D12/6/2026', 'T-200000.00', 'PTransfer', 'L/Personal', '^', 'D12/7/2026', 'T-999.00', 'PTransfer', 'L/Personal', '^']);
  const b = q(['D12/6/2026', 'T200000.00', 'PTransfer', 'L/Personal', '^']);
  const r = QIF.buildImport([{ name: 'A.qif', text: a }, { name: 'B.qif', text: b }], {}, { uid });
  const out = r.txns.find(t => t.amount === -200000), inn = r.txns.find(t => t.amount === 200000);
  assert.strictEqual(out.transferTxnId, inn.id);
  assert.strictEqual(inn.transferTxnId, out.id);
  assert.strictEqual(out.transferAccountId, inn.accountId);
  const lonely = r.txns.find(t => t.amount === -999);
  assert.strictEqual(lonely.transfer, true, '짝이 없으면 상대 미상 이체로 표시');
  assert.strictEqual(r.summary.transfersUnknown, 1);
});

test('[계좌] 형식 이체: 상대 파일이 없으면 상대편 거래를 만들어 잔액 유지', () => {
  const a = q(['!Type:Bank', 'D3/1/2026', 'T-50000', 'P적금', 'L[적금통장]', '^']);
  const r = QIF.buildImport([{ name: '입출금.qif', text: a }], {}, { uid });
  assert.strictEqual(r.accounts.length, 2);
  const sum = r.txns.reduce((s, t) => s + t.amount, 0);
  assert.strictEqual(sum, 0);
});

test('개시 잔액(Opening Balance) 반영', () => {
  const a = q(['!Account', 'N생활비', 'TBank', '^', '!Type:Bank', 'D1/1/2026', 'T1000000', 'POpening Balance', 'L[생활비]', '^', 'D1/2/2026', 'T-3000', 'P커피', '^']);
  const r = QIF.buildImport([{ name: 'x.qif', text: a }], {}, { uid });
  assert.strictEqual(r.accounts[0].name, '생활비');
  assert.strictEqual(r.accounts[0].openingBalance, 1000000);
  assert.strictEqual(r.txns.length, 1);
});

test('분할 거래(S/$/E)', () => {
  const a = q(['D2/1/2026', 'T-30000', 'P마트', 'SGroceries', '$-20000', 'E식료품', 'SHousehold', '$-10000', '^']);
  const r = QIF.buildImport([{ name: 'x.qif', text: a }], {}, { uid });
  const t = r.txns[0];
  assert.strictEqual(t.splits.length, 2);
  assert.strictEqual(t.splits[0].amount + t.splits[1].amount, -30000);
  assert.strictEqual(t.splits[0].memo, '식료품');
});

test('같은 파일을 다시 가져오면 중복을 건너뜀', () => {
  const a = q(['D2/1/2026', 'T-30000', 'P마트', '^', 'D2/1/2026', 'T-30000', 'P마트', '^']);
  const first = QIF.buildImport([{ name: 'x.qif', text: a }], {}, { uid });
  const data = { accounts: first.accounts, categories: first.categories, txns: first.txns };
  const again = QIF.buildImport([{ name: 'x.qif', text: a }], data, { uid });
  assert.strictEqual(again.txns.length, 0);
  assert.strictEqual(again.summary.dupSkipped, 2);
});

test('나중에 다른 계좌를 가져오면 기존 "상대 미상" 이체와 짝맞춤', () => {
  const a = q(['D12/6/2026', 'T-70000', 'PTransfer', '^']);
  const first = QIF.buildImport([{ name: 'A.qif', text: a }], {}, { uid });
  const data = { accounts: first.accounts, categories: [], txns: first.txns };
  const b = q(['D12/6/2026', 'T70000', 'PTransfer', '^']);
  const r = QIF.buildImport([{ name: 'B.qif', text: b }], data, { uid });
  assert.strictEqual(r.existingUpdates.length, 1);
  assert.strictEqual(r.existingUpdates[0].transferTxnId, r.txns[0].id);
});

console.log(`\n${pass}개 통과${process.exitCode ? ' · 실패 있음' : ''}`);
