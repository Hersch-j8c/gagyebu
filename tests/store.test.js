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

console.log(`\n${pass}개 통과${process.exitCode ? ' · 실패 있음' : ''}`);
