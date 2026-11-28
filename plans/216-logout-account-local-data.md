# Plan 216: 다른 계정이 로그인해도 이 기기에 남은 관심 단지와 임장 기록이 새 계정 서버로 올라가지 않게 한다

> 실행자에게: 이 계획을 순서대로 따른다. 단계마다 확인 명령을 돌려 기대 결과가 나온 뒤에 다음 단계로 간다.
> "멈춤 조건"에 해당하면 스스로 고치려 하지 말고 멈추고 보고한다. 끝나면 `plans/README.md` 의 216 줄 상태를 고친다.
> 아래 "정할 것(운영자)" 의 선택지 B 와 C 는 이 계획에 넣지 않는다. 운영자가 고른 뒤 따로 하는 일이다.
>
> 먼저 할 일(변경 확인): `git diff --stat 759d0ef..HEAD -- frontend/index.html CLAUDE.md`
> 바뀐 것이 있으면 아래 "지금 상태"의 발췌와 실제 코드를 견준다. 다르면 멈춤 조건이다.
> 이어서 기준 숫자를 적어 둔다: `grep -c "<script" frontend/index.html` 의 결과(기준 커밋에서 16)를 기억한다. 5단계에서 같은 값이어야 한다.

## 상태

- 우선순위: P1
- 작업량: S
- 위험: LOW
- 선행 계획: 없음. `plans/217` 도 `frontend/index.html` 을 고치지만 함수가 겹치지 않는다. 같은 브랜치에서 동시에 하지 않고 하나씩 한다.
- 범주: bug (개인 자료가 다른 계정으로 새는 문제)
- 기준: 커밋 `759d0ef`, 2026-11-28

## 왜 필요한가

같은 브라우저에서 계정 A 가 로그아웃하고 계정 B 가 처음 로그인하면, 이 기기에 남은 A 의 관심 단지 목록(메모 포함)이 B 의 서버 계정으로 올라간다. 첫 로그인 올리기(`_migrateBookmarksOnce`)는 "한 번만" 표시를 사용자별 키(`mhl_bookmarks_migrated:<사용자 번호>`)로 두는데, B 는 그 표시가 없으니 이 기기의 목록을 그대로 보낸다. 로그아웃 함수(`logout`)는 로그아웃만 하고 이 기기의 자료를 건드리지 않는다. 그래서 공용 PC 나 가족 기기에서 남의 관심 단지와 메모가 B 의 계정에 영구히 생기고, 임장 기록과 알림 목표가와 거래 일정은 B 의 화면에 그대로 보인다.
이 계획은 이 기기의 관심 단지와 임장 기록에 "주인"을 적어 두고, 주인이 다른 계정이 로그인하면 올리지 않고 이 기기 사본을 비운다. 로그인하지 않고 담은 관심 단지를 처음 로그인할 때 올리는 기능은 의도된 것이므로 그대로 둔다. 로그아웃할 때 무엇까지 지울지는 운영자가 정할 일이라 선택지와 권고만 적고, 이 계획의 구현은 거기까지 가지 않는다.

## 지금 상태

모두 `frontend/index.html` 이다(줄 번호는 기준 커밋). 화면 코드는 빌드 없이 이 파일의 큰 인라인 스크립트(4431행에서 시작) 하나에 있고, 아래 함수와 상수는 모두 그 안에 있다.

로그아웃 `5293-5299`

```js
async function logout(){
  const A = window.MHL?.auth;
  if(!A?.ready) return;
  await A.signOut();
  closeUserMenu();
  toast('로그아웃했어요');
}
```

로그인 상태가 바뀔 때 부르는 화면 갱신 함수 `_updateAuthUi(session)` 의 로그인 쪽. 세션이 생기면 한 번씩(토큰이 바뀔 때마다 한 번) 삭제 예약 확인 뒤 올리기를 부른다. `5533-5534`, `5538-5539`, `5541-5543`

```js
    if(badge) badge.textContent = _name.slice(0,12);
    closeLogin();
```
```js
    if (window._lastAuthSyncTok !== session.access_token) {
      window._lastAuthSyncTok = session.access_token;
```
```js
      _checkPendingDeletionOnLogin(session).then((pending) => {
        if(!pending) _migrateBookmarksOnce();
      });
```

첫 로그인 올리기 `_migrateBookmarksOnce` 의 앞부분 `5585-5590`, `5594-5595`, `5605-5613`

```js
async function _migrateBookmarksOnce(){
  const A = window.MHL?.auth;
  if(!A?.user || !A?.session?.access_token) return;
  const userId = A.user.id;
  const flagKey = 'mhl_bookmarks_migrated:' + userId;
  const local = (typeof getBookmarks==='function' ? getBookmarks() : []);
```
```js
    if(!localStorage.getItem(flagKey)){
      const items = local.map(b => ({
```
```js
      const r = await fetch('/api/bookmarks/migrate', {
        method:'POST',
        headers: await _authHdr({ 'Content-Type':'application/json' }),
        body: JSON.stringify({ items }),
        signal: AbortSignal.timeout(15000),
      });
      if(!r.ok) throw new Error('migrate HTTP ' + r.status);
      const j = await r.json();
      localStorage.setItem(flagKey, '1');
      if(j.migrated > 0) toast('관심 단지 ' + j.migrated + '개를 올렸어요');
```

같은 함수의 둘째 단계는 서버 목록을 받아 이 기기의 목록을 서버 것으로 바꾼다(`5617-5681`). 마지막 줄 `5680`

```js
    localStorage.setItem(BK_KEY, JSON.stringify(merged));
```

그래서 올리기가 성공한 뒤에는 이 기기 목록이 서버 목록으로 바뀐다. 새는 것은 B 의 첫 로그인 때 올리는 한 번(위 `5594`)과, 받기가 실패했을 때 이 기기에 A 의 목록이 그대로 남는 경우다. 이 함수를 부르는 곳은 `5542` 한 곳뿐이다(2026-11-28 grep `_migrateBookmarksOnce`).

관심 단지 저장소와 상시 동기화 `10937-10938`, `10944-10948`, `10956-10957`, `10959-10960`

```js
const BK_KEY='mhl_bookmarks';
function getBookmarks(){try{return JSON.parse(localStorage.getItem(BK_KEY)||'[]');}catch{return[];}}
```
```js
function saveBookmarks(bks){
  localStorage.setItem(BK_KEY,JSON.stringify(bks));
  _scheduleBookmarkSync();
  _schedulePushItemsSync(); // WATCH-PUSH: 푸시 켜져 있으면 구독 단지 목록도 서버 동기화
}
```
```js
async function _pushBookmarksToServer(){
  const A = window.MHL?.auth;
```
```js
  if(_syncInflight) { _scheduleBookmarkSync(); return; } // 진행 중이면 다시 예약
  _syncInflight = true;
```

`10958` 은 `  if(!A?.user || !A?.session?.access_token) return;` 에 줄 끝 주석이 붙은 한 줄이다(주석 생략). 이 함수는 관심 단지를 저장할 때마다 이 기기 목록 전체를 `/api/bookmarks/migrate`(`10974`)로 올린다. 그래서 주인이 다른 목록이 이 기기에 남아 있으면, 받기가 실패한 뒤 B 가 관심 단지 하나만 담아도 A 의 목록 전체가 B 서버로 올라간다.

임장 기록 `11587-11591`, 알림 목표가 `11478`, `11490`, 거래 일정 `11753`

```js
const NOTE_KEY='mhl_notes';
function getAllNotes(){try{return JSON.parse(localStorage.getItem(NOTE_KEY)||'{}')}catch{return{}}}
```
```js
const ALERT_KEY='mhl_alerts';
const NOTIFY_OFF_KEY='mhl_notify_off';
const DEAL_KEY='mhl_deals';
```

임장 기록은 단지를 열 때 서버에서 받아 오는데(`_pullFieldNote`, `11599-11616`), 이미 받은 단지 이름을 이 페이지가 열려 있는 동안 기억하는 집합이 계정이 바뀌어도 비워지지 않는다. `11598`, `11601`

```js
const _fnPulled = new Set();
```
```js
  if (!A?.user || !A?.session?.access_token || _fnPulled.has(aptName)) return;
```

서버에 사본이 있는지(직접 확인한 것)
- 관심 단지: 있다(`/api/bookmarks/migrate`, `/api/bookmarks`).
- 임장 기록: 있다(`PUT` 은 `_syncFieldNote` 11712행, 받기는 `_pullFieldNote`).
- 알림 목표가와 알림 끄기: 서버로는 푸시 구독의 단지 목록(`_pushItems`, 11173행)에 실려 갈 뿐이고, 이 기기로 다시 받아 오는 코드는 없다.
- 거래 일정(`mhl_deals`): 서버 사본이 없다. `getDeals`, `saveDeals` 는 브라우저 저장소만 읽고 쓴다(2026-11-28 grep `getDeals()`, `saveDeals(`, `DEAL_KEY`).

참고로 계정 탈퇴는 `mhl_`, `cfg_`, `mhl-` 로 시작하는 키를 모두 지운다. `5387`

```js
    try { for (const k of Object.keys(localStorage)) { if (k.startsWith('mhl_') || k.startsWith('cfg_') || k.startsWith('mhl-')) localStorage.removeItem(k); } } catch(_){ }
```

이 계획이 새로 만드는 키 `mhl_local_owner` 도 `mhl_` 로 시작하므로 탈퇴 때 함께 지워진다. 다크 설정 같은 기기 설정(`mhl_theme`)은 이 계획이 건드리지 않는다.

도우미 대화는 로그인 변화 때 대화 번호만 비운다. 화면에 있는 대화 내용(`chatH`, `#cMsgs`)은 그대로다. `15480-15484`

```js
if (window.MHL?.auth) {
  window.MHL.auth.onChange?.((session) => {
    if (!session) _chatSessionId = null;
    _toggleChatHistoryButtons(!!session);
  });
```

저장소 규칙
- 주석은 한국어로 쓰고, 고친 자리에 이름표를 붙인다. 이 계획의 이름표는 `LOCAL-OWNER-1128` 이다. 주석에는 [왜], [어떻게]를 짧게 적는다.
- `frontend/js` 스크립트를 `module` 이나 `defer` 로 바꾸지 않는다. `index.html` 에 새 인라인 `<script>` 묶음을 만들지 않는다(느린 정규식 기준선 검사가 묶음 번호로 세어 번호가 밀린다, 2026-11-28 실측). 새 코드는 4431행에서 시작하는 큰 스크립트 안에만 넣는다.
- 화면 문구는 해요체이고, 문장 속 화살표와 줄표 나열을 쓰지 않고, 내부 용어(KAPT, MOLIT, 캐시, 세션)를 쓰지 않는다. 계산식(LTV 세 곳)은 건드리지 않는다.
- 화면 코드를 글자로 읽거나 잘라 실행하는 검사는 `backend/testSupport/readFrontend.js` 의 `readIndexHtml()` 을 쓴다. 본보기는 `backend/test/push-empty-1127.test.js`(`fnSrc` 로 함수를 잘라 `new Function` 의 `with(env)` 로 가짜 환경에서 실행).
- Windows 에서 heredoc 으로 정규식이나 `\n` 이 든 문자열을 바꾸지 않는다. 편집 도구로 고친다.

## 정할 것(운영자)

이 계획의 구현은 선택지 A 까지다. B 와 C 는 운영자가 고른 뒤에 따로 계획한다.

| 선택지 | 하는 일 | 좋은 점 | 대가 |
|---|---|---|---|
| A (이 계획, 기본) | 이 기기 목록에 주인을 적고, 주인이 다른 계정이 로그인하면 올리지 않고 서버에 사본이 있는 것(관심 단지, 임장 기록)을 이 기기에서 비운다. 로그아웃 때는 아무것도 지우지 않는다. | 다른 계정으로 새는 업로드가 막힌다. 지워지는 것은 서버에서 다시 받을 수 있는 것뿐이다. | 로그아웃한 직후 그 기기에서 로그인 없이 보면 앞사람의 관심 단지가 아직 보인다. 알림 목표가와 거래 일정은 남는다. |
| B (권고, 운영자 확인 뒤) | A 에 더해, 로그아웃할 때 이 기기의 관심 단지, 임장 기록, 도우미 대화 화면을 지운다. 지우기 전에 올리지 못한 변경이 있으면 먼저 올린다. | 공용 기기에서 다음 사람이 앞사람 자료를 볼 수 없다. | 인터넷이 끊겨 못 올린 변경은 사라질 수 있다. 로그아웃하면 관심 단지가 비어 보인다(다시 로그인하면 돌아온다). |
| C (권고하지 않음) | B 에 더해, 서버 사본이 없는 알림 목표가, 알림 끄기, 거래 일정, 갈아타기 입력, 거래 체크리스트, 특약 이력, 예산 입력도 지운다. | 남는 개인 자료가 없다. | 서버에 없는 것이라 지우면 되돌릴 수 없다. |

권고하는 이유: A 는 데이터를 잃지 않으면서 새는 업로드를 막는다. 공용 기기에서 화면에 남는 문제는 B 가 풀지만, 지우기 전에 올리지 못한 변경을 어떻게 다룰지(기다릴지, 묻는지)를 정해야 해서 운영자가 먼저 정한다. 지금 코드에는 되묻는 창(`askBox`)이 있어 그 방식도 쓸 수 있으나 이 계획은 정하지 않는다.
또 하나 정할 것: 알림 목표가, 알림 끄기, 거래 일정(`mhl_alerts`, `mhl_notify_off`, `mhl_deals`)을 "주인이 다른 계정이 로그인했을 때" 지울지 여부. 지우면 다른 사람 화면에 앞사람의 거래 일정이 보이는 일이 없어지지만 앞사람의 일정은 되돌릴 수 없다. 이 계획은 지우지 않는다. 운영자가 지우기로 하면 1단계의 `_LOCAL_OWNED_KEYS` 배열에 세 키를 더하는 한 줄이면 된다(검사 3번의 기대값도 함께 고친다).

## 쓸 명령

| 목적 | 명령 | 성공했을 때 |
|---|---|---|
| 검사 하나 | `cd backend` 뒤 PowerShell 은 `$env:TZ='UTC'; node --test test/logout-owner-1128.test.js` (Git Bash 는 `TZ=UTC node --test test/logout-owner-1128.test.js`) | `ℹ fail 0` |
| 화면 린트만 | 저장소 루트에서 `node scripts/extract-inline-js.js` 뒤 `npx eslint .lint-tmp` | 오류 0 |
| 전체 검증 | 저장소 루트에서 `npm run verify` | exit 0, 끝에 `ℹ fail 0`. 기준 커밋에서 검사는 약 1,370개 |

전체 검증은 무겁다. 한 번에 하나만 돌리고 겹쳐 돌리지 않는다. 설치 명령은 쓰지 않는다. 운영 주소로 요청하지 않는다.

## 범위

고쳐도 되는 파일
- `frontend/index.html` (아래 1, 2, 3단계의 네 자리만)
- `backend/test/logout-owner-1128.test.js` (새로 만든다)
- `CLAUDE.md` ("금지 사항"의 코드 묶음에 한 줄)
- `plans/README.md` (216 줄의 상태만)

고치면 안 되는 것
- `backend/` 의 서버 코드. 서버는 그대로 둔다. 이미 B 계정에 올라간 A 의 자료를 지우는 일은 운영 DB 쓰기라 운영자 몫이다.
- `logout` 함수(5293행). 선택지 A 에서는 로그아웃 동작을 바꾸지 않는다.
- `mhl_theme` 와 그 밖의 기기 설정 키. 새 주인 표시 키를 빼고는 어떤 키도 새로 지우지 않는다.
- 계산식(LTV 세 곳), `frontend/js` 의 파일들, 인라인 `<script>` 묶음의 수.
- 배포, 운영 DB 쓰기, 브랜치 병합.
- `.env` 로 시작하는 파일은 열지도 않는다.

## Git 작업 방식

- 브랜치: `advisor/216-logout-account-local-data`
- 커밋 제목 형식(이 저장소의 실제 예: `perf(alias): 별칭 대응표를 첫 쪽 뒤 4쪽씩 병렬로 읽기(결과 맵은 종전과 같음), 계획 213 배포 뒤 실측 기록 (Sprint 1128-plan213)`): `fix(frontend): 다른 계정이 로그인하면 이 기기의 관심 단지를 올리지 않고 비움 (Sprint 1128-plan216)`. 본문에 `[근본 원인]`, `[Fix 내용]`, `[회귀 위험]` 세 줄을 적는다.
- 푸시하지 않는다. 운영 배포는 운영자가 "배포해"라고 할 때만 한다.

## 단계

### 1단계: 주인 표시 도우미를 더한다

`frontend/index.html` 의 `function getBookmarks(){...}` 줄(10938행) 바로 아래, 빈 줄 앞에 아래를 그대로 더한다. `const` 두 줄은 각각 한 줄로 쓴다(5단계 검사가 한 줄 단위로 읽는다).

```js
// LOCAL-OWNER-1128 (plans/216): 이 기기의 관심 단지와 임장 기록이 누구 것인지 적어 둔다.
//   [왜] 같은 브라우저에서 계정 A 가 로그아웃하고 계정 B 가 처음 로그인하면, B 는 "한 번만 올리기" 표시가 없어
//     _migrateBookmarksOnce 가 이 기기의 목록(A 의 관심 단지와 메모)을 B 서버로 올렸다.
//   [어떻게] mhl_local_owner: 없음 = 로그인 없이 담은 것(첫 로그인에 올리는 기능은 그대로), 사용자 번호 = 그 계정이 로그인한 채 담은 것.
//     주인이 다른 계정이 로그인하면 올리지 않고 서버에 사본이 있는 것만 이 기기에서 비운다.
//     알림 목표가와 거래 일정은 서버 사본이 없어 비우지 않는다(운영자 결정 대기, plans/216 "정할 것").
const LOCAL_OWNER_KEY='mhl_local_owner';
const _LOCAL_OWNED_KEYS=['mhl_bookmarks','mhl_bookmarks_synced_at','mhl_notes'];
function _getLocalOwner(){try{return localStorage.getItem(LOCAL_OWNER_KEY)||'';}catch{return'';}}
function _setLocalOwner(id){try{localStorage.setItem(LOCAL_OWNER_KEY,String(id));}catch(_){}}
function _ownerIsForeign(userId){const o=_getLocalOwner();return !!o&&o!==String(userId);}
// 주인 표시가 없는 옛 기기용: 이 기기에서 다른 계정이 로그인한 흔적(올리기 표시)이 있고 이 계정의 표시는 없으면 true.
function _otherAccountLoggedInHere(userId){
  try{
    const mine='mhl_bookmarks_migrated:'+userId;
    let other=false;
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i)||'';
      if(k===mine) return false;
      if(k.startsWith('mhl_bookmarks_migrated:')) other=true;
    }
    return other;
  }catch{return false;}
}
// 로그인한 계정으로 주인을 맞춘다. 돌려주는 값: 'same'(이미 이 계정 것), 'adopt'(로그인 없이 담은 것을 이 계정 것으로 삼음), 'cleared'(다른 계정 것이라 비움)
function _reconcileLocalOwner(userId){
  const uid=String(userId||'');
  if(!uid) return 'same';
  const owner=_getLocalOwner();
  if(owner===uid) return 'same';
  if(!owner && !_otherAccountLoggedInHere(uid)){ _setLocalOwner(uid); return 'adopt'; }
  let had=false;
  try{
    for(const k of _LOCAL_OWNED_KEYS){
      const v=localStorage.getItem(k);
      if(k!=='mhl_bookmarks_synced_at' && v && v!=='[]' && v!=='{}') had=true;
      localStorage.removeItem(k);
    }
  }catch(_){}
  _setLocalOwner(uid);
  try{ _fnPulled.clear(); }catch(_){} // 임장 기록 받기 기억도 비운다(비우지 않으면 새 계정의 같은 단지 기록을 이 페이지에서 받지 않는다)
  try{ renderBookmarks(); }catch(_){}
  try{ if(currentDetail) renderFieldNote(currentDetail); }catch(_){}
  if(had){ try{ toast('이 기기에 남아 있던 다른 계정의 관심 단지와 임장 기록을 정리했어요'); }catch(_){} }
  return 'cleared';
}
```

`_fnPulled`(11598행), `renderBookmarks`(11099행), `renderFieldNote`, `currentDetail`(4486행)은 이 큰 스크립트 안의 이름이라 새로 선언하지 않는다. 이 함수들은 로그인 변화 때만 불리므로 더 뒤에 선언된 `_fnPulled` 를 읽어도 안전하다(`try` 안에 있다).

확인: 저장소 루트에서 `node scripts/extract-inline-js.js` 뒤 `npx eslint .lint-tmp` → 오류 없이 끝난다. `grep -c "LOCAL-OWNER-1128" frontend/index.html` → 1 이상.

### 2단계: 로그인 변화에서 주인을 맞춘다

`_updateAuthUi` 의 `if(badge) badge.textContent = _name.slice(0,12);` 다음 줄 `closeLogin();` 바로 아래(5534행 아래)에 한 줄을 더한다. 토큰 중복 확인(`_lastAuthSyncTok`) 앞이어야 한다. 삭제 예약 확인이 최대 8초 걸리는 동안에도 주인이 먼저 맞춰져 있어야 상시 동기화가 남의 목록을 올리지 않는다.

```js
    try{ _reconcileLocalOwner(session.user.id); }catch(_){} // LOCAL-OWNER-1128 (plans/216): 이 기기 목록의 주인을 로그인한 계정으로 맞춘다. 다른 계정 것이면 올리기 전에 비운다
```

확인: `grep -n "_reconcileLocalOwner(session.user.id)" frontend/index.html` → 1줄, 그 줄이 `closeLogin();` 줄보다 뒤이고 `_lastAuthSyncTok` 줄보다 앞이다.

### 3단계: 올리는 두 곳에 문을 단다

1. `_migrateBookmarksOnce`(5594행)의 `    if(!localStorage.getItem(flagKey)){` 를 아래로 바꾼다. 주인이 다른 목록이면 올리기를 건너뛰고 둘째 단계(서버 목록 받기)로 간다.

```js
    // LOCAL-OWNER-1128 (plans/216): 주인이 다른 계정 것이면 올리지 않는다(위 _updateAuthUi 에서 이미 비웠겠지만, 비우기가 실패한 경우의 이중 안전망).
    if(!localStorage.getItem(flagKey) && !_ownerIsForeign(userId)){
```

2. `_pushBookmarksToServer`(10958행, `if(!A?.user || !A?.session?.access_token) return;` 줄) 바로 아래에 한 줄을 더한다.

```js
  if(_ownerIsForeign(A.user.id)) return; // LOCAL-OWNER-1128 (plans/216): 주인이 다른 계정의 목록은 이 계정으로 올리지 않는다
```

확인: `grep -c "_ownerIsForeign(" frontend/index.html` → 3 (정의 1줄, 문 2줄). 그리고 `grep -n "logout" frontend/index.html` 의 `async function logout(){` 본문(5293-5299행)이 바뀌지 않았는지 `git diff -- frontend/index.html` 로 확인한다.

### 4단계: 회귀 검사를 쓴다

새 파일 `backend/test/logout-owner-1128.test.js`. 파일 첫 줄 근처에 `'use strict';`. `node:test` 와 `node:assert/strict` 를 쓴다. 구조는 `backend/test/push-empty-1127.test.js` 를 본뜬다. 뼈대는 아래와 같다.

```js
/
 * LOCAL-OWNER-1128 (plans/216): 다른 계정이 로그인하면 이 기기의 관심 단지를 올리지 않고 비운다.
 * 실행: cd backend && TZ=UTC node --test test/logout-owner-1128.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readIndexHtml } = require('../testSupport/readFrontend');

const html = readIndexHtml();
function fnSrc(name) { /* push-empty-1127.test.js 의 fnSrc 를 그대로 복사한다 */ }
function lineOf(prefix) {
  const a = html.indexOf(prefix);
  assert.ok(a >= 0, `${prefix} 를 찾지 못했다`);
  const b = html.indexOf('\n', a);
  return html.slice(a, b < 0 ? html.length : b);
}
const CONSTS = lineOf('const LOCAL_OWNER_KEY=') + '\n' + lineOf('const _LOCAL_OWNED_KEYS=') + '\n';

function makeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

// _reconcileLocalOwner 를 가짜 환경에서 실제로 돌린다.
function reconcile(init, userId) {
  const ls = makeStorage(init);
  const calls = { toast: [], render: 0 };
  const env = {
    localStorage: ls, _fnPulled: new Set(['어떤단지']), currentDetail: null,
    renderBookmarks: () => { calls.render++; }, renderFieldNote: () => {},
    toast: (m) => { calls.toast.push(m); },
  };
  const names = ['_getLocalOwner', '_setLocalOwner', '_ownerIsForeign', '_otherAccountLoggedInHere', '_reconcileLocalOwner'];
  const body = CONSTS + names.map(fnSrc).join('\n') + `\nreturn _reconcileLocalOwner(${JSON.stringify(userId)});`;
  const result = new Function('env', `with(env){ ${body} }`)(env);
  return { result, ls, calls, env };
}

// _migrateBookmarksOnce 를 가짜 환경에서 돌려 나간 요청 주소를 모은다.
async function runMigrate({ owner, list }) {
  const ls = makeStorage({ ...(owner ? { mhl_local_owner: owner } : {}), mhl_bookmarks: JSON.stringify(list) });
  const urls = [];
  const env = {
    localStorage: ls, BK_KEY: 'mhl_bookmarks',
    window: { MHL: { auth: { user: { id: 'B' }, session: { access_token: 'tok' } } } },
    getBookmarks: () => JSON.parse(ls.getItem('mhl_bookmarks') || '[]'),
    _authHdr: async (h) => h,
    fetch: async (url) => { urls.push(url); return { ok: true, json: async () => ({ migrated: 1, bookmarks: [] }) }; },
    toast: () => {}, renderBookmarks: () => {}, _deleteBookmarkOnServer: async () => {},
  };
  const body = CONSTS + ['_getLocalOwner', '_ownerIsForeign', '_migrateBookmarksOnce'].map(fnSrc).join('\n')
    + '\nreturn _migrateBookmarksOnce();';
  await new Function('env', `with(env){ ${body} }`)(env);
  return { urls, ls };
}
```

검사 9개(각각 `test(...)` 하나). 관심 단지 한 개짜리 목록은 `JSON.stringify([{ aptName: '가단지', area: '노원구 상계동', avgPrice: 5 }])` 처럼 만든다.

1. 주인 표시가 없고 이 기기에 올리기 표시도 없으면(로그인 없이 담은 목록) `reconcile` 이 `'adopt'` 를 돌려주고, 주인이 `'B'` 가 되고, 목록은 그대로다. (첫 로그인에 올리는 기능을 지키는 검사)
2. 주인이 이미 `'B'` 면 `'same'` 이고 아무것도 바뀌지 않는다.
3. 주인이 `'A'`, 사용자가 `'B'` 면 `'cleared'` 다. `mhl_bookmarks`, `mhl_bookmarks_synced_at`, `mhl_notes` 가 지워지고, 주인이 `'B'` 로 바뀐다. 같은 저장소에 넣어 둔 `mhl_theme`, `mhl_alerts`, `mhl_deals` 는 그대로다. 안내 문구가 한 번 나가고(`calls.toast.length === 1`), `_fnPulled.size === 0` 이고, `calls.render >= 1` 이다.
4. 주인이 `'A'` 이지만 관심 단지와 임장 기록이 비어 있으면(`'[]'`, `'{}'`) `'cleared'` 이되 안내 문구는 나가지 않는다.
5. 주인 표시가 없고, `mhl_bookmarks_migrated:A` 가 있고, `mhl_bookmarks_migrated:B` 는 없으면 `'cleared'` 다(표시 없는 옛 기기에서 앞 계정의 자료가 새는 것을 막는 검사).
6. 주인 표시가 없고, `mhl_bookmarks_migrated:B` 가 있으면(`A` 표시가 함께 있어도) `'adopt'` 다.
7. `runMigrate({ owner: 'A', list: [한 개] })` 에서 요청 주소가 `['/api/bookmarks']` 하나뿐이다(`/api/bookmarks/migrate` 가 없다). 끝난 뒤 `mhl_bookmarks_migrated:B` 가 없고, 서버가 빈 목록을 돌려주었으므로 `mhl_bookmarks` 는 `'[]'` 다.
8. 대조군: `runMigrate({ owner: '', list: [한 개] })` 에서 요청 주소가 순서대로 `['/api/bookmarks/migrate', '/api/bookmarks']` 이고, 끝난 뒤 `mhl_bookmarks_migrated:B` 가 `'1'` 이다.
9. 글자 검사(`html` 을 읽는다): `fnSrc('_updateAuthUi')` 에 `_reconcileLocalOwner(session.user.id)` 가 있고 그 위치가 `_lastAuthSyncTok` 보다 앞이다. `fnSrc('_pushBookmarksToServer')` 에 `_ownerIsForeign(A.user.id)` 가 있다. `lineOf('const _LOCAL_OWNED_KEYS=')` 에 `mhl_theme` 이 없고 `mhl_bookmarks`, `mhl_notes` 가 있다. `fnSrc('logout')` 에 `LOCAL_OWNER_KEY` 와 `removeItem` 이 없다(선택지 A 는 로그아웃 동작을 바꾸지 않는다).

확인: `cd backend` 뒤 `$env:TZ='UTC'; node --test test/logout-owner-1128.test.js` → `ℹ pass 9`, `ℹ fail 0`. 1단계에서 `const` 줄을 한 줄로 쓰지 않았다면 첫머리 `lineOf` 가 이상한 조각을 읽으니 1단계를 고친다.

### 5단계: 전체 검증과 마무리

1. `grep -c "<script" frontend/index.html` → 먼저 할 일에서 적어 둔 값(기준 커밋에서 16)과 같다. 다르면 멈춤 조건이다.
2. 저장소 루트에서 `npm run verify` (한 번에 하나만).
3. `CLAUDE.md` 의 "금지 사항" 가운데 "코드" 묶음 끝에 한 줄을 더한다: `- 이 기기 관심 단지의 주인 표시(mhl_local_owner)와 _reconcileLocalOwner, 올리는 두 곳의 _ownerIsForeign 문을 지우지 말 것. 로그아웃 뒤 다른 계정이 로그인하면 앞 계정의 목록이 새 계정 서버로 올라간다. → plans/216-logout-account-local-data.md`
4. `plans/README.md` 의 216 줄 상태를 `DONE (커밋 <짧은 해시>, 운영자 결정 대기: 로그아웃 때 지우기 B 안)` 로 고친다.

기존 검사가 실패하면 그 검사가 무엇을 단언하는지 읽는다. `backend/test/report.test.js` 는 `saveBookmarks(bks)` 사용과 `localStorage.setItem('mhl_bookmarks'` 직접 쓰기 없음을 보는데, 이 계획은 그 함수를 건드리지 않으므로 영향이 없어야 한다. 그 밖의 이유로 실패하면 멈춤 조건이다.

확인: `npm run verify` → exit 0, `ℹ fail 0`, 검사 수 기준보다 9개 늘었다. `git status --short` 에 범위 밖 파일이 없다.

## 검사 계획

- 새 검사: `backend/test/logout-owner-1128.test.js` 9개(위 4단계).
- 본보기: `backend/test/push-empty-1127.test.js`(`fnSrc` 로 자르고 `with(env)` 로 가짜 환경 실행).
- 확인: `npm run verify` → 모두 통과.
- 사람이 해 볼 확인(운영 배포 뒤, 운영자 몫): 시크릿 창이 아닌 같은 브라우저에서 계정 A 로 관심 단지를 담고 로그아웃한 뒤 계정 B 로 처음 로그인해서, B 의 관심 단지에 A 의 단지가 올라가지 않는지 본다. 로컬에서는 로그인 시험이 되지 않아(미확인) 이 확인은 배포 뒤에만 할 수 있다.

## 끝났다고 볼 조건

모두 참이어야 한다.

- [ ] `npm run verify` 가 exit 0 이고 `ℹ fail 0`
- [ ] `backend/test/logout-owner-1128.test.js` 가 있고 9개가 통과한다
- [ ] `grep -n "_reconcileLocalOwner(session.user.id)" frontend/index.html` 가 `_updateAuthUi` 안 1줄이다
- [ ] `grep -n "!_ownerIsForeign(userId)" frontend/index.html` 1줄, `grep -n "_ownerIsForeign(A.user.id)" frontend/index.html` 1줄
- [ ] `grep -c "<script" frontend/index.html` 가 작업 시작 전 값과 같다
- [ ] `git diff -- frontend/index.html` 에서 `async function logout(){` 본문과 `mhl_theme` 관련 줄이 바뀌지 않았다
- [ ] `git status --short` 에 범위 밖 파일이 없다
- [ ] `CLAUDE.md` 한 줄과 `plans/README.md` 의 216 줄 상태를 고쳤다

## 멈춤 조건

아래에 해당하면 멈추고 보고한다.

- "지금 상태"의 발췌와 실제 코드가 다르다(특히 `_migrateBookmarksOnce` 의 `flagKey` 조건, `_updateAuthUi` 의 `closeLogin();` 위치).
- `_migrateBookmarksOnce` 를 부르는 곳이 `_updateAuthUi` 밖에 새로 생겼다(`grep -n "_migrateBookmarksOnce" frontend/index.html frontend/js/*.js`).
- `mhl_bookmarks` 를 `saveBookmarks` 와 `_migrateBookmarksOnce` 둘째 단계와 `_pushBookmarksToServer` 안 `latest` 저장(10999행) 밖에서 쓰는 코드가 새로 생겼다(`grep -n "BK_KEY" frontend/index.html`).
- 새 코드가 `frontend/js` 의 파일이나 새 인라인 `<script>` 묶음을 요구한다.
- 4단계 검사에서 `fnSrc` 가 함수 끝을 못 찾는다(`_migrateBookmarksOnce` 의 중괄호 균형이 깨진 경우 등). 검사 쪽 도우미를 고치려 하지 말고 보고한다.
- 5단계에서 기존 검사가 이 계획과 무관한 이유로 깨진다.
- 고치려면 범위 밖 파일(서버 코드, `logout` 함수)을 건드려야 한다.

## 뒤에 맡을 사람에게

- 이 계획이 막는 것은 앞으로의 업로드다. 이미 B 의 서버 계정에 올라간 A 의 관심 단지가 있는지는 확인 불가다(운영 DB 조회는 운영자 몫이고, 지우는 쓰기 SQL 도 운영자가 한다). 계정이 둘 이상 있는 기기에서만 생기므로 수가 많지 않을 것으로 보이지만 숫자로는 모른다.
- 주인 표시가 없는 옛 기기에서는 "이 기기에서 다른 계정이 로그인한 흔적이 있고 이 계정의 흔적은 없다"는 추정으로 앞 계정 것으로 본다(`_otherAccountLoggedInHere`). 한 사람이 한 계정으로만 쓰던 기기에서 로그아웃 뒤 담은 관심 단지를 같은 계정으로 다시 로그인하며 올리는 경우는 이 추정에 걸리지 않는다(자기 표시가 있으므로). 다른 계정으로 로그인하면서 로그인 없이 담은 목록을 올리려던 아주 드문 경우만 올라가지 않는다.
- 푸시 알림 구독(`/api/push/subscribe`)과 카카오 알림 단지 목록(`/api/kakao/items`)은 `_pushItems()` 가 이 기기 목록에서 만든다. 주인이 다른 목록은 로그인 순간 비워지므로 새지 않지만, 푸시 구독은 계정이 아니라 브라우저에 묶여 있다. 계정 사이에서 구독을 어떻게 다룰지는 이 계획 밖이다.
- 선택지 B 를 구현할 때는 `SIGNED_OUT` 이벤트(`index.html` 215행 근처 `onAuthStateChange`)나 `logout` 함수에서 지우기 전에 `_pushBookmarksToServer` 의 대기 중인 올리기(800ms 디바운스, `_syncTimer`)를 먼저 끝내야 한다. 도우미 대화 화면은 `newChatSession(true)`(`frontend/js/chat.js` 325행)가 대화 내용과 번호를 비운다. 다만 이 함수는 "새 대화를 시작했어요" 안내를 띄우므로 로그아웃 안내와 겹치지 않게 문구를 따로 정한다.
- 계정 탈퇴 경로(5387행)는 이미 `mhl_` 키를 모두 지운다. 새 키가 그 접두사를 지키는 한 따로 고칠 것이 없다.
