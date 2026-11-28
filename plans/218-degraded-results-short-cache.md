# Plan 218: 일부 조회 실패로 덜 채운 추천과 보고서를 오래 기억하지 않고, Redis 저장을 기다린다

> 실행자에게: 이 계획을 순서대로 따른다. 단계마다 확인 명령을 돌려 기대 결과가 나온 뒤에 다음 단계로 간다.
> "멈춤 조건"에 해당하면 스스로 고치려 하지 말고 멈추고 보고한다. 끝나면 `plans/README.md` 의 218 줄 상태를 고친다. 검토자가 색인을 맡는다고 말했으면 고치지 않는다.
>
> 먼저 할 일(변경 확인): `git diff --stat 759d0ef..HEAD -- backend/services/propertyService.js backend/routes/report.js backend/testSupport/_helpers.js backend/services/redisCache.js backend/services/transactionService.js`
> 바뀐 것이 있으면 아래 "지금 상태"의 발췌와 실제 코드를 견준다. 다르면 멈춤 조건이다.

## 상태

- 우선순위: P1
- 작업량: M
- 위험: MED (기억 적중률이 떨어질 수 있다. 아래 "뒤에 맡을 사람에게"와 "범위"의 위험 항목 참고)
- 선행 계획: 없음. `backend/services/propertyService.js` 나 `backend/routes/report.js` 를 고치는 다른 계획과 동시에 하지 않는다.
- 범주: bug
- 기준: 커밋 `759d0ef`, 2026-11-28

## 왜 필요한가

추천(`getAIRecommendations`)은 지역별 거래 조회가 하나 실패하면 그 지역을 빈 배열로 바꾸고 경고 로그만 남긴 채 나머지로 결과를 만든다. 그렇게 덜 채운 결과를 건축물대장이 늦은 경우만 10분으로 줄이고, 나머지는 서버 안에 3시간, Redis 에 3시간 기억한다. 보고서(`POST /api/report/generate`)도 전세 조회가 실패하거나 대표 평형 재집계가 실패해도 정상 결과와 똑같이 서버 안에 6시간, Redis 에 6시간 기억한다. 그러면 한 번 국토부 한도에 걸린 순간의 빈약한 결과가 모든 인스턴스에서 몇 시간 동안 "정상"으로 나가고, 응답에는 덜 채웠다는 표시가 없다. 게다가 Redis 저장은 기다리지 않아서(서버리스는 응답을 보내면 인스턴스가 멈추므로 저장이 끊길 수 있다), 정상 결과를 만들고도 다른 인스턴스가 못 받는 일이 생긴다. 이 계획이 끝나면 덜 채운 결과는 서버 안에만 짧게 기억하고, 응답에 `degraded: true` 를 싣고, 정상 결과의 Redis 저장은 응답 전에 끝낸다.

## 지금 상태

- `backend/services/propertyService.js` : 추천. `getAIRecommendations` 하나가 지역별 거래, 단지 목록, 시설 보강, 건축물대장을 모아 결과를 만들고 한 번 기억한다.
- `backend/routes/report.js` : 보고서. 라우터 안 `/generate` 처리부(캐시 확인과 저장), 모듈 안 `fetchCandidateApts`(후보 선별과 전세 조회, 1156행부터)가 부분 실패를 삼킨다.
- `backend/services/redisCache.js` : `rget`, `rset`. `rset` 은 안에서 오류를 삼키고 절대 거절하지 않는다(아래 발췌). Redis 연결 설정은 `backend/redis.js` 에 있고 재시도 2회, 대기 최대 1초다(`backend/redis.js:40`).
- `backend/routes/search.js` : 비교 본보기. 같은 이유(서버리스 동결)로 `await storePopularSnapshot(...)` 로 고쳐 두었고(935~948행), 덜 채운 응답에는 `payload.degraded = true` 를 싣고 짧게만 기억한다(935~938행).
- `backend/testSupport/_helpers.js` : `_withRecStubs`(422행부터). 추천을 가짜 자료로 돌린다. 지금은 지역별 거래 조회를 항상 성공시킨다.

`backend/services/propertyService.js:644`

```js
  const _cq = { regions: [], aliasMs: null, aptListMs: null };
```

`backend/services/propertyService.js:656-676` (일부 조회 실패를 삼키는 자리)

```js
  const [aptListArrays, txArrays] = await Promise.all([
    Promise.allSettled(
      targetRegions.map(r => (_broadMode ? Promise.resolve([]) : getAptListBySgg(r.lawdCd)))
    ).then(results => results.map(r => r.status === 'fulfilled' ? r.value : [])),
    Promise.allSettled(
      // REC-PERF-2026-07-10 (Sprint EEEE): 지역 단일쿼리 우선(12왕복→1왕복/지역, 131ms 실측) —
      //   null(미ingest·실패)이면 기존 월별 경로(MOLIT API 폴백 포함)로 안전 fallback.
      targetRegions.map(async r => {
        const s0 = Date.now();
        const v = (await getRegionRecentTransactions(r.lawdCd))
          ?? (_broadMode ? [] : await getTransactionsByApt(r.lawdCd, ''));
        _cq.regions.push({ lawd: r.lawdCd, ms: Date.now() - s0, rows: Array.isArray(v) ? v.length : 0 });
        return v;
      })
    ).then(results => results.map((r, i) => {
      if (r.status === 'fulfilled') return r.value;
      logger.warn({
        region: targetRegions[i].name, errMsg: r.reason?.message,
      }, 'PropertyService 지역별 거래 조회 실패');
      return [];
    })),
  ]);
```

`backend/services/propertyService.js:1593-1608` (결과 만들기와 기억)

```js
  const result = {
    recommendations: finalRecs,
    targetRegions,
    totalTxAnalyzed: analyzed.length,
    totalAptsInRegion: allAptList.length,
    inBudgetCount: matched.length,
    // 참고단지 기능 제거 (2026-04-25) — 하위 호환 위해 0 유지
    referenceCount: 0,
    coordMissingCount: missingCoords,
    disclaimer: '본 결과는 국토교통부 실거래가 데이터 기반 정보 정리이며, 매수·매도 추천이 아니에요. 모든 의사결정의 책임은 본인에게 있어요.',
  };
  // BR-BUDGET-2026-10-18: 건축물대장을 기다리다 끊은 단지가 있으면 덜 채운 결과라 10분만 캐시한다(늦은 조회가 DB 에 저장된 뒤 다시 계산).
  const _recTtl = _brLate > 0 ? 600 : 10800;
  cache.set(cacheKey, result, _recTtl); // REC-PERF-2026-07-10 (Sprint EEEE): 30min→3h — 데이터는 daily cron만 갱신, 인기 조합 콜드 빈도 1/6
  require('./redisCache').rset(cacheKey, result, _recTtl).catch(() => {}); // Sprint AAAAAA — 인스턴스 간 공유(fire-and-forget)
  return { ...result, fromCache: false };
```

(`_brLate` 는 같은 함수 안 1146행 `let _brLate = 0;` 이고, 1153행에서 건축물대장이 2초를 넘기면 올린다. 추천에서 `cache.set` 은 이 한 곳뿐이다. `grep -n "cache.set(cacheKey" backend/services/propertyService.js` 로 확인했다. 추천 결과를 기억하는 곳은 이 한 곳이라는 뜻이다.)

`backend/routes/report.js:123` (정책 맥락)

```js
    const policyData = await getPolicyContext().catch(() => ({}));
```

`backend/routes/report.js:137-143, 185-188` (무료 맥락 조회. 미분양과 지역 추이는 실패하면 null)

```js
    const [_dataBasis, _unsold, _regionTrend] = await Promise.all([
      getDataBasis().catch(() => null),
      (async () => {
        const _sgg = candidates[0] && candidates[0].sigungu;
        if (!_sgg) return null;
        try { return await require('../services/kosisService').getUnsoldTrend(userInput.region, _sgg); }
        catch (_) { return null; }
      })(),
```

```js
        } catch (_) { return null; }
      })(),
    ]);
    const _freeCtx = { dataBasis: _dataBasis, unsoldTrend: _unsold, regionTxTrend: _regionTrend };
```

`backend/routes/report.js:261-278` (응답 만들기와 기억)

```js
    const out = {
      report: parsed,
      policyContext: policyData,
```

```js
      ...(_aiDown ? { aiUnavailable: true, aiUnavailableReason: _aiDown } : {}),
    };
```

```js
    cache.set(cacheKey, out, _aiDown ? 300 : 21600);
    // Sprint KKKKK: Redis 에도 저장(인스턴스 간 공유) — 정상판만(degrade 는 AI 복구 시 빨리 갱신돼야 함)
    if (!_aiDown) require('../services/redisCache').rset(cacheKey, out, 21600);
    res.json({ ...out, fromCache: false });
```

(`_aiDown` 은 195행에서 `const _aiDown = null;` 로 고정이다. 운영자 지시로 AI 를 부르지 않기 때문이다. 그래서 지금은 늘 6시간이다.)

`backend/routes/report.js:1782` (대표 평형 재집계 실패)

```js
    logger.warn({ err: e.message }, '보고서 대표평형 재집계 실패 — 예산밴드 기준 값으로 표시됨');
```

`backend/routes/report.js:1795-1807` (규제 판정 읽기 실패)

```js
    const _snap = await getSnapshot('housing_loan_2025').catch(() => null);
```

```js
    if (_rc && _rc.codes) _regCodes = _rc.codes;
```

```js
  } catch (_) { /* null 유지 → 비서울은 종전대로 미확인 */ }
```

`backend/routes/report.js:1851-1854` (전세 조회 실패를 빈 배열로 바꿈)

```js
    await Promise.all(_lawds.map(async (l) => {
      try { _rentByLawd.set(l, await getJeonseByApt(l, '')); } // query '' → 전체 목록 (includes('') 항상 true)
      catch (_) { _rentByLawd.set(l, []); }
    }));
```

`backend/routes/report.js:1889, 1901-1902` (전세 블록 바깥 실패, 끝부분)

```js
    logger.warn({ err: e.message }, '전세가율 일괄 계산 실패 — 비노출로 진행');
```

```js
  _st.mark('rent');
  Object.defineProperty(finalOut, '_stages', { value: _st.done(), enumerable: false });
```

`backend/services/rentService.js:385-386` (전세 조회가 일부 달을 못 읽으면 결과 배열에 붙이는 속성. 예외는 아니다)

```js
  sorted.monthsTotal = months.length;
  sorted.monthsFailed = _failedMonths.slice();
```

`backend/services/redisCache.js:34-43` (`rset` 은 거절하지 않는다)

```js
/** fire-and-forget 가능 — 실패해도 기능 무영향 */
async function rset(key, value, ttlSec) {
  try {
    const r = getRedis();
    if (!r) return;
    await r.set(PREFIX + key, value, { ex: Math.max(60, parseInt(ttlSec) || 60) });
  } catch (e) {
    logger.warn({ err: e.message, key }, 'redisCache set 실패 (무시)');
  }
}
```

`backend/routes/search.js:935, 938, 947-949` (본보기)

```js
    // DEGRADED-FLAG-2026-10-18 (Plan 151): 대체 경로(RPC 실패 → 최근 거래 표본)의 avgDealAmount 는 그 단지 최근 1건 가격,
```

```js
    if (usedFallback) payload.degraded = true;
    if (out.length) cache.set(pck, { payload, cc: _pcc }, usedFallback ? 120 : 1800); // 빈 응답은 캐시 안 함
```

```js
    if (!usedFallback && out.length && limit === 12) {
      await storePopularSnapshot(out).catch(() => {});
    }
```

(실행자는 `sed -n 935,949p backend/routes/search.js` 로 직접 본다.)

알아 둘 것
- 부분 실패 표시가 이미 있는 곳이 하나 있다. `getTransactionsByApt` 가 못 읽은 달이 있으면 결과 배열에 `partial` 속성(열거되지 않음)을 붙인다(`backend/services/transactionService.js:549`, `_markPartial`). 라우터는 `list && list.partial === true` 로 읽는다(`backend/routes/transactions.js:60`). 추천의 비광역 폴백(`getTransactionsByApt(r.lawdCd, '')`)이 이 표시를 달고 올 수 있다.
- `getRegionRecentTransactions` 는 DB 오류일 때도, 그 지역 거래가 DB 에 한 건도 없을 때도 `null` 을 돌려준다(`backend/services/transactionService.js:244` 가 미적재, `:264` 가 오류). 광역 모드에서 이 `null` 이 "오류"인지 "미적재 지역"인지 이 호출부에서는 가를 수 없다(확인 불가). 이 계획은 광역 `null` 을 덜 채운 것으로 보고 짧게 기억한다. 그 결과 거래가 정말 없는 지역이 광역 대상에 있으면 그 광역 검색은 늘 짧게 기억된다. 이 위험은 아래에 적었고, 줄이는 방법은 이 계획의 범위 밖이다.
- 화면(`frontend/index.html`)에서 `degraded` 를 읽는 줄은 모두 검색과 인기 단지 응답용이다(`/search/popular`, `/search/apt`. 2026-11-28 `grep -n "degraded" frontend/index.html` 로 확인). 추천(`/properties/recommend`, 7697행)과 보고서(`/report/generate`, 5805행) 응답의 `degraded` 를 읽는 곳은 없다. 새 필드는 지금 화면에 영향이 없다.
- 보고서의 하루 한도를 되돌리는 블록(`backend/routes/report.js:109-113`, `REFUND-2026-09-05`)과 그 앞의 캐시 조회(`:102-108`)는 건드리지 않는다. 이를 지키는 기존 검사가 `backend/test/report.test.js:563` 의 글자 검사다.

저장소 규칙
- 주석은 한국어로 쓰고, 고친 자리에 이름표를 붙인다. 이 계획의 이름표는 `DEGRADED-SHORT-CACHE-1128` 이다. 주석에는 [왜], [어떻게]를 짧게 적는다.
- 백엔드에서 `@sentry/node` 를 직접 부르지 않는다(이 계획은 부르지 않는다). 새 정규식 리터럴을 소스에 더하지 않는다(느린 정규식 기준선 검사, `scripts/check-regexp-ratchet.js`).
- 검사는 `node:test` 와 `node:assert/strict` 를 쓴다. 파일 첫 줄 근처에 `'use strict';`. 줄바꿈을 `'\n'` 문자로 비교하지 않는다.
- 화면 문구는 이 계획에서 바꾸지 않는다. 서버 응답 필드까지만 더한다.
- Windows 에서 heredoc 으로 정규식이나 `\n` 이 든 파일을 만들지 않는다. 편집 도구로 고친다.
- LTV 계산식 세 곳(화면 calcLTV, 상세 계산기 dc, 서버 computeLTV)은 건드리지 않는다.

## 쓸 명령

| 목적 | 명령 | 성공했을 때 |
|---|---|---|
| 검사 하나 | `cd backend` 뒤 PowerShell 에서 `$env:TZ='UTC'; node --test test/<파일>.test.js` (Git Bash 면 `TZ=UTC node --test test/<파일>.test.js`) | `ℹ fail 0` |
| 관련 기존 검사 묶음 | `cd backend` 뒤 `$env:TZ='UTC'; node --test test/recommend-br-budget.test.js test/recommend.test.js test/recommend-memo.test.js test/report.test.js test/report-cold-retry-1113.test.js test/report-pool-region-1127.test.js` | `ℹ fail 0` |
| 전체 검증 | 저장소 루트에서 `npm run verify` | exit 0, 끝에 `ℹ fail 0`. 기준 검사 수는 약 1,370개로 전해 들었다(확인 불가. 아래 1단계에서 직접 센다) |

전체 검증은 무겁다. 한 번에 하나만 돌리고 겹쳐 돌리지 않는다. 운영 주소로 요청하지 않는다. `.env` 로 시작하는 파일은 읽지도 않는다.

## 범위

고쳐도 되는 파일
- `backend/services/propertyService.js`
- `backend/routes/report.js`
- `backend/testSupport/_helpers.js` (`_withRecStubs` 의 지역별 거래 조회를 갈아끼울 자리 한 줄만 더한다)
- `backend/test/degraded-short-cache-1128.test.js` (새로 만든다)
- 이 계획 때문에 기대값이 바뀌는 기존 검사 파일(5단계에서 조건에 맞는 것만)
- `plans/README.md` (218 줄의 상태만)

고치면 안 되는 것
- `backend/services/transactionService.js` : `getRegionRecentTransactions` 가 오류와 미적재를 둘 다 `null` 로 돌려주는 것을 고치지 않는다. 별도 계획 거리다.
- `backend/services/redisCache.js`, `backend/redis.js` : `rset` 의 시간 제한 추가 같은 변경은 하지 않는다.
- `backend/routes/search.js` : 본보기일 뿐이다.
- `backend/routes/properties.js` : 추천 라우터의 응답 전달 방식과 `502` 변환은 그대로 둔다.
- `backend/routes/report.js` 의 하루 한도 되돌리기와 캐시 조회 부분(102~113행 근처).
- `frontend/` 전체 : 화면 표시는 이 계획의 범위 밖이다.
- `backend/services/rentService.js` : 전세 쪽 실패 표식은 이미 있다. 읽기만 한다.
- 계산식(LTV 세 곳), `vercel.json`, `backend/services/cpuBudget.js`.
- 배포, 운영 DB 쓰기, 브랜치 병합은 하지 않는다(운영자 몫).

위험
- 덜 채운 결과의 기억 시간이 3시간(추천)과 6시간(보고서)에서 10분과 5분으로 줄고 Redis 공유도 없어진다. 국토부 한도에 자주 걸리는 날이나 거래가 없는 광역 지역이 있으면 기억 적중률이 떨어져 같은 조회가 반복되고 CPU 와 DB 사용이 늘 수 있다. 팀 Active CPU 한도는 30일 합계라 누적으로 본다. 배포 뒤 운영자가 `/api/health` 의 `cpuDay` 를 본다(이 계획은 운영 주소를 요청하지 않는다).
- Redis 저장을 기다리면 정상 결과를 만든 요청의 응답이 그만큼 늦어진다. `rset` 에 자체 시간 제한이 없고 연결 설정이 재시도 2회에 대기 최대 1초다(`backend/redis.js:40`). Redis 가 느리면 최악에 몇 초가 더 걸릴 수 있다. 그래도 서버리스가 응답 뒤에 인스턴스를 멈춰 저장이 끊기는 것보다 낫다는 판단이다(`search.js` FREEZE-FIX-2026-08-16 과 같은 판단).

## Git 작업 방식

- 브랜치: `advisor/218-degraded-results-short-cache`
- 커밋 제목 형식(이 저장소의 실제 예: `perf(alias): 별칭 대응표를 첫 쪽 뒤 4쪽씩 병렬로 읽기(결과 맵은 종전과 같음), 계획 213 배포 뒤 실측 기록 (Sprint 1128-plan213)`): `fix(cache): 일부 조회 실패로 덜 채운 추천과 보고서를 짧게만 기억하고 Redis 저장을 기다림 (Sprint 1128-plan218)`. 본문에 `[근본 원인]`, `[Fix 내용]`, `[회귀 위험]` 세 줄을 적는다.
- 푸시하지 않는다. 운영 배포는 운영자가 "배포해"라고 할 때만 한다.

## 단계

### 1단계: 변경 확인과 기준 검사

맨 위 "먼저 할 일"의 `git diff --stat` 를 돌린다. 이어서 아래 두 가지를 돌려 기준을 적어 둔다.

1. `grep -n "cache.set(cacheKey" backend/services/propertyService.js` → 한 줄만 나온다(1606행 근처).
2. 관련 기존 검사 묶음(위 "쓸 명령")을 돌린다.

확인: 1번은 한 줄. 2번은 `ℹ fail 0`. 통과한 개수(`ℹ pass N`)를 최종 보고용으로 적어 둔다. 하나라도 실패하면 이 계획을 시작하지 않고 멈춤 조건으로 보고한다.

### 2단계: 검사 도우미에 지역별 거래 조회를 갈아끼울 자리를 더한다

`backend/testSupport/_helpers.js` 의 `_withRecStubs` 안, 지금 480행:

```js
      getRegionRecentTransactions: async (lawdCd) => rawTx.filter(t => t.lawdCd === lawdCd),
```

를 아래로 바꾼다. 기본 동작은 그대로이고, 픽스처가 `getRegionRecentTransactions(lawdCd, base)` 를 주면 그것을 쓴다(`fixture.getBuildingTitle` 과 같은 방식).

```js
      // DEGRADED-SHORT-CACHE-1128 (plans/218): 픽스처가 지역별 조회를 갈아끼울 수 있다(일부 지역 실패 재현). 두 번째 인자 base 는 종전 동작이다.
      getRegionRecentTransactions: fixture.getRegionRecentTransactions
        ? (lawdCd) => fixture.getRegionRecentTransactions(lawdCd, async (l) => rawTx.filter(t => t.lawdCd === l))
        : async (lawdCd) => rawTx.filter(t => t.lawdCd === lawdCd),
```

확인: `cd backend` 뒤 `$env:TZ='UTC'; node --test test/recommend-br-budget.test.js` → `ℹ fail 0`(기본 동작이 그대로라는 뜻).

### 3단계: 추천(`propertyService.js`)을 고친다

3-1. 644행 `const _cq = ...` 바로 아래에 더한다.

```js
  // DEGRADED-SHORT-CACHE-1128 (plans/218): 일부 조회가 실패해 덜 채운 결과인지 모은다.
  //   [왜] 지역별 거래 조회 실패를 [] 로 바꿔 계속하면 빈약한 결과가 3시간 동안 정상 결과처럼 기억됐다.
  //   [어떻게] 이유 이름만 담는다(사용자 입력은 담지 않는다). 아래 결과 만들기에서 짧은 기억과 degraded 표시로 바꾼다.
  const _degradedWhy = new Set();
```

3-2. 659행(단지 목록 쪽 실패)을 바꾼다.

```js
    ).then(results => results.map(r => {
      if (r.status === 'fulfilled') return r.value;
      _degradedWhy.add('aptList'); // DEGRADED-SHORT-CACHE-1128
      return [];
    })),
```

(원래 한 줄 `).then(results => results.map(r => r.status === 'fulfilled' ? r.value : [])),` 를 위 다섯 줄로 바꾼다. 광역 모드의 `Promise.resolve([])` 는 성공으로 세므로 표시가 붙지 않는다.)

3-3. 665~666행(지역별 거래)을 바꾼다. 결과 값은 종전과 같다.

```js
        const _rv = await getRegionRecentTransactions(r.lawdCd);
        if (_rv == null && _broadMode) _degradedWhy.add('regionTx'); // DEGRADED-SHORT-CACHE-1128: 광역에서 null 이면 [] 로 넘어간다
        const v = _rv ?? (_broadMode ? [] : await getTransactionsByApt(r.lawdCd, ''));
        if (v && v.partial === true) _degradedWhy.add('txPartial'); // 일부 달을 못 읽은 표본(transactionService 의 _markPartial)
```

3-4. 674~675행 사이, 지역별 조회가 거절된 경우(`logger.warn(...)` 다음, `return [];` 앞)에 한 줄을 더한다.

```js
      _degradedWhy.add('regionTx'); // DEGRADED-SHORT-CACHE-1128
```

3-5. 결과 만들기(지금 1593행 `const result = {` 바로 앞)에 더한다.

```js
  // DEGRADED-SHORT-CACHE-1128 (plans/218): 건축물대장 지연도 같은 "덜 채운 결과"로 센다.
  if (_brLate > 0) _degradedWhy.add('brLate');
  const _isDegraded = _degradedWhy.size > 0;
  if (_isDegraded) logger.warn({ source: 'rec-degraded', why: [..._degradedWhy], regions: targetRegions.length }, '추천 결과가 덜 채워져 짧게만 기억');
```

3-6. `disclaimer: ...` 줄(1602행) 바로 아래, `};` 앞에 더한다.

```js
    ...(_isDegraded ? { degraded: true } : {}), // DEGRADED-SHORT-CACHE-1128: 화면 표시는 별도 계획. 서버 응답 필드까지만
```

3-7. 1604~1607행을 바꾼다.

```js
  // BR-BUDGET-2026-10-18 + DEGRADED-SHORT-CACHE-1128: 덜 채운 결과(건축물대장 지연, 일부 조회 실패)는 서버 안에만 10분 기억하고 Redis 에는 쓰지 않는다.
  const _recTtl = _isDegraded ? 600 : 10800;
  cache.set(cacheKey, result, _recTtl); // REC-PERF-2026-07-10 (Sprint EEEE): 30min→3h — 데이터는 daily cron만 갱신, 인기 조합 콜드 빈도 1/6
  // DEGRADED-SHORT-CACHE-1128: 서버리스는 응답 뒤 인스턴스를 멈춘다(search.js FREEZE-FIX-2026-08-16 과 같은 이유). 정상 결과의 Redis 저장은 응답 전에 끝낸다.
  //   rset 은 안에서 오류를 삼켜 절대 거절하지 않으므로 .catch 가 필요 없다.
  if (!_isDegraded) await require('./redisCache').rset(cacheKey, result, _recTtl); // Sprint AAAAAA — 인스턴스 간 공유
```

확인
- `grep -c "DEGRADED-SHORT-CACHE-1128" backend/services/propertyService.js` → 7 이상
- `grep -n "rset(cacheKey, result, _recTtl).catch" backend/services/propertyService.js` → 결과 없음
- `grep -n "await require('./redisCache').rset(cacheKey, result, _recTtl)" backend/services/propertyService.js` → 한 줄
- `cd backend` 뒤 `$env:TZ='UTC'; node -e "require('./services/propertyService')"` → 오류 없이 끝난다.
- `$env:TZ='UTC'; node --test test/recommend-br-budget.test.js test/recommend.test.js test/recommend-memo.test.js` → `ℹ fail 0`

### 4단계: 보고서(`report.js`)를 고친다

한 파일 안에서 두 군데(라우터 처리부, `fetchCandidateApts`)를 고친다. 편집 도구는 `old_string` 이 파일에서 하나만 맞아야 하므로, 아래에서 "같은 줄이 여러 곳"이라고 적은 것은 앞뒤 줄을 함께 넣어 고른다.

4-1. 라우터 처리부. 123행을 바꾼다.

```js
    // DEGRADED-SHORT-CACHE-1128 (plans/218): 일부 조회가 실패해 덜 채운 보고서인지 모은다(이유 이름만).
    //   [왜] 정책, 미분양, 지역 추이, 전세 조회가 실패해도 정상본과 똑같이 6시간 기억되고 Redis 로 퍼졌다.
    const _degradedParts = new Set();
    const policyData = await getPolicyContext().catch(() => { _degradedParts.add('policy'); return {}; });
```

4-2. 143행 `        catch (_) { return null; }` (바로 위 줄이 `try { return await require('../services/kosisService').getUnsoldTrend(...` 인 것)을 바꾼다.

```js
        catch (_) { _degradedParts.add('unsold'); return null; } // DEGRADED-SHORT-CACHE-1128: 던졌을 때만 센다(자료 없음 null 은 정상)
```

4-3. 185행 `        } catch (_) { return null; }` (바로 아래 줄이 `      })(),` 이고 그 아래가 `    ]);` 인 것. 지역 월별 추이 쪽)을 바꾼다.

```js
        } catch (_) { _degradedParts.add('trend'); return null; } // DEGRADED-SHORT-CACHE-1128
```

(지역 추이의 `if (!txs || !txs.length) return null;` 은 오류와 미적재를 가를 수 없어 표시하지 않는다. 확인 불가한 것을 덜 채웠다고 단정하지 않는다.)

4-4. 188행 `const _freeCtx = ...` 바로 아래에 더한다.

```js
    if (_dataBasis == null) _degradedParts.add('basis'); // getDataBasis 는 DB 조회 오류일 때 null 을 돌려준다(admin 없음은 위에서 503 으로 이미 걸러짐)
    for (const p of (candidates._degraded || [])) _degradedParts.add(p); // fetchCandidateApts 가 모은 이유(4-6)
```

4-5. 응답 만들기와 기억. `...(_aiDown ? { aiUnavailable: true, aiUnavailableReason: _aiDown } : {}),`(270행) 바로 아래에 더한다.

```js
      ...(_degradedParts.size ? { degraded: true } : {}), // DEGRADED-SHORT-CACHE-1128: 화면 표시는 별도 계획
```

275~277행을 바꾼다.

```js
    // DEGRADED-SHORT-CACHE-1128 (plans/218): 덜 채운 보고서는 서버 안에만 5분(AI 열화와 같은 길이) 기억하고 Redis 에는 쓰지 않는다.
    const _short = !!_aiDown || _degradedParts.size > 0;
    if (_degradedParts.size) logger.warn({ source: 'report-degraded', why: [..._degradedParts] }, '보고서가 덜 채워져 짧게만 기억');
    cache.set(cacheKey, out, _short ? 300 : 21600);
    // Sprint KKKKK: Redis 에도 저장(인스턴스 간 공유) — 정상판만(degrade 는 복구 시 빨리 갱신돼야 함)
    // DEGRADED-SHORT-CACHE-1128: 응답 전에 끝낸다(서버리스 동결). rset 은 오류를 삼켜 거절하지 않는다.
    if (!_short) await require('../services/redisCache').rset(cacheKey, out, 21600);
```

(`res.json({ ...out, fromCache: false });` 는 그대로 둔다.)

4-6. `fetchCandidateApts`. 1157행 `const _st = _stageTimer(); ...` 바로 아래에 더한다.

```js
  const _deg = new Set(); // DEGRADED-SHORT-CACHE-1128 (plans/218): 후보 단계에서 덜 채운 이유(끝에서 비열거 속성 _degraded 로 붙인다)
```

1781행 재집계 실패 `catch (e) {` 의 첫 줄에 더한다(그 아래는 `// 실패해도 기존 값으로...` 주석).

```js
    _deg.add('reagg'); // DEGRADED-SHORT-CACHE-1128
```

1795행을 바꾼다.

```js
    const _snap = await getSnapshot('housing_loan_2025').catch(() => { _deg.add('regulation'); return null; }); // DEGRADED-SHORT-CACHE-1128
```

1798행 `  } catch (_) { /* 보수적 기본값 유지 */ }` 를 바꾼다.

```js
  } catch (_) { _deg.add('regulation'); /* 보수적 기본값 유지 */ } // DEGRADED-SHORT-CACHE-1128
```

1801행을 바꾼다(한 줄 `if` 에 `else` 를 붙인다).

```js
    if (_rc && _rc.codes) _regCodes = _rc.codes; else _deg.add('regulation'); // DEGRADED-SHORT-CACHE-1128
```

1807행 `  } catch (_) { /* null 유지 → 비서울은 종전대로 미확인 */ }` 를 바꾼다.

```js
  } catch (_) { _deg.add('regulation'); /* null 유지 → 비서울은 종전대로 미확인 */ } // DEGRADED-SHORT-CACHE-1128
```

1851~1854행 전세 조회를 바꾼다. 거절이면 빈 배열로 두고 표시한다. 성공했어도 결과 배열의 `monthsFailed`(rentService 가 못 읽은 달을 담는 속성, `backend/services/rentService.js:386`)가 비어 있지 않으면 표시한다.

```js
    await Promise.all(_lawds.map(async (l) => {
      try {
        const _r = await getJeonseByApt(l, ''); // query '' → 전체 목록 (includes('') 항상 true)
        _rentByLawd.set(l, _r);
        // DEGRADED-SHORT-CACHE-1128: 일부 달을 못 읽은 표본이면 덜 채운 것으로 센다(전세가율 monthsSampled 와 같은 근거)
        if (_r && Array.isArray(_r.monthsFailed) && _r.monthsFailed.length) _deg.add('rent');
      } catch (_) { _rentByLawd.set(l, []); _deg.add('rent'); } // DEGRADED-SHORT-CACHE-1128: 실패를 빈 목록으로만 두면 정상본과 구별이 안 된다
    }));
```

1889행 전세 블록 바깥 `catch (e) {` 안 `logger.warn({ err: e.message }, '전세가율 일괄 계산 실패 — 비노출로 진행');` 바로 위에 더한다.

```js
    _deg.add('rent'); // DEGRADED-SHORT-CACHE-1128
```

1902행 `Object.defineProperty(finalOut, '_stages', ...)` 바로 아래에 더한다.

```js
  Object.defineProperty(finalOut, '_degraded', { value: [..._deg], enumerable: false }); // DEGRADED-SHORT-CACHE-1128: 라우터가 읽는다(후보 목록 JSON 에는 실리지 않는다)
```

확인
- `grep -c "DEGRADED-SHORT-CACHE-1128" backend/routes/report.js` → 13 이상
- `grep -n "if (!_aiDown) require('../services/redisCache').rset" backend/routes/report.js` → 결과 없음
- `grep -n "if (!_short) await require('../services/redisCache').rset(cacheKey, out, 21600);" backend/routes/report.js` → 한 줄
- `grep -n "await req.dailyLimitRefund" backend/routes/report.js` → 한 줄(건드리지 않았다는 확인)
- `cd backend` 뒤 `$env:TZ='UTC'; node -e "require('./routes/report')"` → 오류 없이 끝난다.
- `$env:TZ='UTC'; node --test test/report.test.js test/report-cold-retry-1113.test.js test/report-pool-region-1127.test.js` → `ℹ fail 0`

### 5단계: 회귀 검사를 쓴다

새 파일 `backend/test/degraded-short-cache-1128.test.js`. 구조는 추천 쪽은 `backend/test/recommend-br-budget.test.js`(전체 56줄)를, 보고서 쪽은 `backend/test/report-cold-retry-1113.test.js:10-27`(`fakeAdmin`)과 거기서 `fetchCandidateApts` 를 부르는 방식을 그대로 본뜬다. 검사 8개.

추천 4개 (`_withRecStubs` 를 쓴다. 이 도우미는 Redis 를 `rget` 항상 미스, `rset` 빈 함수로 막아 둔다)
1. 일부 지역 조회가 거절되면 `result.degraded === true`, 서버 안 기억 시간에 600 이 있고 10800 은 없으며, `rset` 은 한 번도 불리지 않는다.
2. 모두 성공하면 `result.degraded` 가 없고(`'degraded' in result` 가 거짓), 기억 시간에 10800 이 있고, `rset` 이 TTL 10800 으로 한 번 불리며, `getAIRecommendations` 가 돌아온 시점에 `rset` 의 끝(30ms 뒤 켜지는 깃발)이 이미 지나 있다(기다렸다는 뜻).
3. 건축물대장이 2초를 넘기면 `result.degraded === true`, 600 이 있고, `rset` 은 불리지 않는다.
4. 소스 글자 검사: `propertyService.js` 에 `await require('./redisCache').rset(cacheKey, result, _recTtl)` 가 있고, `.rset(cacheKey, result, _recTtl).catch` 는 없고, `_degradedWhy.add('regionTx')` 가 두 번 이상, `_degradedWhy.add('aptList')`, `_degradedWhy.add('txPartial')`, `_degradedWhy.add('brLate')` 가 각각 있다.

보고서 4개
5. 전세 조회(`getJeonseByApt`)가 예외를 던지면 `fetchCandidateApts` 결과의 `_degraded` 에 `'rent'` 가 있다.
6. 전세 조회가 일부 달을 못 읽은 목록(`Object.assign([], { monthsTotal: 6, monthsFailed: ['202606'] })`)을 돌려주면 `_degraded` 에 `'rent'` 가 있다.
7. 전세 조회가 `Object.assign([], { monthsTotal: 6, monthsFailed: [] })` 를 돌려주면 `_degraded` 에 `'rent'` 가 없다(규제 판정 같은 다른 이유는 환경에 따라 붙을 수 있어 `'rent'` 만 본다).
8. 소스 글자 검사: `routes/report.js` 에 `if (!_short) await require('../services/redisCache').rset(cacheKey, out, 21600);`, `_degradedParts.add('policy')`, `_degradedParts.add('unsold')`, `_degradedParts.add('trend')`, `'_degraded'`, `...(_degradedParts.size ? { degraded: true } : {})` 가 각각 있고, `if (!_aiDown) require('../services/redisCache').rset` 는 없다.

파일 머리와 도우미(그대로 쓴다)

```js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _withRecStubs } = require('../testSupport/_helpers');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

// 추천이 서버 안에 기억하는 시간만 엿본다(recommend-br-budget.test.js 와 같은 방식).
function spyRecTtl() {
  const cache = require('../cache');
  const orig = cache.set;
  const ttls = [];
  cache.set = function (k, v, ttl) { if (String(k).startsWith('rec')) ttls.push(ttl); return orig.call(this, k, v, ttl); };
  return { ttls, restore: () => { cache.set = orig; } };
}

const REQ = (lawdCd) => ({ maxBudget: 6, lawdCd, houseStatus: '무주택', isFirstBuyer: false });
// 노원(11350)에는 거래가 있고 은평(11380)은 픽스처가 갈아끼운다.
const FIX = (extra) => ({
  lawdCd: '11350', sigungu: '노원구', umdNm: '상계동',
  complexes: [{ name: '정상단지', lawdCd: '11350', buildYear: 2010, price: 50000, n: 3, households: 1000 }],
  ...extra,
});
```

추천 1번의 뼈대(나머지는 이를 본떠 쓴다)

```js
test('일부 지역 거래 조회가 실패하면 degraded 를 싣고 10분만 기억하며 Redis 에 쓰지 않는다', async () => {
  const spy = spyRecTtl();
  const rsetTtls = [];
  try {
    await _withRecStubs(FIX({
      getRegionRecentTransactions: async (lawdCd, base) => {
        if (lawdCd === '11380') throw new Error('가짜 조회 실패');
        return base(lawdCd);
      },
    }), async (ps) => {
      require('../services/redisCache').rset = async (k, v, ttl) => { rsetTtls.push(ttl); };
      const result = await ps.getAIRecommendations(REQ('11350,11380'));
      assert.ok((result.recommendations || []).length >= 1, '살아 있는 지역의 단지가 결과에서 빠졌다');
      assert.equal(result.degraded, true);
    });
    assert.ok(spy.ttls.includes(600), `짧은 기억이 아니다: ${JSON.stringify(spy.ttls)}`);
    assert.ok(!spy.ttls.includes(10800), `덜 채운 결과가 3시간 기억됐다: ${JSON.stringify(spy.ttls)}`);
    assert.equal(rsetTtls.length, 0, '덜 채운 결과가 Redis 에 저장됐다');
  } finally { spy.restore(); }
});
```

(`_withRecStubs` 안에서 `require('../services/redisCache')` 는 도우미가 끼운 가짜 모듈 객체를 돌려준다. 그 객체의 `rset` 을 바꾸면 `propertyService` 가 부를 때 바뀐 함수를 쓴다. `propertyService` 는 `require('./redisCache').rset(...)` 를 호출 시점에 읽기 때문이다. 도우미가 끝나면 가짜 모듈은 버려진다.)

추천 2번: `FIX()` 만 쓴다(갈아끼움 없음). `rset` 가짜는 `async (k, v, ttl) => { rsetTtls.push(ttl); await new Promise(r => setTimeout(r, 30)); finished = true; }`, 호출 뒤 `assert.equal(finished, true, 'Redis 저장을 기다리지 않았다')`, `assert.deepEqual(rsetTtls, [10800])`.

추천 3번: `recommend-br-budget.test.js` 의 `FIX(getBuildingTitle)` 와 같은 픽스처(`complexes: [{ name: '느린대장단지', buildYear: 2010, price: 50000, n: 3 }]`, 건축물대장 3.5초 지연)를 쓰고 `ps.getAIRecommendations({ maxBudget: 6, lawdCd: '11350', houseStatus: '무주택', isFirstBuyer: false })` 를 부른다.

보고서 5~7번의 공통 도우미

```js
function fakeAdmin(plan) {
  const calls = [];
  return {
    from(table) {
      const st = { table, ops: [] };
      const b = new Proxy({}, {
        get(_t, prop) {
          if (prop === 'then') {
            const r = plan(st, calls.length);
            calls.push(st);
            return (res, rej) => Promise.resolve(r).then(res, rej);
          }
          return (...a) => { st.ops.push([prop, a]); return b; };
        },
      });
      return b;
    },
    rpc() { return Promise.resolve({ data: null, error: null }); },
  };
}

// rentService.getJeonseByApt 만 갈아끼워 fetchCandidateApts 를 돌린다. 끝나면 원래 모듈로 되돌린다.
async function runCandidates(rentStub) {
  const rentPath = require.resolve('../services/rentService');
  const real = require(rentPath);
  const prev = require.cache[rentPath];
  let rentCalls = 0;
  require.cache[rentPath] = {
    id: rentPath, filename: rentPath, loaded: true,
    exports: { ...real, getJeonseByApt: async (...a) => { rentCalls++; return rentStub(...a); } },
  };
  try {
    const { fetchCandidateApts } = require('../routes/report');
    const row = { apt_name: '테스트아파트', sigungu: '강남구', umd_nm: '대치동', lawd_cd: '11680', build_year: 2005,
      exclu_use_ar: 84.9, deal_amount: 50000, deal_date: '2026-10-01', apt_seq: '11680-1', jibun: '1' };
    const admin = fakeAdmin((st) => (st.table === 'molit_transactions' ? { data: [row, row, row, row], error: null } : { data: [], error: null }));
    const out = await fetchCandidateApts(admin, { region: '서울', maxBudget: 6, myCash: 4, houseStatus: '무주택' }, 7);
    assert.ok(out.length >= 1, '후보가 없어 전세 조회까지 가지 못했다');
    assert.ok(rentCalls >= 1, '전세 조회가 불리지 않았다(검사 준비가 어긋났다)');
    return out;
  } finally {
    if (prev) require.cache[rentPath] = prev; else delete require.cache[rentPath];
  }
}
```

(2026-11-28 확인: 이 모양으로 `fetchCandidateApts` 를 돌리면 후보 1곳, 전세 조회 1회가 나온다. 확인은 작업 폴더 밖 임시 파일로 했고 저장소는 건드리지 않았다.)

보고서 5번: `const out = await runCandidates(async () => { throw new Error('가짜 전세 실패'); }); assert.ok(out._degraded.includes('rent'));`

확인: `cd backend` 뒤 `$env:TZ='UTC'; node --test test/degraded-short-cache-1128.test.js` → `ℹ pass 8`, `ℹ fail 0`.

고쳐 쓰지 않는 선: 검사가 실패하면 먼저 검사 준비(픽스처, 가짜 모듈)가 틀렸는지 본다. 3단계와 4단계의 코드를 검사에 맞춰 느슨하게 바꾸지 않는다. 같은 검사가 고쳐 쓴 뒤에도 두 번 실패하면 멈춤 조건이다.

되돌려 보기(한 번만, 끝나면 반드시 원래대로): 3-7의 `if (!_isDegraded) await ...rset(...)` 줄에서 `!_isDegraded` 를 `true` 로 잠깐 바꿔 5단계 검사를 돌리면 검사 1번과 3번이 실패해야 한다. 실패하면 검사가 실제로 잡는다는 뜻이다. 확인 뒤 즉시 원래대로 되돌리고 `git diff` 로 그 줄이 3-7의 모양인지 본다.

### 6단계: 전체 검증

저장소 루트에서 `npm run verify`.

기존 검사가 실패하면 그 검사가 무엇을 단언하는지 읽는다.
- 추천이나 보고서 응답에 새 필드(`degraded`)가 없다고 단언하거나 응답을 통째로 비교하는 검사라면, 그것은 이 계획이 일부러 바꾼 동작이다. 정상 경로에서는 `degraded` 가 없으므로 그런 검사가 깨지면 의심스럽다. 먼저 정상 경로에 `degraded` 가 새어 들어갔는지(`_degradedWhy` 나 `_degradedParts` 가 정상일 때 비어 있는지) 본다. 그것이 아니고 덜 채운 경로를 단언하는 검사라면 새 기대로 고치고 커밋 본문에 파일 이름을 적는다.
- 그 밖의 이유로 실패하면 멈춤 조건이다.

확인: `npm run verify` → exit 0, `ℹ fail 0`. 기준 검사 수를 모르므로 `ℹ pass` 숫자를 최종 보고에 적는다(새 검사 8개가 들어 있어야 한다).

## 검사 계획

- 새 검사: `backend/test/degraded-short-cache-1128.test.js` 8개(위 5단계).
- 본보기: `backend/test/recommend-br-budget.test.js`(추천), `backend/test/report-cold-retry-1113.test.js:10-27`(보고서의 가짜 DB).
- 지금 응답 모양을 지키는 기존 검사(먼저 돌려 두는 것): `backend/test/recommend.test.js`, `backend/test/recommend-memo.test.js`, `backend/test/recommend-br-budget.test.js`, `backend/test/report.test.js`(563행 하루 한도 되돌리기 글자 검사 포함), `backend/test/report-cold-retry-1113.test.js`, `backend/test/report-pool-region-1127.test.js`. 이들은 1단계와 3, 4단계 확인과 6단계에서 돌아간다.
- 확인: `npm run verify` → 모두 통과.

## 끝났다고 볼 조건

모두 참이어야 한다.

- [ ] `npm run verify` 가 exit 0 이고 `ℹ fail 0`
- [ ] `backend/test/degraded-short-cache-1128.test.js` 가 있고 8개가 통과한다
- [ ] `grep -n "rset(cacheKey, result, _recTtl).catch" backend/services/propertyService.js` 결과 없음
- [ ] `grep -n "await require('./redisCache').rset(cacheKey, result, _recTtl)" backend/services/propertyService.js` 한 줄
- [ ] `grep -n "if (!_aiDown) require('../services/redisCache').rset" backend/routes/report.js` 결과 없음
- [ ] `grep -n "if (!_short) await require('../services/redisCache').rset(cacheKey, out, 21600);" backend/routes/report.js` 한 줄
- [ ] `grep -n "await req.dailyLimitRefund" backend/routes/report.js` 한 줄(하루 한도 되돌리기 그대로)
- [ ] `git status --short` 에 범위 밖 파일이 없다(범위의 "고쳐도 되는 파일"만)
- [ ] `git diff 759d0ef -- backend/services/transactionService.js backend/services/redisCache.js backend/routes/search.js backend/routes/properties.js frontend` 가 비어 있다
- [ ] `plans/README.md` 의 218 줄 상태를 고쳤다(검토자가 색인을 맡는다고 했으면 고치지 않고 그 사실을 보고에 적는다)

## 멈춤 조건

아래에 해당하면 멈추고 보고한다.

- "지금 상태"의 발췌와 실제 코드가 다르다(특히 `getAIRecommendations` 의 `cache.set` 이 한 곳이 아니게 됐거나, `_aiDown` 이 더는 고정 `null` 이 아니거나, 추천이나 보고서가 다른 계획으로 이미 Redis 저장을 기다리게 바뀌었을 때).
- 1단계 기준 검사가 시작 전에 이미 실패한다.
- `fetchCandidateApts` 를 5단계 모양으로 돌려도 전세 조회가 불리지 않거나 후보가 0이다(검사 준비로 풀리지 않을 때).
- 6단계에서 새 필드와 무관한 이유로 기존 검사가 깨진다.
- `_withRecStubs` 로 두 지역을 주었는데 `pickRegions` 가 `11350,11380` 을 두 지역으로 풀지 않아 검사 1번을 만들 수 없다. 이때 검사 1번을 빼거나 약하게 바꾸지 말고 멈추고 보고한다.
- 고치려면 범위 밖 파일을 건드려야 한다(예: `getRegionRecentTransactions` 가 오류와 미적재를 구별해 돌려줘야만 풀리는 경우).
- 정상 응답인데 `degraded` 가 붙는 사례를 기존 검사나 주석에서 발견했다(예: `getUnsoldTrend` 나 `getDataBasis` 가 정상 상황에서도 던지거나 null 을 돌려주는 증거). 그 이유 표식을 임의로 빼지 말고 보고한다.

## 뒤에 맡을 사람에게

- 이 변경 뒤 덜 채운 결과는 인스턴스마다 따로 10분(추천) 또는 5분(보고서) 기억된다. 같은 입력이 인스턴스 수만큼 다시 계산될 수 있다. 국토부 한도에 자주 걸리는 날이나, 광역 대상에 거래가 한 건도 없는 지역이 있어 `regionTx` 이유가 늘 붙는 경우에는 기억 적중률이 떨어져 CPU 가 늘 수 있다. 배포 뒤 운영 로그에서 `source: 'rec-degraded'` 와 `source: 'report-degraded'` 줄의 `why` 값 분포를 보고, `regionTx` 가 정상 요청에도 흔하면 광역의 `null` 판정을 정교하게 하는 후속 계획(`getRegionRecentTransactions` 가 오류와 미적재를 구별하게 하기)이 필요하다. 배포와 운영 조회는 운영자 몫이다.
- 화면은 아직 `degraded` 를 추천과 보고서에서 읽지 않는다. 사용자에게 "일부 자료를 못 읽었어요" 같은 안내를 보이려면 기획 문서와 Claude Design 시안이 먼저다(`CLAUDE.md` "문구와 화면"). 그때 서버 응답의 `degraded: true` 를 읽으면 된다. 로컬 기억에서 나온 응답(`fromCache: true`)에도 같은 표시가 들어 있다.
- 보고서의 `regionTxTrend` 가 비는 것(오류인지 미적재인지)과 `getUnsoldTrend` 가 null 인 것(자료 없음일 수 있음)은 이 계획이 표시하지 않는다. 구별할 수 없는 것을 덜 채웠다고 단정하지 않기 위해서다.
- 같은 두 파일(`propertyService.js`, `report.js`)을 고치는 계획이 생기면 이 계획과 차례로 한다. 특히 `getAIRecommendations` 의 기억 시간 상수(10800, 600)나 보고서의 21600 을 바꾸는 계획은 `_isDegraded`, `_short` 분기와 같이 읽어야 한다.
- 검토자가 볼 곳: 3-7과 4-5의 기억 시간과 Redis 분기, `await rset` 으로 늘어난 응답 시간, `_degradedWhy` 와 `_degradedParts` 이유가 정상 경로에서 비어 있는지.
