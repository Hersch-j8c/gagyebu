# 우리집 가계부 (gagyebu) — Claude Code 작업 안내

SplashMoney 4.0을 대체하려고 만든 개인 가계부 웹앱(PWA)이다. PC와 휴대폰에서 같은 데이터를 쓰고, 드롭박스로 동기화한다.

- 배포 주소: https://hersch-j8c.github.io/gagyebu/ (GitHub Pages, `main` 브랜치 루트)
- 저장소: https://github.com/hersch-j8c/gagyebu (**공개 저장소**)

## 사용자에 대해

- 개발자가 아니다. 설명은 **한국어**로, 초보자도 따라 할 수 있게 단계별로 한다. 명령어는 복사해서 붙여넣을 수 있게 쓴다.
- 실용적이고 구조화된 설명을 좋아한다.
- 앱의 화면 문구도 모두 한국어로 쓴다.

## 절대 규칙

1. **실제 가계부 데이터를 커밋하지 않는다.** 저장소가 공개라서 올라가면 누구나 볼 수 있다.
   - 금지 대상: QIF, SplashMoney 원본(`.smy`, `.lst`), 앱에서 내보낸 백업 JSON·CSV, `ledger.json`
   - `.gitignore`가 막고 있지만, `git add` 전에 `git status`로 한 번 더 확인한다.
   - 실제 SplashMoney 파일 위치: `C:\Users\mdhuh\Documents\SplashData\SplashMoney` (QIF는 그 안의 `export\`)
   - 테스트는 `tests/`의 **가짜 데이터**로만 한다. 실제 파일로 확인할 일이 생기면 로컬에서만 읽고, 결과 숫자 요약만 보고한다.
2. **빌드 도구를 쓰지 않는다.** 순수 HTML·CSS·JS 파일을 그대로 Pages에 올리는 구조다. npm 패키지, 번들러, 외부 CDN을 넣지 않는다. 오프라인에서 동작해야 하기 때문이다.
   - 예외(사용자가 승인함, 2026-12-21): 사진 글자 인식용 Tesseract.js를 `vendor/tesseract/`에 **파일째로** 넣었다. npm 의존성이나 CDN이 아니라 저장소에 든 파일을 그대로 쓴다. 다른 외부 라이브러리를 더 넣으려면 먼저 사용자에게 묻는다.
3. **예전 버전과 데이터가 섞여도 깨지지 않게 한다.** PC와 휴대폰이 잠시 서로 다른 버전을 쓸 수 있다.
   - 레코드에 필드를 **추가**하는 것은 괜찮다. 병합할 때 `Object.assign`으로 모르는 필드도 보존된다.
   - 필드의 의미를 바꾸거나 이름을 바꾸지 않는다.
   - 새 컬렉션(`COLLECTIONS`)을 추가하면 예전 버전이 병합하면서 그 컬렉션을 버린다. 꼭 필요하면 **주 버전**을 올리고, 사용자에게 모든 기기를 업데이트하라고 안내한다.

## 파일 구조

| 파일 | 역할 |
|---|---|
| `index.html` | 껍데기. 스크립트 순서: `store.js` → `lock.js` → `qif.js` → `sms.js` → `voice.js` → `ocr.js` → `crypt.js` → `sync.js` → `app.js` |
| `app.js` | 화면 전체. 해시 라우터(`#/home`, `#/accounts`, `#/register/<계좌id>`, `#/reports`, `#/budget`, `#/schedules`, `#/settings`), `data-action` 클릭 위임, 모달 |
| `store.js` | IndexedDB 저장, `upsert`/`remove`(삭제 표시), `merge`(레코드 단위 병합) |
| `sync.js` | 드롭박스 OAuth(PKCE, 서버 없음), `/ledger.json` 다운로드 → 병합 → 업로드(`rev` 충돌 시 재시도), 월별 `/backup/` |
| `lock.js` | 앱 잠금(화면 잠금). 비밀번호 해시(PBKDF2)를 `localStorage`의 `gagyebu.lock`에만 저장한다. 기기별 설정이라 `Store.data`와 드롭박스에는 넣지 않는다. 데이터 암호화는 아니다 |
| `crypt.js` | 드롭박스 파일 암호화(선택 기능). 암호 문구 → PBKDF2 → AES-256-GCM. 암호화 파일은 첫 줄이 `GAGYEBU-ENC-1`이라 JSON으로 읽히지 않는다. 그래서 암호화를 모르는 예전 버전은 오류로 멈추고 평문으로 덮어쓰지 않는다. **이 형식을 JSON으로 바꾸지 않는다.** 키는 기기의 IndexedDB(`encKey`)에만 둔다 |
| `qif.js` | QIF 파싱, 가져오기 계획(`buildImport`), 이체 짝맞춤 |
| `sms.js` | 카드·은행 결제 문자 인식(`Sms.parse`)과 계좌 고르기(`Sms.matchAccount`). 회사별 틀을 외우지 않고 금액·날짜·가맹점 등을 각각 찾아낸다. 새 문자 형식이 안 읽히면 `tests/sms.test.js`에 **지어낸** 비슷한 문자를 추가하고 고친다(실제 문자를 그대로 넣지 않는다) |
| `voice.js` | 말로 입력한 문장 해석(`Voice.parse`): 한글 숫자 금액, 날짜 낱말, 계좌·거래처 이름 찾기. `Voice.parseQuery`는 질문("지난달 외식 얼마 썼지")에서 기간과 찾을 말을 뽑는다(답은 app.js의 `answerQuery`). `Voice.parseMany`는 한 줄의 여러 건을 금액마다 끊고 수량·할인·나눠 내기·외화 환산을 계산한다(홈의 빠른 입력, app.js의 `quickCard`·`afterRender.home`). 음성 → 글자는 브라우저의 `SpeechRecognition`(app.js의 `attachMic`)이 하고, 없으면 키보드 받아쓰기를 쓴다 |
| `ocr.js` | 사진에서 글자 읽기(`Ocr.read`). `vendor/tesseract/`의 인식기를 처음 쓸 때만 불러온다. 사진을 흑백으로 바꾸고 어두운 화면은 뒤집은 뒤 인식한다. 읽은 글자는 `Sms.cleanOcr`로 다듬어 `Sms.parse`에 넘긴다 |
| `vendor/tesseract/` | Tesseract.js 7.0.0(npm 공식 배포 파일 그대로, Apache-2.0)와 한글·영문 인식 자료(`lang/`, `4.0.0_best_int`). **고치지 않는다.** 파일을 바꾸면 `sw.js`의 `VENDOR` 캐시 이름 숫자를 올린다 |
| `styles.css` | 760px 이하는 모바일 레이아웃(하단 탭, 아래에서 올라오는 모달). 화면 설정은 `<html>`의 `data-theme`(light·dark, 없으면 기기 설정), `data-accent`, `data-font`로 바꾼다. 값은 `localStorage`의 `gagyebu.look`(기기별)이고 `index.html` 머리의 짧은 스크립트가 첫 그림 전에 적용한다. 글씨 크기는 `body`의 `zoom: var(--z)`로 키우므로, `vh`를 쓸 때는 `calc(100vh / var(--z))`로 쓴다 |
| `sw.js` | 서비스 워커. 네트워크 우선, 실패 시 캐시. `vendor/`만 캐시 우선(별도 캐시 `VENDOR`, 버전이 올라가도 유지) |
| `manifest.webmanifest` | PWA 설정. `share_target`(안드로이드 공유로 받기)은 **POST**로 `share` 주소에 보내고, `sw.js`의 `takeShare`가 가로채 캐시 `gagyebu-share`에 잠깐 넣은 뒤 `#/share`로 돌려보낸다. app.js의 `takeShared`가 꺼내 문자 창을 연다. **GET으로 바꾸지 않는다**(문자 내용이 주소에 실려 서버로 나간다) |
| `tests/` | Node 테스트(가짜 데이터). `npm test` |
| `scripts/bump-version.js` | 버전 올리기 |

## 데이터 모델 (`Store.data`)

모든 레코드에 `id`(UUID), `updatedAt`(ms), 선택적으로 `deleted: true`(삭제 표시)가 있다. 실제로 지우지 않고 삭제 표시를 해야 다른 기기에 삭제가 전파된다.

- `accounts`: `name`, `type`(checking·savings·cash·card·invest·loan·other), `openingBalance`, `currency`, `closed`, `order`, `note`, `cardKind`('credit' 또는 'check', 카드만), `linkedAccountId`(체크카드의 연결 통장), `smsMatch`(문자 인식 열쇠, 예: "신한 1234")
  - 체크카드는 `type: 'card'` + `cardKind: 'check'`다. **`type`에 새 값을 만들지 않는다**(예전 버전의 계좌 목록에서 사라진다).
  - 체크카드로 쓴 거래는 `accountId`가 연결 통장이고 `cardId`가 그 카드다. 체크카드 자체에는 거래도 잔액도 없다.
- `categories`: `name`, `parentId`(대분류는 null), `order`(고르기 창 순서, 없으면 이름순), `group`(true = 묶음 제목일 뿐 고르는 항목이 아님)
  - 기본 분류(6묶음 20종)의 이름과 추천 낱말은 voice.js의 `Voice.CATS`에 있다. app.js의 `addPresetCats`가 정해진 id(`preset-g0`, `preset-c0-1` …)로 넣는다(두 기기에서 눌러도 겹치지 않게). 분류 추천은 `Voice.guessCategory` → app.js의 `guessPayee`
- `txns`: `accountId`, `date`('YYYY-MM-DD'), `amount`(+ 입금, − 출금), `payee`, `categoryId`, `memo`, `cleared`, `splits`([{categoryId, amount, memo}]), `transferAccountId`, `transferTxnId`(상대편 거래), `transfer`(true = 상대 계좌 미상 이체), `scheduleId`, `cardId`(체크카드로 쓴 거래), `merchant`(문자에서 읽은 가맹점. 같은 가맹점의 거래처·분류 추천에 쓴다)
- `budgets`: `kind`('category' 또는 'payee'), `key`(분류 id 또는 거래처 이름), `amount`(월 예산)
  - 동기화해야 하는 앱 설정도 여기에 `kind: 'setting'`으로 둔다(새 컬렉션을 만들지 않기 위해서다. 예전 버전은 `kind`로 걸러서 무시한다). 지금 있는 것: `monthStart`(한 달 시작일 1~28), `monthBudget`(전체 월 예산, 0이면 없음), `fxUSD`·`fxJPY`·`fxEUR`·`fxCNY`(외화 1단위당 원), `fxDate`(환율 받은 때, ms). app.js의 `getSetting`·`setSetting`으로 읽고 쓴다.
  - 환율은 사용자가 [환율 새로 받기]를 누를 때만 `open.er-api.com`에서 받는다(앱이 스스로 외부에 접속하는 유일한 곳이다. 드롭박스 제외). 자동으로 받게 바꾸지 않는다.
  - "한 달"은 달력의 달이 아니라 주기다. 날짜를 달로 묶을 때 `t.date.startsWith(ym)`을 쓰지 말고 `StoreUtil.periodOf`·`periodRange`(app.js의 `monthTxns`, `periodRange(ym)`, `thisMonth()`)를 쓴다.
- `schedules`: `template`(거래 틀), `freq`, `interval`, `nextDate`, `endDate`, `autoPost`, `paused`, `day`(매달 며칠, 31 = 말일. 고정비 간단 입력이 넣는다. 다음 예정일은 `addPeriod`가 아니라 app.js의 `nextOf`로 구한다)
- `holdings`: `accountId`, `name`, `ticker`, `qty`, `price`, `cost`, `priceDate`

계좌 잔액은 `openingBalance + 거래 금액 합계(+ 투자계좌는 보유 종목 평가액)`이다. 통계와 예산에서 이체(`transferAccountId` 또는 `transfer`)는 제외한다.

## SplashMoney 관련 사실

- 사용자는 한글 항목("교통_자동차", "급여_정기" 등)을 **거래처(payee)** 칸에, SplashMoney 기본 영문 분류(Household, Dining 등)를 **분류** 칸에 써 왔다. 그래서 통계와 예산에 "거래처별" 보기가 있다.
- SplashMoney QIF 특징: `!Type` 머리말이 없고, 한글은 CP949이며, 날짜는 `M/D/YYYY`다. 분류 칸은 `분류/클래스`(Business·Personal) 형식이다.
- QIF는 이체를 `PTransfer`로만 쓰고 상대 계좌를 적지 않는다. 그래서 `qif.js`가 **다른 계좌, 반대 금액, 같은 날(없으면 ±3일)** 조건으로 짝을 맞춘다. 실제 데이터에서 789쌍이 모두 같은 날짜로 맞았다.
- SplashMoney 원본 `.smy`는 MFC 직렬화 형식이다. 금액은 int64(원×100)로 저장된다. 날짜 필드는 암호화되어 있어 해독하지 못했다. QIF를 기준으로 삼는다.

## 작업 흐름

1. 고치기 전에 관련 파일을 읽는다. `app.js`가 크니 필요한 함수 부분만 읽는다.
2. 고친 뒤 `npm test`를 돌린다. 로직을 바꿨으면 `tests/`에 테스트를 추가한다.
3. 화면을 바꿨으면 `npm run serve`로 띄워 PC 폭과 모바일 폭(390px)에서 확인한다.
4. `CHANGELOG.md`의 `[Unreleased]` 아래에 바뀐 점을 적는다.
5. 배포할 때 다음 순서로 한다.
   ```
   node scripts/bump-version.js 1.1.0
   git add -A
   git status          # 실제 데이터 파일이 없는지 확인
   git commit -m "v1.1.0: 바뀐 점 요약"
   git tag v1.1.0
   git push && git push --tags
   ```
   push 후 1~3분 뒤 Pages에 반영된다. `sw.js`의 `CACHE` 이름이 바뀌어야 설치된 앱이 새 파일을 받으므로, 배포할 때는 반드시 버전을 올린다.
6. 잘못 배포했으면 `git revert <커밋>`으로 되돌리고 다시 push한다. `git push --force`는 쓰지 않는다.

## 남은 일과 알려진 한계 (v1.0.0 기준)

- SplashMoney에서 아직 QIF로 내보내지 않은 계좌: IBK기업은행, 국민직장인우대종합통장, 대출, 듀얼K 입출금통장, 신한 알.쏠적금, 케이 주거래우대자유적금
- 상대 계좌를 못 찾은 이체 484건. 대부분 2008~2017년 거래로, 해지된 예전 계좌로 간 것으로 보인다.
- QIF에는 개시 잔액이 없다. 계좌 수정 창의 "현재 잔액으로 맞추기"로 맞춘다.
- 드롭박스의 `ledger.json`은 기본이 평문이다. 설정에서 암호화를 켜면 암호화해서 올린다. 기기에 저장된 데이터(IndexedDB)는 암호화하지 않는다.
- 투자 종목 현재가는 직접 입력한다.
- 같은 거래를 두 기기에서 고치면 기기 시계 기준 `updatedAt`이 큰 쪽이 남는다.
