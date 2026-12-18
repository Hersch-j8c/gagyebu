/*
 * 드롭박스 파일 암호화 테스트: node tests/crypt.test.js
 * 실제 드롭박스 대신 메모리 안의 가짜 드롭박스를 쓴다. 기기 두 대(PC·폰)를 번갈아 흉내 낸다.
 */
'use strict';
const assert = require('assert');

// 브라우저 전역 흉내
const ls = new Map();
globalThis.localStorage = { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

require('../store.js');
require('../crypt.js');
require('../sync.js');
const { Store, StoreUtil, Crypt, Sync } = globalThis;
Store.save = function () {}; // 저장(IndexedDB)은 테스트 대상이 아님

// ----- 가짜 드롭박스 -----
let files, revNo;
Sync.download = async path => (files.has(path) ? { text: files.get(path).text, rev: files.get(path).rev } : null);
Sync.upload = async (path, text, rev, overwrite) => {
  const cur = files.get(path);
  if (!overwrite && (cur ? cur.rev !== rev : !!rev)) return { conflict: true };
  const f = { text, rev: 'r' + (++revNo) }; files.set(path, f); return { rev: f.rev };
};
const FILE = '/ledger.json';
const remoteText = () => files.get(FILE).text;

// ----- 기기 전환 -----
function newDevice(txns) {
  let key = null;
  return { data: Object.assign(StoreUtil.emptyData(), { txns }), cfg: { appKey: 'k', refreshToken: 't' }, enc: null, encIssue: null,
    keyStore: { get: async () => key, set: async v => { key = v; } }, stored: () => key };
}
async function on(dev, fn) {
  Store.data = dev.data; Sync.cfg = dev.cfg; Sync.enc = dev.enc; Sync.encIssue = dev.encIssue; Sync._keyStore = dev.keyStore; Sync._running = null;
  try { return await fn(); }
  finally { dev.data = Store.data; dev.cfg = Sync.cfg; dev.enc = Sync.enc; dev.encIssue = Sync.encIssue; }
}
const ids = dev => dev.data.txns.map(t => t.id).sort();
const tx = id => ({ id, date: '2024-01-01', amount: 1, payee: '비밀거래처-' + id, updatedAt: 1 });

let pass = 0;
async function test(name, fn) {
  files = new Map(); revNo = 0;
  try { await fn(); pass++; console.log('  ✓', name); }
  catch (e) { console.error('  ✗', name, '\n   ', e.stack || e.message); process.exitCode = 1; }
}

(async () => {
  console.log('암호화 기본');

  await test('암호화했다가 풀면 원문 그대로 (한글·큰 데이터)', async () => {
    const k = await Crypt.deriveKey('올바른 암호 문구', Crypt.newSalt(), 1000);
    const text = JSON.stringify({ memo: '교통_자동차 ₩', big: 'x'.repeat(300000) });
    const enc = await Crypt.encrypt(text, k);
    assert.ok(!enc.includes('교통_자동차'));
    assert.strictEqual(await Crypt.decrypt(enc, k), text);
  });

  await test('다른 암호 문구로는 열리지 않음', async () => {
    const salt = Crypt.newSalt();
    const enc = await Crypt.encrypt('{"a":1}', await Crypt.deriveKey('맞는 문구입니다', salt, 1000));
    await assert.rejects(() => Crypt.decrypt(enc, { key: null }));
    const wrong = await Crypt.deriveKey('틀린 문구입니다', salt, 1000);
    await assert.rejects(() => Crypt.decrypt(enc, wrong));
  });

  await test('암호문이나 머리말을 고치면 열리지 않음', async () => {
    const k = await Crypt.deriveKey('맞는 문구입니다', Crypt.newSalt(), 1000);
    const [m, h, c] = (await Crypt.encrypt('{"a":1}', k)).split('\n');
    const flipped = c.slice(0, 5) + (c[5] === 'A' ? 'B' : 'A') + c.slice(6);
    await assert.rejects(() => Crypt.decrypt([m, h, flipped].join('\n'), k));
    await assert.rejects(() => Crypt.decrypt([m, h.replace('"iter":1000', '"iter":1001'), c].join('\n'), k));
  });

  await test('같은 내용도 매번 다른 암호문', async () => {
    const k = await Crypt.deriveKey('맞는 문구입니다', Crypt.newSalt(), 1000);
    assert.notStrictEqual(await Crypt.encrypt('같은 내용', k), await Crypt.encrypt('같은 내용', k));
  });

  await test('예전 버전은 암호화 파일을 JSON으로 읽지 못함(평문으로 덮어쓰지 않고 멈춤)', async () => {
    const k = await Crypt.deriveKey('맞는 문구입니다', Crypt.newSalt(), 1000);
    const enc = await Crypt.encrypt('{"txns":[]}', k);
    assert.throws(() => JSON.parse(enc));
    assert.strictEqual(Crypt.header('{"schema":1}'), null);
  });

  console.log('동기화와 암호화');

  await test('암호화를 켜면 드롭박스 파일과 백업에 평문이 남지 않음', async () => {
    const pc = newDevice([tx('a')]);
    await on(pc, () => Sync.sync());
    assert.ok(remoteText().includes('비밀거래처-a')); // 켜기 전에는 평문
    assert.strictEqual(await on(pc, () => Sync.setPassphrase('우리집 암호 문구')), 'enabled');
    assert.ok(Crypt.header(remoteText()));
    assert.ok(!remoteText().includes('비밀거래처'));
    assert.ok(pc.stored(), '키를 이 기기에 저장');
    for (const [path, f] of files) assert.ok(!f.text.includes('비밀거래처'), path + '에 평문이 남음');
    assert.ok([...files.keys()].some(p => p.startsWith('/backup/')));
  });

  await test('두 번째 기기: 암호 문구를 넣기 전에는 멈추고 아무것도 올리지 않음', async () => {
    const pc = newDevice([tx('a')]), phone = newDevice([tx('b')]);
    await on(pc, () => Sync.setPassphrase('우리집 암호 문구'));
    const before = remoteText();
    await assert.rejects(() => on(phone, () => Sync.sync()), /암호 문구를 입력/);
    assert.strictEqual(phone.encIssue, 'need-pass');
    assert.strictEqual(remoteText(), before);
    assert.deepStrictEqual(ids(phone), ['b']);
  });

  await test('두 번째 기기: 틀린 암호 문구는 거절, 맞으면 양쪽 거래가 합쳐짐', async () => {
    const pc = newDevice([tx('a')]), phone = newDevice([tx('b')]);
    await on(pc, () => Sync.setPassphrase('우리집 암호 문구'));
    await assert.rejects(() => on(phone, () => Sync.setPassphrase('엉뚱한 암호 문구')), /맞지 않습니다/);
    assert.strictEqual(phone.stored(), null);
    assert.strictEqual(await on(phone, () => Sync.setPassphrase('우리집 암호 문구')), 'joined');
    assert.deepStrictEqual(ids(phone), ['a', 'b']);
    await on(pc, () => Sync.sync());
    assert.deepStrictEqual(ids(pc), ['a', 'b']);
    assert.ok(!remoteText().includes('비밀거래처'));
  });

  await test('암호 문구 변경: 바꾼 기기는 계속 되고, 다른 기기는 새 문구를 넣을 때까지 멈춤', async () => {
    const pc = newDevice([tx('a')]), phone = newDevice([]);
    await on(pc, () => Sync.setPassphrase('처음 암호 문구'));
    await on(phone, () => Sync.setPassphrase('처음 암호 문구'));
    assert.strictEqual(await on(pc, () => Sync.setPassphrase('바꾼 암호 문구')), 'changed');
    phone.data.txns.push(tx('c'));
    await assert.rejects(() => on(phone, () => Sync.sync()), /바뀌었습니다/);
    assert.strictEqual(phone.encIssue, 'wrong-pass');
    await assert.rejects(() => on(phone, () => Sync.setPassphrase('처음 암호 문구')), /맞지 않습니다/);
    assert.strictEqual(await on(phone, () => Sync.setPassphrase('바꾼 암호 문구')), 'joined');
    await on(pc, () => Sync.sync());
    assert.deepStrictEqual(ids(pc), ['a', 'c']);
  });

  await test('암호화 끄기: 평문으로 되돌리고, 다른 기기는 멋대로 다시 잠그지 않고 묻는다', async () => {
    const pc = newDevice([tx('a')]), phone = newDevice([]);
    await on(pc, () => Sync.setPassphrase('우리집 암호 문구'));
    await on(phone, () => Sync.setPassphrase('우리집 암호 문구'));
    await on(pc, () => Sync.disableEncryption());
    assert.strictEqual(Crypt.header(remoteText()), null);
    assert.strictEqual(pc.stored(), null);
    const before = remoteText();
    await assert.rejects(() => on(phone, () => Sync.sync()), /풀려 있습니다/);
    assert.strictEqual(phone.encIssue, 'remote-plain');
    assert.strictEqual(remoteText(), before);
    // 폰에서도 끄면 정상 동기화
    await on(phone, () => Sync.disableEncryption());
    assert.strictEqual(await on(phone, () => Sync.sync()), true);
    assert.strictEqual(Crypt.header(remoteText()), null);
  });

  await test('풀린 파일을 다시 암호화할 수 있음', async () => {
    const pc = newDevice([tx('a')]), phone = newDevice([]);
    await on(pc, () => Sync.setPassphrase('우리집 암호 문구'));
    await on(phone, () => Sync.setPassphrase('우리집 암호 문구'));
    await on(pc, () => Sync.disableEncryption());
    await assert.rejects(() => on(phone, () => Sync.sync()));
    await on(phone, () => Sync.reEncrypt());
    assert.ok(Crypt.header(remoteText()));
    assert.ok(!remoteText().includes('비밀거래처'));
  });

  await test('오프라인이면 켜지지 않고 원래 상태 유지', async () => {
    const pc = newDevice([tx('a')]);
    await on(pc, () => Sync.sync());
    const before = remoteText();
    navigator.onLine = false;
    try { await assert.rejects(() => on(pc, () => Sync.setPassphrase('우리집 암호 문구'))); }
    finally { navigator.onLine = true; }
    assert.strictEqual(pc.enc, null); assert.strictEqual(pc.stored(), null);
    assert.strictEqual(remoteText(), before);
  });

  await test('너무 짧은 암호 문구는 거절', async () => {
    const pc = newDevice([tx('a')]);
    await assert.rejects(() => on(pc, () => Sync.setPassphrase('1234567')), /8자 이상/);
    assert.strictEqual(files.size, 0);
  });

  await test('연결을 해제하면 이 기기의 키도 지워짐', async () => {
    const pc = newDevice([tx('a')]);
    await on(pc, () => Sync.setPassphrase('우리집 암호 문구'));
    globalThis.fetch = async () => ({});
    await on(pc, async () => { Sync.disconnect(); await new Promise(r => setTimeout(r, 10)); });
    assert.strictEqual(pc.enc, null); assert.strictEqual(pc.stored(), null);
  });

  await test('암호화를 켜지 않으면 예전과 똑같이 평문 JSON', async () => {
    const pc = newDevice([tx('a')]), phone = newDevice([tx('b')]);
    await on(pc, () => Sync.sync()); await on(phone, () => Sync.sync());
    assert.deepStrictEqual(JSON.parse(remoteText()).txns.map(t => t.id).sort(), ['a', 'b']);
  });

  console.log(`\n${pass}개 통과${process.exitCode ? ' · 실패 있음' : ''}`);
})();
