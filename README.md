# 우리집 가계부 — 설치 안내

PC와 휴대폰에서 같은 가계부를 쓰는 웹앱(PWA)입니다. 데이터는 **각 기기의 브라우저**와 **본인 드롭박스**에만 저장되고, 앱을 올리는 호스팅 서버에는 저장되지 않습니다.

## 1단계. 앱을 인터넷 주소에 올리기 (처음 한 번)

PWA는 `https://` 주소가 있어야 설치하고 동기화할 수 있습니다. 둘 중 하나를 고르세요.

**A. Netlify (가장 쉬움)**
1. https://app.netlify.com 에 무료 가입
2. **Add new site → Deploy manually**
3. `gagyebu` 폴더 안의 파일을 모두 끌어다 놓기
4. 생긴 주소(예: `https://abc-123.netlify.app`)를 기록. Site settings에서 이름을 바꿀 수 있음

**B. GitHub Pages**
1. GitHub에 새 저장소를 만들고 폴더 안의 파일을 모두 업로드
2. Settings → Pages → Branch: `main` / root → Save
3. 주소: `https://<아이디>.github.io/<저장소이름>/`

> 앱을 새 버전으로 바꿀 때는 같은 곳에 파일만 다시 올리면 됩니다. 데이터는 그대로 남습니다.

## 2단계. 드롭박스 앱 만들기 (처음 한 번)

1. https://www.dropbox.com/developers/apps/create
2. **Scoped access** → **App folder** → 이름 입력 (예: `woorijip-gagyebu`)
3. **Permissions** 탭: `files.content.write`, `files.content.read` 체크 → **Submit**
4. **Settings** 탭 → **OAuth 2 / Redirect URIs**에 1단계 주소를 그대로 추가 (끝의 `/`까지 정확히)
5. 같은 화면의 **App key** 복사

## 3단계. PC에서 시작

1. 크롬 또는 엣지로 1단계 주소 열기 → 주소창 오른쪽 **앱 설치** 아이콘 클릭
2. **설정 → 드롭박스 동기화**에 App key 붙여넣기 → **드롭박스 연결**
3. **설정 → SplashMoney 가져오기**에서 QIF 파일을 **모두 한 번에** 선택 → 미리보기 확인 → **가져오기**
4. **계좌**에서 각 계좌의 ✎ → **현재 잔액으로 맞추기**에 SplashMoney에 보이는 잔액 입력
   (QIF에는 계좌의 시작 잔액이 들어 있지 않기 때문)

## 4단계. 휴대폰에서 시작

- **안드로이드**: 크롬으로 주소 열기 → 메뉴(⋮) → **앱 설치** 또는 **홈 화면에 추가**
- **아이폰**: 사파리로 주소 열기 → 공유 버튼 → **홈 화면에 추가**
- 설치한 앱에서 **설정 → 드롭박스 연결** (같은 App key) → PC 데이터가 자동으로 내려옵니다

## 동기화 방식

- 드롭박스의 `앱/<앱이름>/ledger.json` 한 파일을 함께 씁니다.
- 입력 후 약 3초 뒤, 그리고 앱을 열거나 다시 볼 때마다 자동으로 동기화합니다.
- 거래 단위로 합치므로 PC와 휴대폰에서 각각 입력해도 둘 다 남습니다. 같은 거래를 양쪽에서 고치면 나중에 고친 쪽이 남습니다.
- 인터넷이 없어도 입력할 수 있고, 연결되면 올라갑니다.
- 매월 1회 `backup/ledger-YYYY-MM.json` 백업본이 자동으로 남습니다.

## SplashMoney에서 가져올 때 참고

- SplashMoney QIF는 이체를 거래처 "Transfer"로만 기록하고 상대 계좌를 적지 않습니다. 앱이 **같은 날짜, 반대 금액**의 Transfer 거래를 자동으로 짝지어 상대 계좌를 복원합니다.
- 짝을 못 찾은 이체는 "⇄ (상대 미상)"으로 표시되고, 수입·지출 통계에서는 빠집니다. 거래를 눌러 **받는 계좌**를 지정하면 정식 이체가 됩니다.
- 나중에 다른 계좌의 QIF를 추가로 가져와도 됩니다. 이미 있는 거래는 건너뛰고, 남아 있던 "상대 미상" 이체와도 자동으로 짝을 맞춥니다.

## 개발과 버전 관리

- 소스: `C:\Users\mdhuh\Desktop\Playground\gagyebu` (git, `main` 브랜치 → GitHub Pages 자동 배포)
- 개발 규칙과 구조: `CLAUDE.md`, 변경 이력: `CHANGELOG.md`
- 테스트: `npm test` · 버전 올리기: `node scripts/bump-version.js 1.1.0`

## 파일 구성

| 파일 | 역할 |
|---|---|
| `index.html`, `styles.css` | 화면 |
| `app.js` | 홈·계좌·거래·통계·예산·정기거래·설정 |
| `store.js` | 기기 저장(IndexedDB), 거래 단위 병합 |
| `sync.js` | 드롭박스 연결(OAuth PKCE)과 동기화 |
| `qif.js` | QIF 가져오기, 이체 짝맞춤 |
| `sw.js`, `manifest.webmanifest`, `icons/` | 설치형 앱(PWA), 오프라인 실행 |
