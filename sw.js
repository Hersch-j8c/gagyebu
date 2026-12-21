/* 오프라인 실행용 서비스 워커: 앱 파일은 캐시, 드롭박스 통신은 항상 네트워크 */
const CACHE = 'gagyebu-v1.5.0';
// 글자 인식기(vendor/, 약 8MB)는 버전이 올라가도 다시 받지 않게 따로 보관한다. 인식기 파일을 바꾸면 이 이름의 숫자를 올린다
const VENDOR = 'gagyebu-vendor-1';
const FILES = ['./', 'index.html', 'styles.css', 'store.js', 'lock.js', 'qif.js', 'sms.js', 'voice.js', 'ocr.js', 'crypt.js', 'sync.js', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== VENDOR).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== 'GET') return;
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
