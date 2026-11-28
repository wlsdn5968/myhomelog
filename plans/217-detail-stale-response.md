# Plan 217: 단지 상세를 연 뒤 다른 단지를 열거나 닫으면, 늦게 온 이전 응답이 새 화면을 덮지 않게 한다

> 실행자에게: 이 계획을 순서대로 따른다. 단계마다 확인 명령을 돌려 기대 결과가 나온 뒤에 다음 단계로 간다.
> "멈춤 조건"에 해당하면 스스로 고치려 하지 말고 멈추고 보고한다. 끝나도 `plans/README.md` 는 고치지 않는다(표는 계획을 맡긴 쪽이 관리한다). 끝났다는 사실은 보고에 적는다.
>
> 먼저 할 일(변경 확인): `git diff --stat 759d0ef..HEAD -- frontend/index.html`
> 바뀐 것이 있으면 아래 "지금 상태"의 발췌와 실제 코드를 견준다. 다르면 멈춤 조건이다. 다음 줄도 돌려서 빈 결과인지 본다: `grep -n "_detailSeq" frontend/index.html frontend/js/*.js` (결과가 있으면 다른 계획이 먼저 손댄 것이니 멈춤 조건이다).

## 상태

- 우선순위: P2
- 작업량: M
- 위험: MED (화면 로직. 상세를 여는 모든 길이 지나는 함수들을 고친다)
- 선행 계획: 없음. `frontend/index.html` 을 고치는 다른 계획과 동시에 하지 않는다.
- 범주: bug
- 기준: 커밋 `759d0ef`, 2026-11-28

## 왜 필요한가

단지 상세를 열면 `openAptDetail` 이 거래, 단지 정보, 별칭 거래를 차례로 기다린 뒤 마지막에 확인 없이 `showDetail` 을 부른다. 기다리는 동안 사용자가 다른 단지를 누르거나 모달을 닫아도 먼저 보낸 요청이 나중에 끝나면 `showDetail` 이 다시 불려서, 닫은 모달이 저절로 다시 열리거나 방금 연 단지 B 화면이 먼저 누른 단지 A 로 바뀐다. 거래 조회는 한 번 실패하면 재시도까지 최대 20초(10초 두 번)까지 걸려서 이 틈이 실제로 길다. `showDetail` 뒤에 붙는 가격 시그널(`loadAnalysis`, 시간 제한 20초), 단지 기본정보(`loadFacility`), 건축물대장(`_loadBuildingRegister`)도 "아직 같은 단지인가"를 보지 않고 탭을 덮어쓴다. 그러면 B 단지 화면에 A 단지의 가격 시그널이나 기본정보가 남는다. 화면은 단지 하나의 숫자를 사실처럼 보여 주는 서비스라서 다른 단지의 값이 섞여 보이는 것이 가장 나쁜 실패다. 이 계획이 끝나면 늦게 온 응답은 조용히 버려지고, 마지막으로 연 단지 화면만 남는다.

## 지금 상태

- `frontend/index.html` : 화면 본체. 아래 함수가 모두 이 파일 안에 있다.
- `backend/testSupport/readFrontend.js` : 화면 코드를 글자로 읽는 검사 도우미(`readIndexHtml()`).
- `backend/test/push-empty-1127.test.js` : 화면 함수를 잘라 `new Function` 의 `with(env)` 로 가짜 환경에서 실행하는 기존 검사. 이 계획의 새 검사가 본뜬다.

상세로 가는 길(`rg` 로 센 호출처, 2026-11-28). 상세는 `openAptDetail` 로 열리는 길이 많다: 검색 결과 클릭(`frontend/index.html:15036`), 지도 마커(`15066`, `15072`), `_openProp`(`8868`), `showDetailById`(`8888`), 공유 링크(`10517`), 관심 단지(`11392`), 보고서(`6008`). `showDetail` 을 직접 부르는 곳은 코드 줄 기준 7곳이다(`8867`, `8869`, `8889`, `10503`, `10504`, `11394`, `15261`).

`frontend/index.html:4486`

```js
let currentDetail=null; // 현재 열린 상세 단지
```

`currentDetail` 을 바꾸는 곳은 두 곳뿐이다. `showDetail` 안의 `currentDetail=p;`(`9854`)와 `cDM` 안의 `currentDetail=null`(`10188`). (2026-11-28 `grep -n "currentDetail *=[^=]" frontend/index.html frontend/js/*.js` 로 확인.)

`frontend/index.html:15085-15089` (`openAptDetail` 의 첫머리. 모달과 불투명 로딩 덮개를 먼저 띄운다)

```js
async function openAptDetail(r) {
  // INSTANT-MODAL-2026-07-11 (Sprint HHHH, 운영자 신고 재현 "클릭 0초 무변화 → 3초 뒤 모달"):
  //   클릭 즉시 모달 셸 + 불투명 로딩 커버를 띄우고, 데이터 도착 후 showDetail 재렌더 완료 시 커버 제거.
  //   커버가 불투명(--bg-base)이라 직전 단지 잔상도 안 보임. 기존 toast 는 보조 신호로 유지.
  try {
```

`frontend/index.html:15132-15139` (거래를 기다린다. 첫 번째 await)

```js
    let t = await fetch(url, { signal: AbortSignal.timeout(10000) }).then(rs => rs.ok ? rs.json() : null).catch(() => null);
    if (!t) {
      t = await fetch(url, { signal: AbortSignal.timeout(10000) }).then(rs => rs.ok ? rs.json() : null).catch(() => null);
      if (!t) _txFetchFailed = true;
    }
    if (t?.items?.length) {
      txHistory = t.items.slice(0, 30);
    }
```

`frontend/index.html:15154-15158` (단지 정보를 기다린다. 두 번째 await. 바로 위 15145 줄이 `try {` 이다)

```js
      const _fr = await fetch(`${CFG.api}/search/facility?aptName=${encodeURIComponent(r.aptName)}&sigungu=${encodeURIComponent(r.sigungu||'')}&umdNm=${encodeURIComponent(r.umdNm||'')}${_aptSeqQs}${_lawdCdQs}&mode=basic`,
        { signal: AbortSignal.timeout(10000) }
      ).then(rs => rs.ok ? rs.json() : null).catch(() => null);
      if (_fr) _facilityRes = _fr;
    } catch(_){}
```

`frontend/index.html:15163-15169` (별칭 거래를 기다린다. 세 번째 await. 거래가 0건인 공식 단지만)

```js
    if (!txHistory.length && r.source === 'master' && r.sigungu && r.umdNm) {
      const fac = _facilityRes;
      const alts = fac?.altCandidates || [];
      const usedAliases = [];
      // 모든 alias 의 거래 병렬 fetch (top 5개 안전 한도)
      // Sprint MM (2026-05-17): alias 거래 fetch 에도 sigungu/umdNm 전달 (다른 동 환각 차단)
      const altResults = await Promise.all(alts.slice(0, 5).map(alt =>
```

`frontend/index.html:15215-15223` (기다림이 모두 끝나는 자리와 p 를 만드는 자리)

```js
  } catch (_) {}

  // PRICE-CANON-2026-07-22 (Sprint MMMMMM, VVVVV 보류분 종결):
  //   추천 마커로 열면 목록 카드(대표평형 6개월 평균, r.avgPrice)와 상세 헤더(전 평형 최근 평균 재계산)가
  //   같은 단지를 다른 가격으로 표시해 "다른 집" 오인 유발. score 보존(VVVVV)과 동일 원칙 —
  //   추천 컨텍스트(r._priceBasis 세팅됨)면 목록과 동일한 가격·기준을 보존, 전 평형 재계산은
  //   추천값 없는 검색·인기 경로에만. txHistory(거래 리스트·차트·평형별 평균)는 양쪽 모두 그대로.
  const _fromRec = !!(r._priceBasis && Number(r.avgPrice) > 0);
  const p = {
```

`frontend/index.html:15260-15264` (확인 없이 상세를 그리고 덮개를 걷는다)

```js
  // Phase 4 (2026-04-26): alias 토스트 제거 — 사용자 혼란 차단. 거래 자체만 표시.
  if (typeof showDetail === 'function') showDetail(p);
  else { toast('단지 상세 화면을 열 수 없어요'); try { cDM(); } catch(_) {} }
  // INSTANT-MODAL (Sprint HHHH): showDetail 재렌더 완료 후 로딩 커버 제거
  try { const _ld = document.getElementById('dmLoading'); if (_ld) _ld.style.display = 'none'; } catch(_) {}
```

로딩 덮개 `#dmLoading` 을 숨기는 곳은 이 한 곳(`15264`)뿐이다(`grep -n dmLoading frontend/index.html` 로 확인). 그래서 늦은 응답을 버리기만 하면, 닫은 모달이나 다른 단지 화면 위에 덮개가 영원히 남을 수 있다. 4단계와 5단계가 이것을 막는다.

`frontend/index.html:9157-9158`, `9854`, `9867` (`showDetail`. 상세를 그리고 뒤 로더 셋을 부른다)

```js
function showDetail(p){
  if(!p)return;
```

```js
  currentDetail=p;
```

```js
  loadAnalysis(p);_lazyAmenities(p);loadFacility(p);
```

`frontend/index.html:10188` (`cDM`. 모달을 닫는다)

```js
function cDM(){document.getElementById('DM').classList.remove('open');currentDetail=null;
```

`frontend/index.html:10585-10597` (`loadAnalysis`. 확인이 없다)

```js
async function loadAnalysis(p){
  const lawdCd=p.lawdCd||p.txHistory?.[0]?.lawdCd||'';
  const _sqm=Number(p._repSqm)||0; // Plan 196: 대표 평형(㎡), 없으면 전체 분포
  try{
    // CROSS-REGION-FIX-2026-06-03: sigungu/umdNm 전달 → 가격시그널 표본을 실거래가 탭과 동일 동 스코프 (동명 단지 과합산 차단)
    const url=`${CFG.api}/analysis?aptName=${encodeURIComponent(p.aptName)}&area=${encodeURIComponent(p.area||'')}&price=${p.avgPrice||0}${lawdCd?'&lawdCd='+lawdCd:''}${p.sigungu?'&sigungu='+encodeURIComponent(p.sigungu):''}${p.umdNm?'&umdNm='+encodeURIComponent(p.umdNm):''}${_sqm>0?'&exclArea='+Math.round(_sqm):''}`;
    const r=await fetch(url,{signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw new Error('fail');
    renderAnalysis(await r.json(),p);
  }catch{
    renderAnalysisFallback(p);
  }
}
```

`renderAnalysis`(`10817`)와 `renderAnalysisFallback`(`10826`)은 둘 다 `document.getElementById('t4').innerHTML` 을 통째로 바꾼다.

`frontend/index.html:9883-9889` (`loadFacility`. 단지 정보가 없을 때만 기다린다)

```js
    let r = p._facilityRes || null;
    if (!r) {
      const params = new URLSearchParams({ aptName: p.aptName||'', sigungu, umdNm, mode: 'basic' });
      // STAB-A P1#11 (2026-05-03): timeout 8초 — facilityBox 무한 로딩 차단
      r = await fetch(`${CFG.api}/search/facility?${params}`, { signal: AbortSignal.timeout(8000) }).then(r=>r.json()).catch(()=>null);
    }
    if(!r) { fbox.style.display='none'; if(abox)abox.style.display='none'; _loadFacilitySchools(p); return; }
```

`frontend/index.html:9559-9567`, `9596-9599` (`_loadBuildingRegister`. `showDetail` 안에 선언된 함수라 바깥 `p` 를 그대로 쓴다. 9620 줄이 40밀리초 뒤에 부른다)

```js
  const _loadBuildingRegister = async (lawdCd, sigungu, umdNm, aptName) => {
    if (!document.getElementById('t6brBox') || !lawdCd || !aptName) return;
    try {
      const qs = `lawdCd=${encodeURIComponent(lawdCd)}&sigungu=${encodeURIComponent(sigungu||'')}&umd=${encodeURIComponent(umdNm||'')}&apt=${encodeURIComponent(aptName)}`;
      const r = await fetch(`/api/properties/building-register?${qs}`, { signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => ({}));
      const t = j && j.title;
      const el = document.getElementById('t6brBox');
      if (!el) return;
```

```js
    } catch (e) {
      const el = document.getElementById('t6brBox');
      if (el) el.innerHTML = `<div class="ibox y" style="line-height:1.6">이 단지는 상세 기본정보가 없어요.<br><span style="font-size:12px;color:var(--t3)"><b>실거래가·가격 시그널 탭은 정상</b>이에요.</span></div>`;
    }
```

본보기(이미 확인이 있는 곳). 같은 방식을 따른다.

`frontend/index.html:9968` (`_loadFacilitySchools`)

```js
    if (currentDetail && currentDetail.aptName !== p.aptName) return; // 다른 단지로 이동 — 폐기
```

`frontend/index.html:9103` (`_pcLoad`)

```js
    if(!window._curTrendLong||window._curTrendLong.key!==key)return; // 그 사이 다른 단지를 열었다
```

이 계획의 확인 방식은 두 가지다.
- 상세를 여는 쪽(`openAptDetail`): 시작할 때 번호를 올리고, 기다린 뒤마다 번호가 그대로인지 본다. 이름 비교로는 부족하다. 같은 단지를 닫았다가 다시 열면 이름이 같아서 이전 응답이 새 화면을 덮을 수 있다.
- `showDetail` 이 부르는 로더: 응답이 오면 `currentDetail !== p` 인지 본다. `showDetail` 은 자기가 받은 객체 `p` 를 `currentDetail` 로 두므로, 같은 객체인지 비교하면 "이 로더를 부른 그 화면이 아직 떠 있는가"가 정확히 나온다.

저장소 규칙과 기존 검사가 거는 제약(이 계획의 편집이 어기면 안 된다)
- 새 전역 이름 `_detailSeq` 는 본체 안에서만 쓴다. `frontend/js/*.js` 에서 쓰지 않으므로 `eslint.config.mjs` 의 전역 묶음은 고치지 않는다.
- `index.html` 에 새 인라인 `<script>` 묶음을 만들지 않는다(느린 정규식 기준선 검사가 묶음 번호로 센다). 4486 줄 옆 기존 줄에만 더한다.
- `frontend/js` 스크립트를 `module` 이나 `defer` 로 바꾸지 않는다. 이 계획은 건드리지 않는다.
- `backend/test/detail-gate-1105.test.js` 는 `showDetail(` 직접 호출을 주석 줄(`//` 로 시작하는 줄)을 뺀 코드에서 센다. 7이어야 한다. 새 코드 줄에 `showDetail(` 을 쓰지 않는다. 줄 끝 주석에도 쓰지 않는다(그 줄은 주석 줄로 치지 않는다). 설명 주석은 `//` 로 시작하는 줄로 따로 쓰고 거기에는 `showDetail` 을 써도 된다.
- `backend/test/audit-full-1115.test.js` 는 `loadAnalysis(p);_lazyAmenities(p);loadFacility(p);` 한 줄을 글자 그대로 찾는다. 이 줄(`9867`)을 바꾸지 않는다.
- `backend/test/percentile-rep-area-196.test.js` 는 `async function loadAnalysis(p){` 부터 처음 나오는 `\n}`(줄 맨 앞의 `}`)까지 안에 `&exclArea=` 가 있는지 본다. `loadAnalysis` 안에 줄 맨 앞 `}` 를 새로 만들지 않는다(들여쓰기를 지킨다).
- 화면 문구는 이 계획에서 바꾸지 않는다. 주석은 한국어로 쓰고 이름표를 붙인다. 이 계획의 이름표는 `DETAIL-STALE-1128` 이다.
- 계산식(LTV 세 곳), 백엔드, `frontend/js/*.js` 는 건드리지 않는다.
- Windows 에서 heredoc 으로 파일을 고치지 않는다. 편집 도구로 고친다. 정규식이나 `\n` 이 든 문자열을 셸로 바꾸지 않는다.
- `.env` 로 시작하는 파일은 읽지도 않는다. 운영 주소로 요청하지 않는다.

## 쓸 명령

| 목적 | 명령 | 성공했을 때 |
|---|---|---|
| 검사 하나 | `cd backend` 뒤 PowerShell 에서 `$env:TZ='UTC'; node --test test/<파일>.test.js` (Git Bash 면 `TZ=UTC node --test test/<파일>.test.js`) | `ℹ fail 0` |
| 전체 검증 | 작업 폴더 루트에서 `npm run verify` (린트, 느린 정규식 기준선, 보안 회귀, backend 검사 약 1,370개) | exit 0, 끝에 `ℹ fail 0` |

전체 검증은 무겁다. 한 번에 하나만 돌리고 겹쳐 돌리지 않는다. 시작 전에 한 번 돌려서 끝 줄의 `ℹ tests` 값을 적어 둔다(정확한 숫자는 이 계획을 쓸 때 확인 불가).

## 범위

고쳐도 되는 파일
- `frontend/index.html`
- `backend/test/detail-stale-1128.test.js` (새로 만든다)

고치면 안 되는 것
- `frontend/js/*.js`, `eslint.config.mjs`, `backend/` 아래 서버 코드, `plans/README.md`
- `_loadFacilitySchools`, `_pcLoad` : 이미 확인이 있다. 본보기로만 쓴다.
- 계산식, 화면 문구, `loadAmenities`, `renderFieldNote` 등 이 계획이 읽지 않은 로더(뒤에 맡을 사람에게 참고).
- 배포, 운영 DB 쓰기, 브랜치 병합, git 푸시. 이 계획은 코드와 검사까지다.

## Git 작업 방식

- 이 작업 폴더의 현재 브랜치에서 한다. 새 브랜치 이름이 필요하면 `advisor/217-detail-stale-response`.
- 커밋은 마지막에 한 번(코드와 검사를 함께). 제목 형식(이 저장소의 실제 예: `perf(alias): 별칭 대응표를 첫 쪽 뒤 4쪽씩 병렬로 읽기(결과 맵은 종전과 같음), 계획 213 배포 뒤 실측 기록 (Sprint 1128-plan213)`): `fix(frontend): 늦게 온 이전 단지 응답이 새 상세를 덮지 않게 함 (Sprint 1128-plan217)`. 본문에 `[근본 원인]`, `[Fix 내용]`, `[회귀 위험]` 세 줄을 적는다.
- 커밋은 운영자가 시킨 경우에만 한다. 시키지 않았으면 고친 채로 두고 보고한다.
- 푸시하지 않는다. 배포는 운영자가 "배포해"라고 할 때만 한다.

## 단계

### 1단계: 실패하는 검사부터 쓴다

새 파일 `backend/test/detail-stale-1128.test.js`. 먼저 코드를 고치지 않은 채로 만들어 돌려서, 고치기 전에는 아래 표시한 검사가 실제로 실패하는지 확인한다. 이 계획을 쓰면서 같은 뼈대를 현재 코드(기준 커밋)에서 돌려 보았고, 3개가 의도한 대로 실패했다(`['B','A']`, `['A']`, `['ok']`).

파일 첫머리 주석은 `push-empty-1127.test.js` 처럼 무엇을 지키는지와 실행 방법(`cd backend && TZ=UTC node --test test/detail-stale-1128.test.js`)을 한국어로 쓴다. 뼈대는 아래와 같다.

```js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readIndexHtml } = require('../testSupport/readFrontend');

const html = readIndexHtml();
// async 함수도 자른다(push-empty-1127 의 fnSrc 는 async 를 못 붙인다).
function fnSrc(name) {
  let a = html.indexOf(`function ${name}(`);
  assert.ok(a > 0, `${name} 를 찾지 못했다`);
  if (html.slice(a - 6, a) === 'async ') a -= 6;
  let i = html.indexOf('{', html.indexOf(')', a)), depth = 0;
  for (; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) return html.slice(a, i + 1); }
  }
  throw new Error(`${name} 의 끝을 찾지 못했다`);
}
function deferred() { let ok; const promise = new Promise((r) => { ok = r; }); return { promise, ok }; }

// 가짜 화면 환경. gates 에 주소 조각을 넣으면 그 주소를 가진 요청은 ok() 를 부를 때까지 끝나지 않는다.
function makeEnv() {
  const nodes = {};
  const mk = () => ({ style: {}, innerHTML: '', classList: { add() {}, remove() {} }, querySelector: () => null,
    appendChild(n) { if (n.id) nodes[n.id] = n; } });
  nodes.DM = mk();
  const gates = new Map(); const calls = [];
  const env = {
    nodes, calls, gates, shown: [], currentDetail: null, _detailSeq: 0,
    CFG: { api: '/api' }, AbortSignal: { timeout: () => undefined },
    document: { getElementById: (id) => nodes[id] || null, createElement: () => mk() },
    toast() {}, _escHtml: (s) => String(s), _fmtSgg: (s) => String(s || ''),
    _repAreaOf: () => ({ sqm: 84, py: 25, n: 1 }),
    _nxtClear() {}, history: {}, window: {}, setTimeout: () => 0, mapObj: null,
    fetch(url) {
      calls.push(url);
      const k = [...gates.keys()].find((m) => url.includes(m));
      const body = url.includes('/transactions?')
        ? { items: [{ aptName: 'x', dealAmount: '50000', excluUseAr: '84', dealYear: 2026, dealMonth: 11, dealDay: 1 }] } : {};
      const res = { ok: true, json: async () => body };
      return k ? gates.get(k).promise.then(() => res) : Promise.resolve(res);
    },
    showDetail(p) { env.shown.push(p.aptName); env.currentDetail = p; },
  };
  return env;
}
function load(env, names) {
  const body = names.map(fnSrc).join(';\n');
  return new Function('env', `with(env){ ${body}; return { ${names.join(',')} }; }`)(env);
}
const R = (n) => ({ aptName: n, sigungu: '노원구', umdNm: '공릉동', lawdCd: '11350' });
```

`with(env)` 안에서 `++_detailSeq` 나 `currentDetail=null` 같은 대입은 `env` 의 같은 이름 속성을 바꾼다. 그래서 `env._detailSeq` 와 `env.currentDetail` 이 함수들 사이에서 공유된다(`push-empty-1127.test.js:29-39` 와 같은 원리).

검사 7개

1. 거래 응답이 늦은 A 를 열고(`gates.set('aptName=A', ...)`), 이어서 B 를 열어 끝까지 기다린 뒤, A 의 응답을 풀어 A 호출이 끝나기를 기다린다. `env.shown` 은 `['B']` 여야 한다. 그리고 `env.calls` 중 `aptName=A` 와 `/search/facility` 를 함께 가진 주소가 0개여야 한다(늦은 A 는 단지 정보 요청도 보내지 않는다). 고치기 전: 실패(`['B','A']`).
2. A 를 열고 응답이 오기 전에 `cDM()` 을 부른 뒤 A 의 응답을 푼다. `env.shown` 은 `[]`, `env.nodes.dmLoading.style.display` 는 `'none'`. `load(env, ['openAptDetail', 'cDM'])` 로 진짜 `cDM` 을 함께 자른다. 고치기 전: 실패(`['A']`).
3. (회귀) 아무 방해 없이 A 하나만 열면 `env.shown` 이 `['A']` 이고 `env.nodes.dmLoading.style.display` 가 `'none'` 이다. 고치기 전에도 통과해야 한다.
4. `loadAnalysis` 성공 경로. `env.renderAnalysis`, `env.renderAnalysisFallback` 에 호출 기록을 남기는 함수를 달고, `currentDetail` 을 A 로 둔 채 `/analysis?` 요청을 막아 둔 `loadAnalysis(A)` 를 시작한다. 그사이 `env.currentDetail = B` 로 바꾸고 응답을 풀면 기록은 `[]` 여야 한다. 같은 방식으로 `currentDetail` 이 그대로 A 면 `['ok']` 가 되는 것도 확인한다. 고치기 전: 앞쪽이 실패(`['ok']`).
5. `loadAnalysis` 실패 경로. `env.fetch` 를 거절하는 함수로 바꾸고 같은 순서로 시험한다. `currentDetail` 이 B 로 바뀐 뒤면 `renderAnalysisFallback` 도 불리지 않는다. A 가 그대로면 불린다. 고치기 전: 앞쪽이 실패.
6. `loadFacility` 늦은 응답. `env.nodes.facilityBox = mk 로 만든 노드`, `env.nodes.altAptBox = 노드`, `env._loadFacilitySchools = 기록 함수` 를 달고, `p = { aptName: 'A', sigungu: '', umdNm: '' }`(`_facilityRes` 없음)로 `/search/facility?` 요청을 막은 채 `loadFacility(p)` 를 시작한다. `currentDetail` 은 먼저 `p` 로 둔다. 그사이 `currentDetail` 을 다른 객체로 바꾸고 응답을 풀면 `_loadFacilitySchools` 기록이 비어 있고 `facilityBox.style.display` 가 `''` 그대로여야 한다. 가짜 응답 본문은 `{}` 이므로, 고치기 전 코드는 `r.facility` 가 없어 상자를 `'none'` 으로 숨기고 `_loadFacilitySchools` 를 부른다. 그래서 고치기 전에는 실패한다. `currentDetail` 이 그대로 `p` 일 때는 같은 응답으로 기록이 한 번 생기는 것도 단언한다.
7. 소스 계약(실행하기 어려운 곳). 아래를 `assert.match` 와 `assert.ok` 로 확인한다.
   - `html` 에 `^let _detailSeq=0;` 줄이 한 번 있다(`/^let _detailSeq=0;/m`).
   - `fnSrc('showDetail')` 앞쪽 600글자 안에 `_detailSeq++` 와 `dmLoading` 이 있다.
   - `fnSrc('cDM')` 안에 `_detailSeq++` 와 `dmLoading` 이 있다.
   - `fnSrc('openAptDetail')` 에서 `const _seq = ++_detailSeq;` 가 한 번, `if (_seq !== _detailSeq) return;` 가 세 번 있다.
   - `html.slice(html.indexOf('const _loadBuildingRegister = async'), html.indexOf("document.getElementById('t6').innerHTML = (() => {"))` 안에 `currentDetail !== p` 가 두 번 있다. 이 함수는 `showDetail` 안에 중첩이라 잘라 실행할 수 없어서 글자로 본다.
   고치기 전: 실패.

확인: `cd backend` 뒤 `$env:TZ='UTC'; node --test test/detail-stale-1128.test.js` → 고치기 전에는 3번만 통과하고 나머지(1, 2, 4, 5, 6, 7)는 실패한다. 3번까지 실패하면 환경 뼈대가 틀린 것이니 뼈대부터 고친다. 6번이 실패 모습이 다르면(위 설명) 단언을 맞춘다.

### 2단계: 번호 변수를 둔다

`frontend/index.html:4486` 의 `let currentDetail=null; // 현재 열린 상세 단지` 바로 아래에 한 줄을 더한다.

```js
let _detailSeq=0; // DETAIL-STALE-1128: 상세를 열거나 닫을 때마다 올린다. 기다리던 응답이 돌아왔을 때 번호가 달라졌으면 그 응답은 버린다.
```

확인: `grep -n "^let _detailSeq=0;" frontend/index.html` → 정확히 1줄.

### 3단계: openAptDetail 이 기다린 뒤마다 번호를 본다

`frontend/index.html` 의 `async function openAptDetail(r) {` 에서 네 군데를 고친다.

1. 함수 본문 맨 첫 줄(`15085` 줄 바로 다음, `// INSTANT-MODAL-2026-07-11` 주석 앞)에 더한다. 번호는 함수가 시작되는 순간 동기적으로 올려야 한다.

```js
  const _seq = ++_detailSeq; // DETAIL-STALE-1128: 이 호출의 번호. 기다린 뒤 달라졌으면 더 새로운 열기나 닫기가 있었다는 뜻이다.
```

2. 거래 기다림이 끝난 자리(`if (t?.items?.length) { txHistory = t.items.slice(0, 30); }` 의 닫는 `}` 바로 아래, 15139 줄 뒤)에 더한다.

```js
    if (_seq !== _detailSeq) return; // DETAIL-STALE-1128: 그사이 다른 단지를 열었거나 닫았다. 단지 정보 요청도 보내지 않는다.
```

3. 단지 정보 기다림이 끝난 자리(`} catch(_){}` 15158 줄 바로 아래, `// Phase 4 (2026-04-26): master 단지` 주석 앞)에 같은 줄을 더한다. 별칭 거래 요청 다섯 개를 아끼려는 것이다.

```js
    if (_seq !== _detailSeq) return; // DETAIL-STALE-1128
```

4. 큰 `try` 가 끝난 자리(`} catch (_) {}` 15215 줄 바로 아래, `// PRICE-CANON-2026-07-22` 주석 앞. 들여쓰기는 두 칸)에 더한다.

```js
  if (_seq !== _detailSeq) return; // DETAIL-STALE-1128: 마지막 확인. 이 아래는 상세를 그리고 로딩 덮개를 걷는 자리다.
```

2번과 3번은 `try` 안이라 `return` 이 그대로 함수를 끝낸다. 이때 로딩 덮개를 걷는 마지막 줄(15264)은 실행되지 않는다. 덮개는 4단계와 5단계에서 새로 여는 쪽이 걷는다.

확인: `grep -c "_seq !== _detailSeq" frontend/index.html` → `3`. `grep -c "const _seq = ++_detailSeq;" frontend/index.html` → `1`. `cd backend` 뒤 `node --test test/detail-stale-1128.test.js` 에서 1번이 통과한다(2번은 5단계 뒤에 통과).

### 4단계: showDetail 이 시작할 때 번호를 올리고 덮개를 걷는다

`frontend/index.html` 의 `function showDetail(p){` 에서 `if(!p)return;`(9158 줄) 바로 아래에 두 줄을 더한다.

```js
  _detailSeq++; // DETAIL-STALE-1128: 목록 클릭처럼 거래를 이미 가진 항목을 바로 열어도, 기다리던 openAptDetail 이 나중에 이 화면을 덮지 않게 한다.
  try{ const _ld=document.getElementById('dmLoading'); if(_ld) _ld.style.display='none'; }catch(_){} // 끝난 요청이 로딩 덮개를 못 걷으니 여는 쪽이 걷는다
```

주의: 새 줄에 `showDetail(` 을 쓰지 않았다(위 줄의 `openAptDetail` 은 `showDetail(` 이 아니다). 기존 `detail-gate-1105` 검사가 7을 요구한다.

이 변경으로 `openAptDetail` 이 자기 마지막 줄에서 부르는 `showDetail` 도 번호를 올리지만 문제없다. 그 호출은 3단계 4번의 확인을 이미 통과한 뒤이고, 이후 로더들은 번호가 아니라 `currentDetail !== p` 로 확인하기 때문이다.

확인: `grep -n "_detailSeq++" frontend/index.html` → 이 단계가 끝난 시점에는 정확히 1줄(showDetail 안). 5단계까지 끝나면 2줄이 된다.

### 5단계: cDM 이 닫을 때 번호를 올리고 덮개를 걷는다

`frontend/index.html:10188` 의 한 줄을 고친다.

```js
function cDM(){document.getElementById('DM').classList.remove('open');currentDetail=null;_detailSeq++;
  try{ const _ld=document.getElementById('dmLoading'); if(_ld) _ld.style.display='none'; }catch(_){} // DETAIL-STALE-1128: 닫았으니 기다리던 상세는 열리지 않고, 덮개도 남기지 않는다
```

두 번째 줄을 첫 줄 바로 아래에 새 줄로 넣는다. 기존 둘째 줄(`try{ document.getElementById('DM').classList.remove('dm-empty'); }catch(_){}`)은 그 아래에 그대로 둔다.

확인: `grep -c "_detailSeq++" frontend/index.html` → `2`. 검사 1, 2, 3, 7(앞의 세 항목)이 통과한다.

### 6단계: 뒤에 붙는 로더 셋이 같은 화면인지 확인한다

1. `loadAnalysis`(10585 줄). `try` 안 마지막 두 줄과 `catch` 를 아래 모양으로 바꾼다. 들여쓰기를 지키고 줄 맨 앞에 `}` 를 만들지 않는다.

```js
    const r=await fetch(url,{signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw new Error('fail');
    const d=await r.json();
    if(currentDetail !== p)return; // DETAIL-STALE-1128: 20초 안에 다른 단지를 열었거나 닫았다. #t4 를 덮지 않는다.
    renderAnalysis(d,p);
  }catch{
    if(currentDetail !== p)return; // DETAIL-STALE-1128
    renderAnalysisFallback(p);
  }
```

`renderAnalysis(d,p)` 가 `try` 안에 그대로 있어서, 그릴 때 오류가 나면 종전처럼 `catch` 의 대체 화면으로 간다.

2. `loadFacility`(9873 줄). `if (!r) { const params = ...; r = await fetch(...)...; }` 블록이 닫힌 바로 다음(9889 줄 `if(!r) { fbox.style.display='none'; ...` 앞)에 더한다.

```js
    if (currentDetail !== p) return; // DETAIL-STALE-1128: 기다리는 사이 다른 단지로 바뀌었다. 기본정보 상자도 학교 요청도 건드리지 않는다.
```

이 `return` 은 `try` 안이라 함수 맨 끝의 `_loadFacilitySchools(p);`(9953 줄)도 건너뛴다. 새 화면의 `showDetail` 이 자기 로더를 따로 부르므로 문제없다.

3. `_loadBuildingRegister`(9559 줄, `showDetail` 안). 바깥 `p` 를 그대로 쓴다. `const j = await r.json().catch(() => ({}));` 바로 아래에 더한다.

```js
      if (currentDetail !== p) return; // DETAIL-STALE-1128: 15초 안에 다른 단지로 바뀌었다
```

`catch (e) {` 바로 아래(첫 줄)에도 더한다.

```js
      if (currentDetail !== p) return; // DETAIL-STALE-1128
```

확인: `grep -c "currentDetail !== p" frontend/index.html` → `5`(loadAnalysis 2, loadFacility 1, _loadBuildingRegister 2). `cd backend` 뒤 `$env:TZ='UTC'; node --test test/detail-stale-1128.test.js` → `ℹ pass 7`, `ℹ fail 0`.

### 7단계: 기존 검사와 전체 검증

먼저 영향이 큰 기존 검사 네 개를 하나씩 돌린다(`cd backend` 뒤).

```
$env:TZ='UTC'; node --test test/detail-gate-1105.test.js
$env:TZ='UTC'; node --test test/audit-full-1115.test.js
$env:TZ='UTC'; node --test test/percentile-rep-area-196.test.js
$env:TZ='UTC'; node --test test/price-same-basis.test.js
```

각각 `ℹ fail 0`. 하나라도 실패하면 이유를 읽는다. 위 "제약" 목록(`showDetail(` 직접 호출 7, `loadAnalysis(p);_lazyAmenities(p);loadFacility(p);` 글자, `loadAnalysis` 안 줄 맨 앞 `}`)에 걸린 것이면 편집을 고친다. 그 밖의 이유면 멈춤 조건이다.

그다음 작업 폴더 루트에서 `npm run verify` 를 한 번 돌린다.

확인: exit 0, 끝에 `ℹ fail 0`, 검사 수는 시작 전에 적어 둔 값 + 7.

## 검사 계획

- 새 검사: `backend/test/detail-stale-1128.test.js` 7개(1단계). 늦게 온 A 가 B 를 못 덮는다, 닫으면 다시 안 열린다, 방해 없을 땐 종전대로 열린다, 가격 시그널의 성공 경로와 실패 경로, 기본정보, 건축물대장 확인(글자 검사).
- 본보기: `backend/test/push-empty-1127.test.js`(함수를 잘라 `with(env)` 로 실행), `backend/test/alias-par-1128.test.js`(가짜를 끼워 넣고 끝나면 되돌리는 방식. 이 계획에서는 서버 모듈을 쓰지 않아 `require.cache` 는 쓰지 않는다).
- 확인: `npm run verify` 모두 통과.
- 이 계획으로 확인되지 않는 것(확인 불가): 실제 브라우저에서 단지를 빠르게 연달아 눌렀을 때의 화면, 느린 네트워크에서의 체감. 운영자가 미리보기에서 한 번 본다(뒤에 맡을 사람에게).

## 끝났다고 볼 조건

모두 참이어야 한다.

- [ ] `npm run verify` 가 exit 0 이고 `ℹ fail 0`
- [ ] `cd backend` 뒤 `$env:TZ='UTC'; node --test test/detail-stale-1128.test.js` → `ℹ pass 7`, `ℹ fail 0`
- [ ] `grep -c "^let _detailSeq=0;" frontend/index.html` → `1`
- [ ] `grep -c "_seq !== _detailSeq" frontend/index.html` → `3`
- [ ] `grep -c "_detailSeq++" frontend/index.html` → `2`
- [ ] `grep -c "currentDetail !== p" frontend/index.html` → `5`
- [ ] `grep -c "loadAnalysis(p);_lazyAmenities(p);loadFacility(p);" frontend/index.html` → `1`
- [ ] `git status --short` 에 `frontend/index.html` 과 `backend/test/detail-stale-1128.test.js` 두 개만 나온다(이 계획 전에 이미 바뀌어 있던 `plans/README.md` 의 변경은 이 계획이 만든 것이 아니니 건드리지 말고 그대로 둔다)
- [ ] `git diff -- eslint.config.mjs frontend/js` 가 비어 있다

## 멈춤 조건

아래에 해당하면 멈추고 보고한다.

- "지금 상태"의 발췌와 실제 코드가 다르다(줄 번호가 조금 밀린 것은 괜찮고, 내용이 다르면 멈춘다). 또는 `_detailSeq` 가 이미 있다.
- `currentDetail` 을 바꾸는 곳이 `showDetail` 의 `currentDetail=p;` 와 `cDM` 의 `currentDetail=null` 말고 더 생겼다(`grep -n "currentDetail *=[^=]" frontend/index.html frontend/js/*.js` 로 확인). 그러면 `currentDetail !== p` 비교의 전제가 깨진다.
- 1단계에서 3번 검사가 고치기 전부터 실패한다(뼈대 문제이니 뼈대를 먼저 맞춘다. 두 번 고쳐도 안 되면 멈춘다).
- 7단계에서 "제약" 목록 밖의 이유로 기존 검사가 깨진다.
- 편집하려면 범위 밖 파일(`frontend/js`, `eslint.config.mjs`, 서버 코드)을 건드려야 한다.
- `showDetail` 을 부르는 곳을 더하게 된다(7곳 고정).
- `openAptDetail` 을 부른 직후 같은 흐름에서 `cDM()` 이나 `showDetail` 을 부르는 코드를 새로 찾았다. 그러면 방금 연 상세를 스스로 취소하게 된다. 이 계획을 쓰며 `cDM` 호출처를 모두 읽었고(`7771`, `9265`, `10186`, `12763`, `12811`, `12874`, `13351`, `13765`, `15262`, `js/swap-checklist.js:444`) 열기 직후에 이어 부르는 곳은 못 찾았다. 새로 찾으면 멈춘다.

## 뒤에 맡을 사람에게

- 배포 뒤나 미리보기에서 한 번 손으로 본다. 단지 A 를 누르고 곧바로 B 를 눌러 B 화면과 B 의 가격 시그널 탭이 남는지, 단지를 누르고 곧바로 닫았을 때 모달이 다시 열리지 않는지, 둘 다 덮개(로딩 화면)가 남지 않는지. 실제 브라우저에서는 확인하지 못했다(확인 불가).
- 이 계획의 확인 방식 중 `openAptDetail` 쪽은 번호, 로더 쪽은 `currentDetail !== p` 다. `currentDetail` 에 같은 단지의 복사본을 넣는 코드가 새로 생기면 로더 확인이 응답을 잘못 버린다. 그럴 때는 `p` 가 아니라 번호(`_detailSeq`)를 로더가 시작할 때 붙잡아 두는 방식으로 바꿔야 한다.
- 이 계획은 `loadAmenities`(`_lazyAmenities`가 부른다)와 `renderFieldNote` 가 응답 뒤에 같은 단지인지 보는지 읽지 않았다(확인 불가). `_lazyAmenities` 는 상자가 화면에 보일 때 이름만 비교한다(`frontend/index.html:10084`). 같은 증상이 남아 있으면 다음 계획 후보다.
- `_loadFacilitySchools` 의 확인은 이름 비교라 `currentDetail` 이 `null` 일 때(닫은 뒤)는 통과해서 닫힌 모달의 상자를 채울 수 있다. 눈에 보이지 않고 다음 열기가 상자를 다시 그려서 이 계획에서는 고치지 않았다.
- 공유 링크 흐름(`handleShareUrl`, `10482` 이후)은 먼저 stub 을 `showDetail` 로 띄운 뒤 `openAptDetail` 을 부른다. 이 계획 뒤에도 순서가 같아서 문제없다. 이 흐름의 stub 위에 더 일찍 부른 다른 열기가 있으면 번호가 올라 그 열기는 취소된다.
- `frontend/index.html` 을 고치는 다른 계획이 있으면 이 계획과 차례로 한다.
