/* 드롭박스 동기화: OAuth(PKCE, 서버 불필요) + /ledger.json 파일을 레코드 단위로 병합 */
(function (global) {
  'use strict';
  const LS = 'gagyebu.dropbox';
  const FILE = '/ledger.json';

  function b64url(buf) {
    return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function randStr(n) {
    const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a.buffer);
  }
  async function sha256(s) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); }

  // 레코드 id:updatedAt 목록으로 사본의 "내용 지문"을 만든다
  function signature(d) {
    return StoreUtil.COLLECTIONS.map(c => (d[c] || []).map(r => r.id + ':' + (r.updatedAt || 0)).sort().join(',')).join('#');
  }

  const Sync = {
    cfg: {},
    state: 'off', // off | idle | syncing | error | offline
    message: '',
    lastSync: null,
    _listeners: [],
    _timer: null,
    _running: null,
    enc: null,       // 드롭박스 파일 암호화 키 {key, salt, iter}. 없으면 평문으로 올린다
    encIssue: null,  // 'need-pass' | 'wrong-pass' | 'remote-plain' | null
    _oldKey: null,   // 암호 문구를 바꾸거나 끌 때, 예전 파일을 여는 데만 잠깐 쓰는 키
    _keyStore: { get: () => StoreUtil.idbGet('encKey'), set: v => StoreUtil.idbSet('encKey', v) },

    init() {
      try { this.cfg = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { this.cfg = {}; }
      this.lastSync = this.cfg.lastSync || null;
      this.state = this.connected() ? 'idle' : 'off';
    },
    persist() { localStorage.setItem(LS, JSON.stringify(this.cfg)); },
    connected() { return !!(this.cfg.appKey && this.cfg.refreshToken); },
    onStatus(fn) { this._listeners.push(fn); },
    setState(s, msg) { this.state = s; this.message = msg || ''; this._listeners.forEach(fn => fn(s, msg)); },
    redirectUri() { return location.origin + location.pathname; },

    async connect(appKey) {
      appKey = (appKey || '').trim();
      if (!appKey) throw new Error('App key를 입력하세요');
      const verifier = randStr(48);
      const challenge = b64url(await sha256(verifier));
      sessionStorage.setItem('dbx.verifier', verifier);
      this.cfg.appKey = appKey; this.persist();
      const u = new URL('https://www.dropbox.com/oauth2/authorize');
      u.search = new URLSearchParams({ client_id: appKey, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', token_access_type: 'offline', redirect_uri: this.redirectUri() });
      location.href = u.toString();
    },

    // 드롭박스 로그인 후 돌아왔을 때 호출
    async handleRedirect() {
      const p = new URLSearchParams(location.search);
      const code = p.get('code');
      if (!code) return false;
      const verifier = sessionStorage.getItem('dbx.verifier');
      history.replaceState(null, '', this.redirectUri() + location.hash);
      if (!verifier || !this.cfg.appKey) return false;
      const r = await fetch('https://api.dropboxapi.com/oauth2/token', {
        method: 'POST',
        body: new URLSearchParams({ code, grant_type: 'authorization_code', code_verifier: verifier, client_id: this.cfg.appKey, redirect_uri: this.redirectUri() }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error('드롭박스 인증 실패: ' + (j.error_description || j.error || r.status));
      this.cfg.refreshToken = j.refresh_token;
      this.cfg.accessToken = j.access_token;
      this.cfg.expiresAt = Date.now() + (j.expires_in - 60) * 1000;
      this.cfg.rev = null;
      this.persist();
      sessionStorage.removeItem('dbx.verifier');
      this.setState('idle');
      return true;
    },

    disconnect() {
      const t = this.cfg.accessToken;
      if (t) fetch('https://api.dropboxapi.com/2/auth/token/revoke', { method: 'POST', headers: { Authorization: 'Bearer ' + t } }).catch(() => {});
      // 암호화 키도 지운다. 다시 연결하면 암호 문구를 새로 입력해야 한다
      this.enc = null; this.encIssue = null; Promise.resolve().then(() => this._keyStore.set(null)).catch(() => {});
      this.cfg = { appKey: this.cfg.appKey }; this.persist(); this.setState('off');
    },

    async token() {
      if (this.cfg.accessToken && Date.now() < (this.cfg.expiresAt || 0)) return this.cfg.accessToken;
      const r = await fetch('https://api.dropboxapi.com/oauth2/token', {
        method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: this.cfg.refreshToken, client_id: this.cfg.appKey }),
      });
      const j = await r.json();
      if (!r.ok) {
        if (j.error === 'invalid_grant') { this.cfg.refreshToken = null; this.persist(); this.setState('off', '드롭박스 연결이 만료되었습니다. 다시 연결하세요.'); }
        throw new Error('토큰 갱신 실패: ' + (j.error_description || j.error));
      }
      this.cfg.accessToken = j.access_token;
      this.cfg.expiresAt = Date.now() + (j.expires_in - 60) * 1000;
      this.persist();
      return j.access_token;
    },

    async download(path) {
      const r = await fetch('https://content.dropboxapi.com/2/files/download', {
        method: 'POST', headers: { Authorization: 'Bearer ' + (await this.token()), 'Dropbox-API-Arg': JSON.stringify({ path }) },
      });
      if (r.status === 409) return null; // 파일 없음
      if (!r.ok) throw new Error('다운로드 실패 (' + r.status + ')');
      const meta = JSON.parse(r.headers.get('Dropbox-API-Result') || '{}');
      return { text: await r.text(), rev: meta.rev };
    },

    async upload(path, text, rev, overwrite) {
      const mode = overwrite ? { '.tag': 'overwrite' } : rev ? { '.tag': 'update', update: rev } : { '.tag': 'add' };
      const r = await fetch('https://content.dropboxapi.com/2/files/upload', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + (await this.token()), 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify({ path, mode, autorename: false, mute: true }) },
        body: new Blob([text]),
      });
      if (r.status === 409) return { conflict: true };
      if (!r.ok) throw new Error('업로드 실패 (' + r.status + ')');
      return await r.json();
    },

    schedule(delay = 3000) {
      if (!this.connected()) return;
      clearTimeout(this._timer);
      this._timer = setTimeout(() => this.sync().catch(() => {}), delay);
    },

    async sync() {
      if (!this.connected()) return;
      if (this._running) return this._running;
      if (!navigator.onLine) { this.setState('offline', '오프라인 — 연결되면 동기화합니다'); return; }
      this._running = (async () => {
        this.setState('syncing', '동기화 중…');
        try {
          for (let attempt = 0; attempt < 3; attempt++) {
            const remote = await this.download(FILE);
            let remoteData = null, remoteForm = null; // remoteForm: 'plain' 또는 암호화 솔트
            if (remote) {
              const plain = await this.readRemote(remote.text);
              remoteForm = plain.form;
              try { remoteData = StoreUtil.normalize(JSON.parse(plain.text)); }
              catch (e) { throw new Error('드롭박스의 ledger.json을 읽을 수 없습니다'); }
            }
            const myForm = this.enc ? this.enc.salt : 'plain';
            const merged = remoteData ? StoreUtil.merge(Store.data, remoteData) : StoreUtil.normalize(Store.data);
            // 내용이 다르거나, 저장 형식(평문/암호화/암호 문구)이 내 설정과 다르면 다시 올린다
            if (!remoteData || signature(merged) !== signature(remoteData) || remoteForm !== myForm) {
              merged.meta.savedAt = Date.now();
              const res = await this.upload(FILE, await this.pack(merged), remote ? remote.rev : null);
              if (res.conflict) continue; // 다른 기기가 먼저 저장함 → 다시 받아서 병합
              this.cfg.rev = res.rev;
            } else this.cfg.rev = remote.rev;
            if (this.enc) this.cfg.encUploaded = true;
            this.encIssue = null;
            // 네트워크 작업 중에 생긴 로컬 변경까지 보존
            Store.data = StoreUtil.merge(Store.data, merged);
            Store.dirty = false;
            Store.save(false);
            await this.monthlyBackup(merged);
            this.lastSync = this.cfg.lastSync = Date.now(); this.persist();
            this.setState('idle', '');
            return true;
          }
          throw new Error('동시 저장 충돌이 반복됩니다. 잠시 후 다시 시도하세요.');
        } catch (e) {
          this.setState('error', e.message);
          throw e;
        } finally { this._running = null; }
      })();
      return this._running;
    },

    // ---------- 드롭박스 파일 암호화 ----------
    // this.enc = {key, salt, iter}: 켜져 있으면 올릴 때 암호화한다. 키는 이 기기에만 보관(_keyStore).
    // 암호 문구 자체는 어디에도 저장하지 않는다.
    async loadKey() {
      try { const k = await this._keyStore.get(); this.enc = k && k.key && k.salt ? k : null; }
      catch (e) { this.enc = null; }
    },
    encrypted() { return !!this.enc; },
    async pack(data) {
      const text = JSON.stringify(data);
      return this.enc ? Crypt.encrypt(text, this.enc) : text;
    },
    // 받은 파일을 평문으로 돌려준다. 못 열면 encIssue에 이유를 남기고 오류를 던진다(이때는 아무것도 올리지 않는다)
    async readRemote(text) {
      const fail = (code, msg) => { this.encIssue = code; return new Error(msg); };
      const h = Crypt.header(text);
      if (!h) {
        // 암호화해서 올린 적이 있는데 평문이 돌아왔다면 다른 기기에서 껐다는 뜻. 멋대로 다시 잠그거나 따라 끄지 않고 묻는다
        if (this.enc && this.cfg.encUploaded) throw fail('remote-plain', '드롭박스 파일의 암호화가 풀려 있습니다. 설정에서 확인하세요.');
        return { text, form: 'plain' };
      }
      const keys = [this.enc, this._oldKey].filter(Boolean);
      if (!keys.length) throw fail('need-pass', '드롭박스 파일이 암호화되어 있습니다. 설정에서 암호 문구를 입력하세요.');
      for (const k of keys) {
        try { return { text: await Crypt.decrypt(text, k), form: h.salt }; } catch (e) { /* 다음 키 */ }
      }
      throw fail('wrong-pass', '암호 문구가 바뀌었습니다. 설정에서 새 암호 문구를 입력하세요.');
    },
    async _idle() { if (this._running) await this._running.catch(() => {}); },
    async _syncNow() { if ((await this.sync()) !== true) throw new Error('드롭박스에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.'); },

    // 암호 문구 설정. 세 경우를 한 번에 처리한다.
    //  - 드롭박스 파일이 평문이거나 없음 → 새로 암호화해서 올림(켜기)
    //  - 다른 기기가 이미 암호화함 → 같은 암호 문구인지 확인하고 이 기기에 키 저장(참여)
    //  - 이 기기의 키로 열리는 파일 → 새 암호 문구로 다시 암호화(변경)
    async setPassphrase(pass) {
      if (!Crypt.supported()) throw new Error('이 브라우저에서는 암호화를 쓸 수 없습니다.');
      if (String(pass).length < Crypt.MIN_LENGTH) throw new Error(`암호 문구는 ${Crypt.MIN_LENGTH}자 이상이어야 합니다.`);
      await this._idle();
      const remote = await this.download(FILE);
      const h = remote && Crypt.header(remote.text);
      const old = this.enc;
      let mineOpens = false;
      if (h && old) { try { await Crypt.decrypt(remote.text, old); mineOpens = true; } catch (e) {} }
      if (h && !mineOpens) {
        const k = await Crypt.deriveKey(pass, h.salt, h.iter);
        try { await Crypt.decrypt(remote.text, k); } catch (e) { throw new Error('암호 문구가 맞지 않습니다.'); }
        this.enc = k; this.cfg.encUploaded = true; this.persist();
        await this._keyStore.set(k);
        this.encIssue = null;
        await this.sync().catch(() => {});
        return 'joined';
      }
      const k = await Crypt.deriveKey(pass, Crypt.newSalt());
      const prev = { encUploaded: this.cfg.encUploaded, lastBackup: this.cfg.lastBackup };
      this._oldKey = old; this.enc = k;
      this.cfg.encUploaded = false; this.cfg.lastBackup = null; // 이번 달 백업도 암호화본으로 바꿔 올림
      try { await this._syncNow(); await this._keyStore.set(k); this.persist(); }
      catch (e) { this.enc = old; Object.assign(this.cfg, prev); throw e; }
      finally { this._oldKey = null; }
      return old ? 'changed' : 'enabled';
    },
    // 암호화 끄기: 드롭박스 파일을 평문으로 되돌린 뒤 이 기기의 키를 지운다
    async disableEncryption() {
      await this._idle();
      const old = this.enc; if (!old) return;
      this._oldKey = old; this.enc = null;
      try { await this._syncNow(); await this._keyStore.set(null); this.cfg.encUploaded = false; this.persist(); }
      catch (e) { this.enc = old; throw e; }
      finally { this._oldKey = null; }
    },
    // "암호화가 풀려 있습니다" 상태에서: 이 기기의 키로 다시 암호화해 올린다
    async reEncrypt() { this.cfg.encUploaded = false; await this._syncNow(); this.persist(); },

    // 매월 한 번 /backup/ledger-YYYY-MM.json 백업본을 남긴다 (암호화가 켜져 있으면 암호화해서)
    async monthlyBackup(data) {
      const ym = new Date().toISOString().slice(0, 7);
      if (this.cfg.lastBackup === ym) return;
      try {
        const res = await this.upload(`/backup/ledger-${ym}.json`, await this.pack(data), null, !!this.enc);
        if (res.conflict || res.rev) { this.cfg.lastBackup = ym; this.persist(); }
      } catch (e) { /* 백업 실패는 동기화 실패로 보지 않음 */ }
    },
  };

  global.Sync = Sync;
})(typeof window !== 'undefined' ? window : globalThis);
