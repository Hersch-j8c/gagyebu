/* 드롭박스 파일 암호화: 암호 문구 → PBKDF2-SHA256 → AES-256-GCM
 *
 * 암호화한 파일 형식(텍스트 3줄):
 *   GAGYEBU-ENC-1
 *   {"kdf":"PBKDF2-SHA256","iter":310000,"salt":"<base64>","iv":"<base64>"}
 *   <base64 암호문>
 *
 * 첫 줄 때문에 JSON으로 읽히지 않는다. 그래서 암호화를 모르는 예전 버전은
 * "ledger.json을 읽을 수 없습니다" 오류로 멈추고, 평문으로 덮어쓰지 않는다. */
(function (global) {
  'use strict';
  const MAGIC = 'GAGYEBU-ENC-1';
  const ITER = 310000;
  const subtle = () => (global.crypto && global.crypto.subtle) || null;

  // 큰 데이터도 다룰 수 있게 나눠서 변환
  function b64(buf) {
    const a = new Uint8Array(buf); let s = '';
    for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(str) {
    const s = atob(str), a = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  }

  const Crypt = {
    MAGIC, ITER,
    MIN_LENGTH: 8,
    supported() { return !!subtle(); },
    newSalt() { return b64(global.crypto.getRandomValues(new Uint8Array(16))); },

    // 암호화된 파일이면 머리말({iter, salt, iv})을, 아니면 null을 돌려준다
    header(text) {
      if (typeof text !== 'string' || !text.startsWith(MAGIC + '\n')) return null;
      try {
        const h = JSON.parse(text.split('\n')[1]);
        return h && h.salt && h.iv && h.iter ? h : null;
      } catch (e) { return null; }
    },

    // 암호 문구에서 키를 만든다. 결과 {key, salt, iter}를 그대로 encrypt/decrypt에 넘긴다
    async deriveKey(passphrase, salt, iter = ITER) {
      const base = await subtle().importKey('raw', new TextEncoder().encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
      const key = await subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      return { key, salt, iter };
    },

    async encrypt(text, k) {
      const iv = global.crypto.getRandomValues(new Uint8Array(12));
      const head = JSON.stringify({ kdf: 'PBKDF2-SHA256', iter: k.iter, salt: k.salt, iv: b64(iv) });
      // 머리말도 함께 인증해서 바꿔치기를 막는다
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(head) }, k.key, new TextEncoder().encode(text));
      return MAGIC + '\n' + head + '\n' + b64(ct);
    },

    // 키가 맞지 않거나 파일이 손상·변조됐으면 오류를 던진다
    async decrypt(text, k) {
      const lines = String(text).split('\n');
      const h = this.header(text);
      if (!h || lines.length < 3) throw new Error('암호화된 파일이 아닙니다');
      const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(h.iv), additionalData: new TextEncoder().encode(lines[1]) }, k.key, unb64(lines[2].trim()));
      return new TextDecoder().decode(pt);
    },
  };

  global.Crypt = Crypt;
})(typeof window !== 'undefined' ? window : globalThis);
