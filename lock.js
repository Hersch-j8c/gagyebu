/* 앱 잠금(화면 잠금): 이 기기에서만 쓰는 비밀번호.
 * - 비밀번호 원문은 저장하지 않고 PBKDF2-SHA256 해시만 localStorage에 둔다.
 * - 가계부 데이터(Store.data)와 드롭박스에는 아무것도 넣지 않으므로 기기마다 따로 켜고 끈다.
 * - 화면을 가리는 용도다. 저장된 데이터를 암호화하지는 않는다. */
(function (global) {
  'use strict';
  const LS = 'gagyebu.lock';
  const ITER = 150000;
  const MAX_FREE_TRIES = 5;      // 이 횟수까지는 바로 다시 시도
  const WAIT_MS = 30000;         // 그 뒤로는 틀릴 때마다 30초 대기
  const IDLE_CHOICES = [0, 1, 5, 15, 30]; // 분. 0 = 앱을 열 때만

  let storage = null;
  try { storage = global.localStorage || null; } catch (e) { storage = null; }
  const subtle = () => (global.crypto && global.crypto.subtle) || null;

  const b64 = buf => { let s = ''; new Uint8Array(buf).forEach(b => (s += String.fromCharCode(b))); return btoa(s); };
  const unb64 = str => Uint8Array.from(atob(str), c => c.charCodeAt(0));

  async function hash(password, saltB64, iter) {
    const key = await subtle().importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveBits']);
    const bits = await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations: iter }, key, 256);
    return b64(bits);
  }
  // 길이가 같으면 끝까지 비교(시간 차이로 새지 않게)
  function same(a, b) {
    if (a.length !== b.length) return false;
    let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
  }
  function read() {
    try { const c = JSON.parse((storage && storage.getItem(LS)) || 'null'); return c && c.hash && c.salt ? c : null; }
    catch (e) { return null; }
  }
  function write(c) { storage.setItem(LS, JSON.stringify(c)); }
  const cleanIdle = m => (IDLE_CHOICES.includes(+m) ? +m : 5);

  const Lock = {
    IDLE_CHOICES,
    MIN_LENGTH: 4,
    supported() { return !!(storage && subtle()); },
    enabled() { return !!read(); },
    idleMin() { const c = read(); return c ? cleanIdle(c.idleMin) : 0; },
    setIdleMin(m) { const c = read(); if (c) { c.idleMin = cleanIdle(m); write(c); } },

    async set(password, idleMin) {
      if (!this.supported()) throw new Error('이 브라우저에서는 앱 잠금을 쓸 수 없습니다.');
      if (String(password).length < this.MIN_LENGTH) throw new Error(`비밀번호는 ${this.MIN_LENGTH}자 이상이어야 합니다.`);
      const salt = b64(global.crypto.getRandomValues(new Uint8Array(16)));
      write({ v: 1, salt, iter: ITER, hash: await hash(password, salt, ITER), idleMin: cleanIdle(idleMin), fails: 0, until: 0 });
    },
    // 다시 시도할 수 있을 때까지 남은 시간(ms). 0이면 바로 가능
    waitMs(now = Date.now()) { const c = read(); return c ? Math.max(0, (c.until || 0) - now) : 0; },
    // 결과: { ok } 또는 { ok:false, waitMs, left } (left = 대기 없이 남은 시도 횟수)
    async verify(password, now = Date.now()) {
      const c = read();
      if (!c) return { ok: true };
      if ((c.until || 0) > now) return { ok: false, waitMs: c.until - now, left: 0 };
      if (same(await hash(password, c.salt, c.iter || ITER), c.hash)) {
        if (c.fails || c.until) { c.fails = 0; c.until = 0; write(c); }
        return { ok: true };
      }
      c.fails = (c.fails || 0) + 1;
      c.until = c.fails >= MAX_FREE_TRIES ? now + WAIT_MS : 0;
      write(c);
      return { ok: false, waitMs: Math.max(0, c.until - now), left: Math.max(0, MAX_FREE_TRIES - c.fails) };
    },
    clear() { storage && storage.removeItem(LS); },
  };

  global.Lock = Lock;
  global.LockUtil = { setStorage(s) { storage = s; }, LS, MAX_FREE_TRIES, WAIT_MS };
})(typeof window !== 'undefined' ? window : globalThis);
