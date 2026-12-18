/*
 * 앱 잠금 테스트: node tests/lock.test.js
 */
'use strict';
const assert = require('assert');
require('../lock.js');
const { Lock, LockUtil } = globalThis;

// 가짜 localStorage
const mem = new Map();
LockUtil.setStorage({ getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) });

let pass = 0;
async function test(name, fn) {
  mem.clear();
  try { await fn(); pass++; console.log('  ✓', name); }
  catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; }
}

(async () => {
  console.log('앱 잠금');

  await test('처음에는 꺼져 있고, 꺼져 있으면 아무 비밀번호나 통과', async () => {
    assert.strictEqual(Lock.enabled(), false);
    assert.strictEqual((await Lock.verify('아무거나')).ok, true);
  });

  await test('설정하면 맞는 비밀번호만 통과', async () => {
    await Lock.set('가계부1234', 5);
    assert.strictEqual(Lock.enabled(), true);
    assert.strictEqual((await Lock.verify('가계부1234')).ok, true);
    assert.strictEqual((await Lock.verify('가계부1235')).ok, false);
    assert.strictEqual((await Lock.verify('')).ok, false);
  });

  await test('비밀번호 원문은 저장하지 않음', async () => {
    await Lock.set('secret-pw', 5);
    assert.ok(!mem.get(LockUtil.LS).includes('secret-pw'));
  });

  await test('같은 비밀번호라도 저장값(솔트)은 매번 다름', async () => {
    await Lock.set('same-pw', 5); const a = JSON.parse(mem.get(LockUtil.LS)).hash;
    await Lock.set('same-pw', 5); const b = JSON.parse(mem.get(LockUtil.LS)).hash;
    assert.notStrictEqual(a, b);
  });

  await test('너무 짧은 비밀번호는 거절', async () => {
    await assert.rejects(() => Lock.set('123', 5));
    assert.strictEqual(Lock.enabled(), false);
  });

  await test('5번 틀리면 30초 대기, 대기 중에는 맞는 비밀번호도 거절', async () => {
    await Lock.set('right-pw', 5);
    const t0 = 1000000;
    for (let i = 1; i < LockUtil.MAX_FREE_TRIES; i++) {
      const r = await Lock.verify('wrong', t0);
      assert.strictEqual(r.waitMs, 0); assert.strictEqual(r.left, LockUtil.MAX_FREE_TRIES - i);
    }
    const r = await Lock.verify('wrong', t0);
    assert.strictEqual(r.waitMs, LockUtil.WAIT_MS);
    assert.strictEqual((await Lock.verify('right-pw', t0 + 1000)).ok, false);
    assert.strictEqual(Lock.waitMs(t0 + 1000), LockUtil.WAIT_MS - 1000);
    // 대기가 끝나면 통과하고 실패 횟수도 초기화
    assert.strictEqual((await Lock.verify('right-pw', t0 + LockUtil.WAIT_MS)).ok, true);
    assert.strictEqual((await Lock.verify('wrong', t0 + LockUtil.WAIT_MS)).left, LockUtil.MAX_FREE_TRIES - 1);
  });

  await test('자동 잠금 시간: 허용된 값만 저장', async () => {
    await Lock.set('right-pw', 15);
    assert.strictEqual(Lock.idleMin(), 15);
    Lock.setIdleMin(0); assert.strictEqual(Lock.idleMin(), 0);
    Lock.setIdleMin(999); assert.strictEqual(Lock.idleMin(), 5);
  });

  await test('끄면 다시 잠기지 않음', async () => {
    await Lock.set('right-pw', 5); Lock.clear();
    assert.strictEqual(Lock.enabled(), false);
  });

  await test('저장값이 깨져 있으면 꺼진 것으로 취급', async () => {
    mem.set(LockUtil.LS, '{깨짐');
    assert.strictEqual(Lock.enabled(), false);
  });

  console.log(`\n${pass}개 통과${process.exitCode ? ' · 실패 있음' : ''}`);
})();
