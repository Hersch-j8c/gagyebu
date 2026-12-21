/*
 * 동기화 병합 규칙 테스트: node tests/store.test.js
 */
'use strict';
const assert = require('assert');
require('../store.js');
const { merge, emptyData } = globalThis.StoreUtil;

let pass = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ✓', name); }
  catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; }
}
const d = txns => Object.assign(emptyData(), { txns });

console.log('동기화 병합');

test('양쪽에서 새로 입력한 거래는 모두 남음', () => {
  const m = merge(d([{ id: 'pc', updatedAt: 1 }]), d([{ id: 'phone', updatedAt: 2 }]));
  assert.deepStrictEqual(m.txns.map(t => t.id).sort(), ['pc', 'phone']);
});

test('같은 거래를 양쪽에서 고치면 나중(updatedAt 큰 쪽)이 남음', () => {
  const m = merge(d([{ id: 'x', memo: 'PC', updatedAt: 10 }]), d([{ id: 'x', memo: '폰', updatedAt: 20 }]));
  assert.strictEqual(m.txns[0].memo, '폰');
  const m2 = merge(d([{ id: 'x', memo: 'PC', updatedAt: 30 }]), d([{ id: 'x', memo: '폰', updatedAt: 20 }]));
  assert.strictEqual(m2.txns[0].memo, 'PC');
});

test('삭제 표시(deleted)도 최신이면 전파됨', () => {
  const m = merge(d([{ id: 'x', updatedAt: 10 }]), d([{ id: 'x', deleted: true, updatedAt: 11 }]));
  assert.strictEqual(m.txns[0].deleted, true);
});

test('병합은 순서와 무관하게 같은 결과', () => {
  const a = d([{ id: '1', v: 'a', updatedAt: 5 }, { id: '2', v: 'a', updatedAt: 9 }]);
  const b = d([{ id: '1', v: 'b', updatedAt: 7 }, { id: '3', v: 'b', updatedAt: 1 }]);
  const key = x => JSON.stringify(x.txns.slice().sort((p, q) => (p.id < q.id ? -1 : 1)));
  assert.strictEqual(key(merge(a, b)), key(merge(b, a)));
});

console.log('거래 정렬');

test('같은 날짜는 입력 순서대로, 최신순 보기에서는 나중 거래가 위', () => {
  const { sortTxns } = globalThis.StoreUtil;
  const all = [
    { id: 'a', date: '2024-01-02', amount: 100 },
    { id: 'b', date: '2024-01-01', amount: 50 },
    { id: 'c', date: '2024-01-02', amount: -30 },
    { id: 'd', date: '2024-01-02', amount: 7 },
  ];
  assert.deepStrictEqual(sortTxns(all, all).map(t => t.id), ['b', 'a', 'c', 'd']);
  assert.deepStrictEqual(sortTxns(all, all, true).map(t => t.id), ['d', 'c', 'a', 'b']);
  // 걸러낸 목록(월·검색)도 전체 기준 순서를 유지
  const part = [all[3], all[0]];
  assert.deepStrictEqual(sortTxns(part, all, true).map(t => t.id), ['d', 'a']);
  assert.strictEqual(all[0].id, 'a'); // 원본은 건드리지 않음
});

test('한 달 주기: 시작일 1이면 달력의 달', () => {
  const { periodOf, periodRange } = globalThis.StoreUtil;
  assert.strictEqual(periodOf('2026-12-21', 1), '2026-12');
  assert.deepStrictEqual(periodRange('2026-12', 1), ['2026-12-01', '2026-12-31']);
  assert.deepStrictEqual(periodRange('2028-02', 1), ['2028-02-01', '2028-02-29']);
  assert.strictEqual(periodOf('2026-12-21'), '2026-12'); // 시작일이 없어도
  assert.strictEqual(periodOf('2026-12-21', 99), periodOf('2026-12-21', 28)); // 28일까지만
});

test('한 달 주기: 월급일 25일 → 11/25~12/24가 12월', () => {
  const { periodOf, periodRange } = globalThis.StoreUtil;
  assert.strictEqual(periodOf('2026-11-24', 25), '2026-11');
  assert.strictEqual(periodOf('2026-11-25', 25), '2026-12');
  assert.strictEqual(periodOf('2026-12-24', 25), '2026-12');
  assert.strictEqual(periodOf('2026-12-25', 25), '2027-01'); // 해가 바뀜
  assert.deepStrictEqual(periodRange('2026-12', 25), ['2026-11-25', '2026-12-24']);
  assert.deepStrictEqual(periodRange('2027-01', 25), ['2026-12-25', '2027-01-24']);
});

test('한 달 주기: 시작일 10일 → 12/10~1/9가 12월', () => {
  const { periodOf, periodRange } = globalThis.StoreUtil;
  assert.strictEqual(periodOf('2026-12-09', 10), '2026-11');
  assert.strictEqual(periodOf('2026-12-10', 10), '2026-12');
  assert.strictEqual(periodOf('2027-01-09', 10), '2026-12');
  assert.deepStrictEqual(periodRange('2026-12', 10), ['2026-12-10', '2027-01-09']);
});

test('한 달 주기: 모든 날이 정확히 한 주기에 들어감', () => {
  const { periodOf, periodRange } = globalThis.StoreUtil;
  for (const sd of [1, 2, 10, 15, 16, 25, 28]) {
    for (let d = new Date(2026, 0, 1); d < new Date(2028, 2, 1); d.setDate(d.getDate() + 1)) {
      const ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      const [from, to] = periodRange(periodOf(ds, sd), sd);
      assert.ok(from <= ds && ds <= to, sd + ' ' + ds + ' ' + from + '~' + to);
    }
  }
});

console.log(`\n${pass}개 통과${process.exitCode ? ' · 실패 있음' : ''}`);
