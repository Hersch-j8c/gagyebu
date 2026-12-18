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
            let remoteData = null;
            if (remote) {
              try { remoteData = StoreUtil.normalize(JSON.parse(remote.text)); }
              catch (e) { throw new Error('드롭박스의 ledger.json을 읽을 수 없습니다'); }
            }
            const merged = remoteData ? StoreUtil.merge(Store.data, remoteData) : StoreUtil.normalize(Store.data);
            if (!remoteData || signature(merged) !== signature(remoteData)) {
              merged.meta.savedAt = Date.now();
              const res = await this.upload(FILE, JSON.stringify(merged), remote ? remote.rev : null);
              if (res.conflict) continue; // 다른 기기가 먼저 저장함 → 다시 받아서 병합
              this.cfg.rev = res.rev;
            } else this.cfg.rev = remote.rev;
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

    // 매월 한 번 /backup/ledger-YYYY-MM.json 백업본을 남긴다
    async monthlyBackup(data) {
      const ym = new Date().toISOString().slice(0, 7);
      if (this.cfg.lastBackup === ym) return;
      try {
        const res = await this.upload(`/backup/ledger-${ym}.json`, JSON.stringify(data), null, false);
        if (res.conflict || res.rev) { this.cfg.lastBackup = ym; this.persist(); }
      } catch (e) { /* 백업 실패는 동기화 실패로 보지 않음 */ }
    },
  };

  global.Sync = Sync;
})(window);
