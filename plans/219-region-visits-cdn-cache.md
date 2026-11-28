# Plan 219: 지역 요약과 방문 수 응답의 CDN 기억을 늘려 함수 호출과 DB 조회를 줄인다

> 실행자에게: 이 계획을 순서대로 따른다. 단계마다 확인 명령을 돌려 기대 결과가 나온 뒤에 다음 단계로 간다.
> "멈춤 조건"에 해당하면 스스로 고치려 하지 말고 멈추고 보고한다. 끝나면 `plans/README.md` 의 219 줄 상태를 고친다.
>
> 먼저 할 일(변경 확인): `git diff --stat 759d0ef..HEAD -- backend/routes/region.js backend/routes/visits.js frontend/index.html backend/test/visits-live.test.js`
> 바뀐 것이 있으면 아래 "지금 상태"의 발췌와 실제 코드를 견준다. 다르면 멈춤 조건이다.

> 운영자 확인 대상(상위 세션 표시, 2026-11-28): 4단계는 화면 문구(데이터 상태 창 방문 현황 행의 상태 글자 "실시간")를 바꾼다. 실행 전에 운영자 확인을 받는다. 확인을 받지 못했으면 방문 수 부분(visits 의 기억 시간 변경과 4단계)을 건너뛰고 지역 요약 부분만 한다. 방문 수 기억을 늘리면 "실시간" 표기가 사실과 달라지기 때문이다.

## 상태

- 우선순위: P2
- 작업량: S
- 위험: LOW
- 선행 계획: 없음. `frontend/index.html` 을 고치는 다른 계획과는 동시에 하지 않는다(이 계획은 그 파일의 한 줄만 고친다).
- 범주: perf
- 기준: 커밋 `759d0ef`, 2026-11-28

## 왜 필요한가

Vercel 팀의 Active CPU 는 30일 합계 4시간이라 함수 호출 하나하나가 누적된다. 지금 지역 요약 창이 부르는 `GET /api/region/dashboard` 는 응답에 `Cache-Control` 이 없어서 CDN 이 기억하지 못하고, 열 때마다 함수가 돈다(함수 안에서는 서버 기억과 Redis 가 막아 주지만 호출 자체는 생긴다). 방문 수 응답 `GET /api/visits/today` 는 CDN 기억이 60초뿐이고, 기억이 끝날 때마다 DB 에 정확 건수 조회를 두 번(오늘, 누적) 보낸다. 이 계획이 끝나면 정상 지역 요약은 CDN 이 6시간, 방문 수는 5분 기억하고, 누적 건수는 서버에서 30분 따로 기억해서 5분마다 DB 에 가는 조회가 두 번에서 한 번으로 준다. 일부 칸이 빠진 열화 응답은 지금처럼 오래 굳히지 않는다. 줄어드는 양은 이 문서를 쓴 시점에 실측하지 못했다(확인 불가). 배포 뒤 운영자가 Vercel 호출 수로 확인한다.

## 지금 상태

- `backend/routes/region.js` : 지역 라우터. `buildDashboard(region)` 이 6칸 요약을 만들고, 서버 기억과 Redis 를 먼저 본다. `router.get('/dashboard')` 가 그 결과를 그대로 낸다.
- `backend/routes/visits.js` : `GET /api/visits/today`. 오늘(KST) 방문 브라우저 수와 누적 수를 낸다.
- `backend/routes/regionPage.js` : 서버가 그리는 지역 페이지. `buildDashboard` 를 직접 불러 쓰고 자기 응답 헤더를 따로 정한다(이 계획에서 고치지 않는다).
- `frontend/index.html` : 지역 요약 창과 방문 배지.
- `backend/test/visits-live.test.js` : 방문 수 응답 헤더를 글자로 지키는 기존 검사.

지역 요약 응답에는 헤더가 없다. `backend/routes/region.js:265-271`

```js
router.get('/dashboard', async (req, res) => {
  const region = resolveRegion({ lawdCd: req.query.lawdCd, name: req.query.name });
  if (!region) {
    return res.status(400).json({ error: '지역을 찾을 수 없어요. lawdCd(권장) 또는 정확한 지역명을 지정해주세요.' });
  }
  res.json(await buildDashboard(region));
});
```

같은 파일의 메뉴 응답은 이미 CDN 이 기억한다(열화면 짧게). `backend/routes/region.js:259-262`

```js
  res.set('Cache-Control', active
    ? 'public, max-age=0, s-maxage=86400, stale-while-revalidate=604800'
    : 'public, max-age=0, s-maxage=300');
```

`buildDashboard` 의 서버 기억과 열화 표식. `backend/routes/region.js:50-56`, `65`, `152`, `161-166`

```js
  const ck = `region:dash:v3:${region.lawdCd}`; // v3 — 미분양 sido 수정 반영(구 캐시의 unsold:null 재사용 방지)
  ...
  const memHit = cache.get(ck);
  if (memHit !== undefined && memHit) return memHit;
  ...
  const _failed = [];
  ...
    ...(_failed.length ? { partial: _failed } : {}), // REGION-PARTIAL-1118: 예외로 빠진 칸(자료가 없어 빈 칸과 구별)
  ...
  if (_failed.length) {
    cache.set(ck, payload, 300); // REGION-PARTIAL-1118: 일시 오류를 6시간 굳히지 않는다
  } else {
    cache.set(ck, payload, TTL);
    require('../services/redisCache').rset(ck, payload, TTL).catch(() => {}); // 인스턴스 간 공유(fire-and-forget)
  }
```

`TTL` 은 `backend/routes/region.js:27` 의 `6 * 3600` 이다. 예외로 빠진 칸이 있으면 응답에 `partial` 배열이 실리고, 서버는 그것을 5분만 기억한다. 서버 렌더 지역 페이지는 이미 같은 표식을 보고 CDN 기억을 막는다. `backend/routes/regionPage.js:347-350`

```js
  const isStale = !!(rec && rec.stale) || !!(dash && Array.isArray(dash.partial) && dash.partial.length);
  res.set('Cache-Control', (cards.length && !isStale)
    ? 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400'
    : 'no-store');
```

이 계획의 지역 요약 쪽은 위 `regionPage.js` 의 값(6시간, 재검증 24시간)과 열화일 때 `no-store` 를 그대로 따른다.

방문 수 응답 전체. `backend/routes/visits.js:19`, `29-62`

```js
const KEY = 'visits:today:v2'; // v2: 누적(total·since) 추가 2026-10-21
...
const TOTAL_SINCE = '2026-10-20'; // 운영 도메인 daily_visit 첫 기록(2026-10-20 23:43 KST)

router.get('/today', async (req, res) => {
  const { day, startIso } = kstDayStart(Date.now());
  const hit = cache.get(KEY);
  if (hit && hit.day === day) {
    res.set('Cache-Control', 'public, max-age=30, s-maxage=60');
    return res.json(hit);
  }
  let today = null, total = null;
  const admin = getSupabaseAdmin();
  if (admin) {
    try {
      const [t, a] = await Promise.all([
        admin.from('visit_attribution').select('id', { count: 'exact', head: true }).eq('event', 'daily_visit').gte('created_at', startIso),
        // SITE-LIVE-TOTAL-2026-10-21: 누적 — daily_visit 은 2026-10-20 부터 쌓였다(그 전 first_load 는 탭 세션 기준이라 섞지 않는다)
        admin.from('visit_attribution').select('id', { count: 'exact', head: true }).eq('event', 'daily_visit'),
      ]);
      if (t.error) throw new Error(t.error.message);
      today = Number.isFinite(t.count) ? t.count : null;
      if (!a.error && Number.isFinite(a.count)) total = a.count;
    } catch (e) {
      logger.warn({ err: e.message }, 'visits/today 조회 실패 — today:null');
    }
  }
  const body = { day, today, total, since: TOTAL_SINCE };
  if (today != null) {
    cache.set(KEY, body, 60);
    res.set('Cache-Control', 'public, max-age=30, s-maxage=60');
  } else {
    res.set('Cache-Control', 'no-store');
  }
  return res.json(body);
});
```

파일 첫머리 설명 주석도 지금 값을 말한다. `backend/routes/visits.js:7-8`

```js
 * [비용] 새 표·Redis 없음. 인덱스 idx_visit_attr_event(event, created_at desc) 위의 head count 1회,
 *   메모리 60초 + 엣지 60초 캐시라 방문자가 늘어도 DB 조회는 분당 1회 수준.
```

화면 쪽은 아래와 같다(전부 직접 읽은 줄).

`frontend/index.html:15544-15556` 방문 수를 받는 함수. 응답의 `today`, `total`, `since` 만 쓰고 `day` 는 보지 않는다.

```js
async function _loadVisitsToday(){
  try {
    const r = await fetch(`${CFG.api}/visits/today`, { signal: AbortSignal.timeout(5000) });
    const j = r.ok ? await r.json() : null;
```

`frontend/index.html:15573-15574` 첫 호출은 2.5초 뒤, 그다음은 탭이 보일 때 5분마다다.

```js
setTimeout(() => { _liveInit(0); _loadVisitsToday(); }, 2500);
setInterval(() => { if (document.visibilityState === 'visible') _loadVisitsToday(); }, 5 * 60 * 1000);
```

`frontend/index.html:6546-6548` 데이터 상태 창의 방문 현황 행. 이 창을 열 때도 `_loadVisitsToday()` 를 부른다(6544행 근처). 마지막에 `'실시간'` 이라는 글자가 상태로 찍힌다.

```js
  row('방문 현황','오늘 방문은 브라우저 기준 · 지금 보는 사람은 열린 탭 기준',
    `${window._liveN!=null?`지금 ${Number(window._liveN).toLocaleString()}명`:'지금 —'} · ${window._visitsToday!=null?`오늘 ${Number(window._visitsToday).toLocaleString()}명`:'오늘 —'}`,
    '실시간', false);
```

`frontend/index.html:15644` 지역 요약 창이 부르는 곳(저장소 전체에서 이 한 곳뿐이다. `grep -rn "region/dashboard" frontend` 로 확인).

```js
    const r = await fetch(`${CFG.api}/region/dashboard?lawdCd=${encodeURIComponent(code)}`, { signal:_rgmAbort.signal });
```

`frontend/index.html:15661` 지역 요약 창은 만든 시각을 날짜까지만 보인다. 그래서 CDN 에서 오래 기억돼도 "공식 통계 기준 · 2026-11-28" 처럼 사실 그대로 보이고 모순이 없다.

```js
  const asOf = d?.generatedAt ? String(d.generatedAt).slice(0,10) : '';
```

알아 둘 것
- 방문 배지의 "지금 N명 보는 중" 은 이 응답이 아니라 Supabase Realtime Presence(`frontend/index.html:15566` 근처)에서 온다. CDN 기억과 무관하게 계속 실시간이다. 이 응답이 싣는 것은 "오늘 N명"과 "누적 N명"이다.
- 방문 배지와 그 안내 문구(`frontend/index.html:15538-15540`)에는 "실시간"이라는 말이 없다. "실시간"이 찍히는 곳은 위 6548행 한 곳뿐이다(`grep -n "'실시간'" frontend/index.html` 으로 확인, 2026-11-28). 이 계획은 그 한 줄을 4단계에서 고친다.
- 방문 수가 오래 기억되면 KST 자정 직후에 CDN 이 어제 숫자를 "오늘"로 줄 수 있다. 화면이 `day` 를 보지 않기 때문이다. 그래서 2단계에서 CDN 기억 시간이 자정을 넘지 않게 자른다.
- 두 응답 모두 `dataLimiter`(분당 30건) 뒤에 있다(`backend/server.js:337`, `368`). CDN 이 대신 답한 요청은 함수까지 오지 않는다.
- 지역 요약의 CDN 기억은 주소 전체(쿼리 포함)로 갈린다. `?lawdCd=11680` 과 `?name=강남구` 는 따로 기억된다. 화면은 항상 `lawdCd` 로 부른다.

저장소 규칙
- 주석은 한국어로 쓰고, 고친 자리에 이름표를 붙인다. 이 계획의 이름표는 `CDN-CACHE-1128` 이다. 주석에는 [왜], [어떻게]를 짧게 적는다.
- 열화 응답을 CDN 에 굳히지 않는다는 원칙이 이 저장소에 있다(`backend/routes/region.js` 109, 178행 주석의 `[[degraded-response-cached-at-edge]]`).
- 검사는 `node:test` 와 `node:assert/strict` 를 쓴다. 파일 첫 줄 근처에 `'use strict';`. 화면 코드를 글자로 읽는 검사는 `backend/testSupport/readFrontend.js` 의 `readIndexHtml()` 를 쓴다.
- 화면 문구는 해요체이고 문장 속 화살표와 줄표 나열을 쓰지 않으며 내부 용어(KAPT, MOLIT, 캐시, 세션)를 쓰지 않는다. 4단계의 새 문구는 이 규칙을 지킨다.
- Windows 에서 heredoc 으로 파일을 만들지 않는다. 편집 도구로 고친다.
- `frontend/js` 의 스크립트를 module 이나 defer 로 바꾸지 않는다. `frontend/index.html` 에 새 인라인 `<script>` 묶음을 만들지 않는다(느린 정규식 기준선 검사가 묶음 번호로 세어 번호가 밀린다). 이 계획은 4단계에서 문자열 하나만 바꾼다.

## 쓸 명령

| 목적 | 명령 | 성공했을 때 |
|---|---|---|
| 검사 하나 | `cd backend` 뒤 PowerShell 에서 `$env:TZ='UTC'; node --test test/<파일>.test.js` (Git Bash 면 `TZ=UTC node --test test/<파일>.test.js`) | `ℹ fail 0` |
| 전체 검증 | 저장소 루트에서 `npm run verify` (린트, 느린 정규식 기준선, 보안 회귀, backend 검사 약 1,370개) | exit 0, 끝에 `ℹ fail 0` |

전체 검증은 무겁다. 한 번에 하나만 돌리고 겹쳐 돌리지 않는다.

## 범위

고쳐도 되는 파일
- `backend/routes/region.js` (헬퍼 하나와 `/dashboard` 핸들러)
- `backend/routes/visits.js`
- `frontend/index.html` (6548행의 `'실시간'` 한 곳만)
- `backend/test/cdn-cache-219.test.js` (새로 만든다)
- `plans/README.md` (219 줄의 상태만)

고치면 안 되는 것
- `backend/routes/regionPage.js` : 자기 응답 헤더를 따로 정한다. 이미 맞다.
- `backend/test/visits-live.test.js` : 그대로 통과해야 한다(아래 3단계 설명). 고쳐야 통과한다면 멈춤 조건이다.
- `buildDashboard` 의 서버 기억과 Redis 기억 시간(6시간, 열화 5분).
- 방문 수를 세는 쪽(`backend/routes/attribution.js`)과 화면의 5분 폴링 간격.
- `vercel.json`(첫 두 route 를 포함해 건드리지 않는다).
- 계산식(LTV 세 곳)과 화면의 다른 문구.
- 배포, 운영 DB 쓰기, 브랜치 병합(운영자 몫이다). 운영 주소로 요청을 보내지 않는다.
- `.env` 로 시작하는 파일은 읽지도 않는다.

## Git 작업 방식

- 브랜치: `advisor/219-region-visits-cdn-cache`
- 커밋 제목 형식(이 저장소의 실제 예: `perf(alias): 별칭 대응표를 첫 쪽 뒤 4쪽씩 병렬로 읽기(결과 맵은 종전과 같음), 계획 213 배포 뒤 실측 기록 (Sprint 1128-plan213)`): `perf(cache): 지역 요약과 방문 수 응답의 CDN 기억을 늘림 (Sprint 1128-plan219)`. 본문에 `[근본 원인]`, `[Fix 내용]`, `[회귀 위험]` 세 줄을 적는다.
- 푸시하지 않는다. 운영 배포는 운영자가 "배포해"라고 할 때만 한다.

## 단계

### 1단계: 지역 요약 응답에 캐시 헤더를 붙인다

`backend/routes/region.js` 의 `router.get('/dashboard', ...)` 바로 위(264행 다음 빈 줄 아래)에 도우미를 더하고, 핸들러 마지막 줄 `res.json(await buildDashboard(region));` 을 바꾼다.

```js
// CDN-CACHE-1128 (plans/219): 정상 요약은 CDN 이 6시간 기억하고(재검증 24시간) 함수 호출을 줄인다.
//   [왜] 이 응답은 헤더가 없어 열 때마다 함수가 돌았다. 서버 렌더 지역 페이지(regionPage.js)는 이미 같은 값을 쓴다.
//   [어떻게] 예외로 빠진 칸(partial)이 있거나 다섯 칸이 모두 비었으면 CDN 에 굳히지 않는다([[degraded-response-cached-at-edge]]).
//   그 응답은 buildDashboard 가 이 인스턴스에서 5분만 기억하므로 DB 와 외부 조회가 몰리지 않는다.
function dashboardCacheControl(p) {
  const partial = !p || (Array.isArray(p.partial) && p.partial.length > 0);
  const empty = !p || [p.priceIndex, p.txTrend, p.unsold, p.netMigration, p.regulation].every((v) => !v);
  return (partial || empty)
    ? 'no-store'
    : 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400';
}

router.get('/dashboard', async (req, res) => {
  const region = resolveRegion({ lawdCd: req.query.lawdCd, name: req.query.name });
  if (!region) {
    return res.status(400).json({ error: '지역을 찾을 수 없어요. lawdCd(권장) 또는 정확한 지역명을 지정해주세요.' });
  }
  const payload = await buildDashboard(region);
  res.set('Cache-Control', dashboardCacheControl(payload));
  res.json(payload);
});
```

파일 끝의 내보내기 줄(`module.exports.menuEntryForLawd = menuEntryForLawd;`) 아래에 테스트용 내보내기를 더한다.

```js
module.exports._dashboardCacheControl = dashboardCacheControl; // 테스트용
```

400 응답(지역을 못 찾음)에는 헤더를 붙이지 않는다. 그대로 둔다.

확인: `cd backend` 뒤 `node -e "const r=require('./routes/region');console.log(r._dashboardCacheControl({priceIndex:null,txTrend:null,unsold:null,netMigration:null,regulation:{status:'x'}}), '|', r._dashboardCacheControl({regulation:{status:'x'},partial:['unsold']}))"` → `public, max-age=0, s-maxage=21600, stale-while-revalidate=86400 | no-store` 한 줄이 나온다(앞에 로그 줄이 섞여도 이 줄이 있으면 된다).

### 2단계: 방문 수 응답의 기억을 늘린다

`backend/routes/visits.js` 를 두 군데 고친다.

가. 첫머리 설명 주석 7-8행을 아래로 바꾼다.

```js
 * [비용] 새 표·Redis 없음. 인덱스 idx_visit_attr_event(event, created_at desc) 위의 head count.
 *   CDN-CACHE-1128 (plans/219): 오늘과 누적이 모두 있는 정상 응답은 서버 5분 + CDN 5분(자정을 넘기지 않음) 기억하고,
 *   누적 건수는 서버에서 30분 따로 기억한다. 5분마다 DB 에 가는 조회는 오늘 건수 한 번뿐이다.
```

나. 19행의 `const KEY = ...` 줄부터 62행의 `});`(라우터 핸들러 끝)까지를 아래 전체로 바꾼다. `kstDayStart` 함수(21-27행)는 그 사이에 있으니 그대로 다시 적는다. 62행 다음의 `module.exports = router;` 줄과 `module.exports._kstDayStart = kstDayStart;` 줄은 그대로 두고, 그 아래에 `_edgeSeconds` 내보내기를 더한다(다 쓰고 나서 아래 "내보내기" 참고).

```js
const KEY = 'visits:today:v2'; // v2: 누적(total·since) 추가 2026-10-21
// CDN-CACHE-1128 (plans/219): 오늘과 누적이 모두 있으면 5분, 누적은 따로 30분, 일부만 있으면 종전처럼 60초.
//   [왜] 방문 수는 몇 분 늦어도 되는 숫자인데 60초마다 DB 에 정확 건수 조회 두 번이 갔다.
//   [어떻게] 누적(visits:total:v1)을 따로 기억해 5분마다는 오늘 건수만 읽는다. 기억된 누적이 오늘보다 작아지면(늦게 갱신된 경우) 다시 읽는다.
//   열화(누적을 못 읽음)는 짧게만 기억한다([[degraded-response-cached-at-edge]]).
const KEY_TOTAL = 'visits:total:v1';
const BODY_TTL = 300;     // 정상 응답을 서버와 CDN 이 기억하는 초
const TOTAL_TTL = 1800;   // 누적 건수만 따로 기억하는 초
const DEGRADED_TTL = 60;  // 누적을 못 읽은 응답을 기억하는 초(종전 값)

/ 지금 시각의 KST 날짜('YYYY-MM-DD')와 그날 0시의 UTC ISO */
function kstDayStart(nowMs) {
  const k = new Date(nowMs + 9 * 3600 * 1000);
  const day = k.toISOString().slice(0, 10);
  const startIso = new Date(Date.parse(`${day}T00:00:00Z`) - 9 * 3600 * 1000).toISOString();
  return { day, startIso };
}

/ CDN 이 어제 숫자를 오늘로 주지 않도록 KST 자정까지 남은 초 안으로 자른다(최소 1초). */
function edgeSeconds(nowMs, maxSec) {
  const dayMs = 86400000;
  const passed = (nowMs + 9 * 3600 * 1000) % dayMs;
  const left = Math.floor((dayMs - passed) / 1000);
  return Math.max(1, Math.min(maxSec, left));
}

function cacheControl(body, nowMs) {
  const full = body.today != null && body.total != null;
  return `public, max-age=30, s-maxage=${full ? edgeSeconds(nowMs, BODY_TTL) : DEGRADED_TTL}`;
}

const TOTAL_SINCE = '2026-10-20'; // 운영 도메인 daily_visit 첫 기록(2026-10-20 23:43 KST)

// SITE-LIVE-TOTAL-2026-10-21: 누적 — daily_visit 은 2026-10-20 부터 쌓였다(그 전 first_load 는 탭 세션 기준이라 섞지 않는다)
async function countTotal(admin) {
  try {
    const a = await admin.from('visit_attribution').select('id', { count: 'exact', head: true }).eq('event', 'daily_visit');
    return (a && !a.error && Number.isFinite(a.count)) ? a.count : null;
  } catch (_) { return null; }
}

router.get('/today', async (req, res) => {
  const nowMs = Date.now();
  const { day, startIso } = kstDayStart(nowMs);
  const hit = cache.get(KEY);
  if (hit && hit.day === day) {
    res.set('Cache-Control', cacheControl(hit, nowMs));
    return res.json(hit);
  }
  let today = null, total = null;
  const admin = getSupabaseAdmin();
  if (admin) {
    try {
      const cachedTotal = cache.get(KEY_TOTAL);
      let fetched = false; // 이번 요청에서 누적을 DB 에서 새로 읽었는가
      const todayP = admin.from('visit_attribution').select('id', { count: 'exact', head: true }).eq('event', 'daily_visit').gte('created_at', startIso);
      const totalP = Number.isFinite(cachedTotal) ? Promise.resolve(cachedTotal) : (fetched = true, countTotal(admin));
      const [t, totalNow] = await Promise.all([todayP, totalP]);
      if (t.error) throw new Error(t.error.message);
      today = Number.isFinite(t.count) ? t.count : null;
      total = totalNow;
      if (total !== null && today !== null && total < today && !fetched) { total = await countTotal(admin); fetched = true; }
      if (fetched && total !== null) cache.set(KEY_TOTAL, total, TOTAL_TTL);
    } catch (e) {
      logger.warn({ err: e.message }, 'visits/today 조회 실패 — today:null');
    }
  }
  const body = { day, today, total, since: TOTAL_SINCE };
  if (today != null) {
    cache.set(KEY, body, body.total != null ? BODY_TTL : DEGRADED_TTL);
    res.set('Cache-Control', cacheControl(body, nowMs));
  } else {
    res.set('Cache-Control', 'no-store');
  }
  return res.json(body);
});
```

내보내기: 파일 맨 끝 `module.exports._kstDayStart = kstDayStart;` 아래에 한 줄을 더한다.

```js
module.exports._edgeSeconds = edgeSeconds; // 테스트용
```

고친 뒤 `grep -n "const TOTAL_SINCE" backend/routes/visits.js` 가 한 줄만 나와야 한다(중복 선언 방지). `kstDayStart` 함수도 한 번만 있어야 한다.

확인: `cd backend` 뒤 `node -e "const v=require('./routes/visits');console.log(v._edgeSeconds(Date.parse('2026-11-28T03:00:00Z'),300), v._edgeSeconds(Date.parse('2026-11-28T14:59:59Z'),300))"` → `300 1` 이 나온다(로그 줄이 섞여도 이 줄이 있으면 된다).

### 3단계: 기존 방문 검사가 그대로 통과하는지 본다

`cd backend` 뒤 `$env:TZ='UTC'; node --test test/visits-live.test.js`.

이 검사의 두 번째 시험은 가짜 DB 가 누적 조회에 숫자를 주지 않아 "누적을 못 읽은" 경로를 지난다. 그래서 `public, max-age=30, s-maxage=60` 과 `no-store` 단언이 새 코드에서도 그대로 맞는다. 이 검사 파일은 고치지 않는다.

확인: `ℹ fail 0`. 실패하면 멈춤 조건이다.

### 4단계: 데이터 상태 창의 "실시간" 글자를 사실에 맞게 바꾼다

`frontend/index.html` 6548행의 `'실시간', false);` 에서 `'실시간'` 만 `'몇 분 간격'` 으로 바꾼다. 6546-6547행과 나머지는 그대로 둔다.

```js
    '몇 분 간격', false);
```

이유: 이 행의 오늘 방문 숫자는 이제 서버와 CDN 을 거쳐 최대 10분쯤 늦게 올 수 있다(서버 기억 5분 뒤에 CDN 이 5분 더 잡는 경우). "지금 보는 사람"은 여전히 실시간이지만 한 행에 두 숫자가 같이 있어서 "실시간"이라고 쓰면 오늘 숫자가 틀리게 읽힌다. 새 문구는 해요체 문장이 아니라 상태 라벨이고 내부 용어가 없다.

확인: `grep -n "'실시간', false" frontend/index.html` → 결과 없음. `grep -n "'몇 분 간격', false" frontend/index.html` → 6548행 한 줄.

### 5단계: 회귀 검사를 쓴다

새 파일 `backend/test/cdn-cache-219.test.js` 를 아래 내용 그대로 만든다. 이 내용은 2026-11-28 에 1, 2, 4단계의 코드를 임시 복사본에 적용해 돌려 4단계 문구 시험을 뺀 10개가 통과하는 것을 확인했다(저장소 파일은 건드리지 않았다). 마지막 시험(화면 문구)은 4단계를 해야 통과한다.

```js
/
 * backend/test/cdn-cache-219.test.js — plans/219: 지역 요약과 방문 수 응답의 CDN 기억.
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readIndexHtml } = require('../testSupport/readFrontend');

const OK_DASH = 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400';
const mockRes = () => ({ headers: {}, code: 200, body: null, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });

// ── 지역 요약 ──
function dashHandler() {
  const router = require('../routes/region');
  return router.stack.find((l) => l.route && l.route.path === '/dashboard').route.stack.at(-1).handle;
}
const DASH_KEY = 'region:dash:v3:11680';
const seed = (extra) => require('../cache').set(DASH_KEY, {
  region: { lawdCd: '11680', name: '강남구' },
  priceIndex: { months: [{ ym: '202610', sale: 100, jeonse: 100 }] }, txTrend: null, unsold: null, netMigration: null,
  regulation: { status: '고시된 규제지역 목록에 없음', basis: null }, generatedAt: '2026-11-28T00:00:00.000Z', ...extra,
}, 300);

test('dashboard: 정상 응답은 CDN 에 6시간 기억시킨다(재검증 24시간)', async () => {
  try {
    seed({});
    const res = mockRes(); await dashHandler()({ query: { lawdCd: '11680' } }, res);
    assert.equal(res.headers['Cache-Control'], OK_DASH);
    assert.equal(res.body.region.lawdCd, '11680');
  } finally { require('../cache').del(DASH_KEY); }
});

test('dashboard: partial 이 있으면 no-store (열화 응답을 CDN 에 굳히지 않는다)', async () => {
  try {
    seed({ partial: ['unsold'] });
    const res = mockRes(); await dashHandler()({ query: { lawdCd: '11680' } }, res);
    assert.equal(res.headers['Cache-Control'], 'no-store');
  } finally { require('../cache').del(DASH_KEY); }
});

test('dashboard: 다섯 칸이 모두 비면 no-store', () => {
  const { _dashboardCacheControl: f } = require('../routes/region');
  assert.equal(f({ priceIndex: null, txTrend: null, unsold: null, netMigration: null, regulation: null }), 'no-store');
  assert.equal(f(null), 'no-store');
  assert.equal(f({ priceIndex: null, txTrend: null, unsold: null, netMigration: null, regulation: { status: 'x' }, partial: [] }), OK_DASH, '빈 partial 배열은 정상');
});

test('dashboard: 지역을 못 찾으면 400 이고 캐시 헤더를 붙이지 않는다', async () => {
  const res = mockRes(); await dashHandler()({ query: { lawdCd: 'zzzzz' } }, res);
  assert.equal(res.code, 400);
  assert.equal(res.headers['Cache-Control'], undefined);
});

// ── 방문 수 ──
const NOW = Date.parse('2026-11-28T03:00:00Z'); // KST 12:00, 자정까지 12시간 남음
function visitsHandler() {
  delete require.cache[require.resolve('../routes/visits')];
  const router = require('../routes/visits');
  return router.stack.find((l) => l.route && l.route.path === '/today').route.stack.at(-1).handle;
}
// 두 조회 모두 from().select().eq() 로 가고, 오늘 쪽만 .gte() 가 더 붙는다. eq 횟수에서 gte 횟수를 빼면 누적 조회 횟수다.
function fakeAdmin(counts) {
  const stat = { eq: 0, today: 0, get total() { return this.eq - this.today; } };
  return { stat, from() {
    const q = { select() { return q; },
      eq() { stat.eq++; const p = Promise.resolve({ count: counts.total(), error: counts.totalError || null });
        p.gte = () => { stat.today++; return Promise.resolve({ count: counts.today(), error: null }); };
        return p; } };
    return q; } };
}
async function withVisits(admin, fn) {
  const dbc = require('../db/client'), cache = require('../cache');
  const origAdmin = dbc.getSupabaseAdmin, origNow = Date.now;
  const clear = () => { cache.del('visits:today:v2'); cache.del('visits:total:v1'); };
  try { clear(); dbc.getSupabaseAdmin = () => admin; Date.now = () => NOW; await fn(cache); }
  finally { dbc.getSupabaseAdmin = origAdmin; Date.now = origNow; clear(); }
}

test('visits: 오늘과 누적이 모두 있으면 CDN 5분, 서버 기억 5분, 그 안에서는 DB 를 다시 부르지 않는다', async () => {
  const admin = fakeAdmin({ today: () => 17, total: () => 120 });
  await withVisits(admin, async () => {
    let res = mockRes(); await visitsHandler()({}, res);
    assert.deepEqual([res.body.today, res.body.total], [17, 120]);
    assert.equal(res.headers['Cache-Control'], 'public, max-age=30, s-maxage=300');
    assert.equal(admin.stat.today, 1); assert.equal(admin.stat.total, 1);
    res = mockRes(); await visitsHandler()({}, res);
    assert.equal(admin.stat.today, 1, '5분 안의 두 번째 요청은 DB 를 부르지 않는다');
    assert.equal(res.headers['Cache-Control'], 'public, max-age=30, s-maxage=300');
  });
});

test('visits: 누적 건수는 따로 30분 기억한다(오늘 건수만 다시 읽는다)', async () => {
  let t = 120; const admin = fakeAdmin({ today: () => 17, total: () => t });
  await withVisits(admin, async (cache) => {
    await visitsHandler()({}, mockRes());
    const first = admin.stat.total; assert.equal(first, 1);
    t = 999; cache.del('visits:today:v2'); // 5분이 지나 본문 기억만 끝난 상황
    const res = mockRes(); await visitsHandler()({}, res);
    assert.equal(admin.stat.total, first, '누적 조회는 늘지 않는다');
    assert.equal(res.body.total, 120, '기억된 누적을 쓴다');
    assert.equal(admin.stat.today, 2);
  });
});

test('visits: 기억된 누적이 오늘 건수보다 작아졌으면 누적을 다시 읽는다', async () => {
  let t = 100; const admin = fakeAdmin({ today: () => 150, total: () => t });
  await withVisits(admin, async (cache) => {
    cache.set('visits:total:v1', 100, 1800);
    t = 1000;
    const res = mockRes(); await visitsHandler()({}, res);
    assert.equal(res.body.today, 150);
    assert.equal(res.body.total, 1000, '오늘보다 작은 누적을 그대로 보이지 않는다');
  });
});

test('visits: 누적을 못 읽으면 60초만 기억하고 CDN 도 60초(종전과 같다)', async () => {
  const admin = fakeAdmin({ today: () => 17, total: () => null, totalError: { message: 'boom' } });
  await withVisits(admin, async (cache) => {
    const res = mockRes(); await visitsHandler()({}, res);
    assert.equal(res.body.today, 17); assert.equal(res.body.total, null);
    assert.equal(res.headers['Cache-Control'], 'public, max-age=30, s-maxage=60');
    assert.equal(cache.get('visits:total:v1'), undefined, '실패한 누적은 기억하지 않는다');
  });
});

test('visits: 오늘 건수를 못 읽으면 no-store (종전과 같다)', async () => {
  const admin = { from() { const q = { select() { return q; }, eq() { const p = Promise.resolve({ count: 5, error: null }); p.gte = () => Promise.resolve({ count: null, error: { message: 'boom' } }); return p; } }; return q; } };
  await withVisits(admin, async () => {
    const res = mockRes(); await visitsHandler()({}, res);
    assert.equal(res.body.today, null);
    assert.equal(res.headers['Cache-Control'], 'no-store');
  });
});

test('visits: CDN 기억은 KST 자정을 넘기지 않는다', () => {
  const { _edgeSeconds: e } = require('../routes/visits');
  assert.equal(e(Date.parse('2026-11-28T03:00:00Z'), 300), 300);
  assert.equal(e(Date.parse('2026-11-28T14:58:00Z'), 300), 120, '자정 2분 전');
  assert.equal(e(Date.parse('2026-11-28T14:59:59Z'), 300), 1, '자정 1초 전');
  assert.equal(e(Date.parse('2026-11-28T15:00:00Z'), 300), 300, '자정 정각은 새 하루');
});

test('화면: 방문 현황 행이 "실시간" 이라고 말하지 않고, 방문 수 갱신 간격은 5분 그대로', () => {
  const html = readIndexHtml();
  const i = html.indexOf("row('방문 현황'");
  assert.ok(i > 0);
  const block = html.slice(i, html.indexOf('false);', i) + 7);
  assert.ok(!block.includes('실시간'), block);
  assert.ok(block.includes('몇 분 간격'), block);
  assert.ok(html.includes("_loadVisitsToday(); }, 5 * 60 * 1000);"));
});
```

구조 본보기는 `backend/test/visits-live.test.js` 의 `handler()` 와 `mockRes()` 다. `Date.now` 와 `getSupabaseAdmin` 은 `finally` 에서 반드시 원래대로 돌린다(위 코드가 그렇게 한다).

확인: `cd backend` 뒤 `$env:TZ='UTC'; node --test test/cdn-cache-219.test.js` → `ℹ pass 10`, `ℹ fail 0`. (시험은 모두 10개다. 지역 요약 4개, 방문 수 5개, 화면 1개. 숫자가 다르면 코드가 위와 달리 옮겨진 것이니 멈춤 조건을 본다.)

### 6단계: 전체 검증

저장소 루트에서 `npm run verify`.

확인: exit 0, `ℹ fail 0`. 검사 수는 기준 커밋의 수에 새 시험 10개가 더해진 값이다(기준 수는 확인 불가이므로, 실패 0과 새 파일 10개 통과로 판단한다).

기존 검사가 실패하면 그 검사가 무엇을 단언하는지 읽는다. 방문 수나 지역 요약 응답 헤더를 글자로 지키던 검사라면 그것이 이 계획이 바꾸는 동작이다. 그 밖의 이유로 실패하면 멈춤 조건이다.

## 검사 계획

- 새 검사: `backend/test/cdn-cache-219.test.js` 10개(위 5단계). 지역 요약은 정상, 열화(partial), 빈 칸, 400 을, 방문 수는 5분 기억, 누적 30분 따로 기억, 낡은 누적 재조회, 누적 실패 때 60초, 오늘 실패 때 no-store, 자정 자르기를, 화면은 "실시간" 제거와 5분 폴링 유지를 지킨다.
- 기존 검사: `backend/test/visits-live.test.js` 는 고치지 않고 통과해야 한다(3단계).
- 확인: `npm run verify` 모두 통과.

## 끝났다고 볼 조건

모두 참이어야 한다.

- [ ] `npm run verify` 가 exit 0 이고 `ℹ fail 0`
- [ ] `backend/test/cdn-cache-219.test.js` 가 있고 10개가 통과한다
- [ ] `backend/test/visits-live.test.js` 가 고치지 않은 채 통과한다 (`git diff --stat -- backend/test/visits-live.test.js` 출력이 비어 있다)
- [ ] `grep -n "s-maxage=21600" backend/routes/region.js` 가 `/dashboard` 도우미의 한 줄을 보여 준다
- [ ] `grep -c "CDN-CACHE-1128" backend/routes/region.js backend/routes/visits.js` 가 두 파일 모두 1 이상이다
- [ ] `grep -n "'실시간', false" frontend/index.html` 결과 없음
- [ ] `git status --short` 에 범위 밖 파일이 없다 (`plans/README.md` 는 처음부터 수정 상태일 수 있으니 219 줄 말고는 손대지 않는다)
- [ ] `plans/README.md` 의 219 줄 상태를 고쳤다

## 멈춤 조건

아래에 해당하면 멈추고 보고한다.

- "지금 상태"의 발췌와 실제 코드가 다르다.
- 화면에 방문 수나 지역 요약이 "실시간"이라거나 몇 분 안에 바뀐다고 말하는 문구가 6548행 말고 더 있다(`grep -n "실시간" frontend/index.html frontend/js/*.js` 에서 방문, 오늘, 지금 보는 사람, 지역 요약과 같이 쓰인 곳). 이 계획은 6548행 한 곳만 고친다.
- 3단계에서 `visits-live.test.js` 가 실패한다.
- 6단계에서 방문 수나 지역 요약 헤더와 상관없는 기존 검사가 깨진다.
- `grep -rn "region/dashboard" frontend backend --include=*.js --include=*.html` 에서 `frontend/index.html` 의 지역 요약 창과 서버 렌더 지역 페이지 말고 다른 호출자가 새로 생겼다(그 호출자가 6시간 된 응답을 받아도 되는지 모른다).
- 고치려면 범위 밖 파일을 건드려야 한다.

## 뒤에 맡을 사람에게

- 운영자가 배포한 뒤 확인할 것(이 계획의 범위 밖). 지역 요약은 처음 한 번은 함수가 돌고 그 뒤 6시간은 CDN 이 답해야 한다. 방문 수는 5분이다. 응답 헤더로 보려면 `x-vercel-cache` 값이 두 번째 요청에서 `HIT` 인지 본다. 운영 주소는 확인에 필요한 만큼만 부른다. 호출 수 변화는 배포 전후 Vercel 의 함수 호출 수로 견준다(이 문서를 쓴 시점에는 확인 불가).
- 지역 요약의 통계가 갱신돼도 CDN 에서는 최대 6시간(재검증 중에는 24시간까지) 이전 값이 나갈 수 있다. 서버 기억과 Redis 도 6시간이라 최악은 두 단이 겹쳐 약 12시간이다. 화면은 만든 날짜만 보이므로(`frontend/index.html:15661`) 사실과 어긋나지 않는다. 긴급히 바로 반영해야 하는 값이 이 응답에 들어가면(예: 규제 지역 변경 당일) 이 값을 줄여야 한다. 규제 목록은 6칸 중 하나(`regulation`)라 이 응답에 실려 있다.
- 방문 수는 이제 서버와 CDN 을 거쳐 최대 10분쯤 늦을 수 있다(서버 기억이 끝나기 직전에 만들어진 응답을 CDN 이 다시 5분 잡는 경우). 데이터 상태 창의 라벨을 "몇 분 간격"으로 바꾼 이유다. 방문 배지의 "지금 N명 보는 중"은 Presence 라 영향이 없다.
- `visits:total:v1` 은 누적을 인스턴스 메모리에만 30분 둔다. Vercel 인스턴스가 여럿이면 인스턴스마다 한 번씩 누적을 읽는다. Redis 로 공유하지 않은 것은 새 Redis 사용을 만들지 않으려는 판단이다(`backend/routes/visits.js` 첫머리 "새 표·Redis 없음" 원칙).
- 새 인스턴스는 메모리가 비어 있어 처음 요청에서 오늘과 누적을 모두 읽는다. 절약은 CDN 적중과 인스턴스 재사용에서 나온다.
- 배포 뒤 운영 실측으로 "화면이 말하는 기간 = 실제 집계"를 확인하라는 저장소 규칙(`CLAUDE.md` 금지 사항)이 있다. 이 계획은 숫자의 의미를 바꾸지 않고 갱신 간격만 늘리므로 의미 확인은 방문 배지가 오늘 숫자를 5분 안팎 간격으로 보이는지 보는 정도면 된다.
- 지역 메뉴(`/api/region/menu`)와 서버 렌더 지역 페이지는 이미 CDN 이 길게 기억한다. 이 계획에서 건드리지 않았다.
