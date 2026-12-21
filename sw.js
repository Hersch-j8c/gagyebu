/* 오프라인 실행용 서비스 워커: 앱 파일은 캐시, 드롭박스 통신은 항상 네트워크 */
const CACHE = 'gagyebu-v1.6.0';
// 글자 인식기(vendor/, 약 8MB)는 버전이 올라가도 다시 받지 않게 따로 보관한다. 인식기 파일을 바꾸면 이 이름의 숫자를 올린다
const VENDOR = 'gagyebu-vendor-1';
// 다른 앱에서 "공유"로 보낸 글·사진을 앱이 열릴 때까지 잠깐 넣어 두는 곳. 인터넷으로 보내지 않는다
const SHARE = 'gagyebu-share';
const FILES = ['./', 'index.html', 'styles.css', 'store.js', 'lock.js', 'qif.js', 'sms.js', 'voice.js', 'ocr.js', 'crypt.js', 'sync.js', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== VENDOR && k !== SHARE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
async function takeShare(req) {
  try {
    const fd = await req.formData();
    const c = await caches.open(SHARE);
    for (const k of await c.keys()) await c.delete(k);
    const str = k => { const v = fd.get(k); return typeof v === 'string' ? v.trim() : ''; };
    const text = str('text') || str('title') || str('url');
    if (text) await c.put('shared/text', new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
    let i = 0;
    for (const f of fd.getAll('image')) if (f && f.size) await c.put('shared/image-' + (i++), new Response(f, { headers: { 'Content-Type': f.type || 'image/png' } }));
  } catch (err) { /* 못 읽었으면 그냥 앱만 연다 */ }
  return Response.redirect(new URL('./#/share', self.registration.scope).href, 303);
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // 공유로 받기(안드로이드): 매니페스트의 share_target이 이 주소로 보낸다. 서버로 넘기지 않고 여기서 끝낸다
  if (e.request.method === 'POST' && /\/share$/.test(url.pathname)) { e.respondWith(takeShare(e.request)); return; }
  if (e.request.method !== 'GET') return;
  // 글자 인식기: 한 번 받은 것을 계속 쓴다(캐시 우선). 처음 쓸 때만 내려받는다
  if (url.pathname.includes('/vendor/')) {
    e.respondWith(caches.open(VENDOR).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }))));
    return;
  }
  // 네트워크 우선(새 버전 즉시 반영), 실패하면 캐시
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
