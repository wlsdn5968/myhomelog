# Plan 220: 보고서 기억 열쇠를 실제로 쓰는 입력 필드만으로 만들고, 추천 요청의 예산 검증을 보고서와 맞춘다

> 실행자에게: 이 계획을 순서대로 따른다. 단계마다 확인 명령을 돌려 기대 결과가 나온 뒤에 다음 단계로 간다.
> "멈춤 조건"에 해당하면 스스로 고치려 하지 말고 멈추고 보고한다. 끝나면 `plans/README.md` 의 220 줄 상태를 고친다(검토자가 목차를 맡는다고 알려 줬으면 고치지 않는다).
>
> 먼저 할 일(변경 확인): `git diff --stat 759d0ef..HEAD -- backend/routes/report.js backend/routes/properties.js backend/middleware/validation.js backend/services/propertyService.js backend/test/price-same-basis.test.js`
> 바뀐 것이 있으면 아래 "지금 상태"의 발췌와 실제 코드를 견준다. 줄 번호만 밀렸으면(계획 218 이 같은 `report.js` 를 먼저 고치면 밀린다) 글자가 같은지만 보고 계속한다. 글자가 다르면 멈춤 조건이다.

## 상태

- 우선순위: P2
- 작업량: S
- 위험: LOW
- 선행 계획: 계획 218 다음에 한다(같은 `backend/routes/report.js` 를 고친다). 218 이 아직 없어도 이 계획만으로 실행할 수 있고, 그때는 줄 번호만 어긋난다. 같은 파일을 고치는 다른 계획과 동시에 하지 않는다.
- 범주: bug
- 기준: 커밋 `759d0ef`, 2026-11-28

## 왜 필요한가

보고서 응답은 같은 입력이면 6시간 기억해서(로컬 기억과 Redis) 다시 만들지 않는다. 그런데 기억 열쇠가 요청 본문에 들어 있던 모든 키로 만든 해시다. 보고서가 읽지 않는 값(`annualIncome`, `workplaceArea`, `schoolNeeded`)이나 모르는 키가 하나만 달라도 다른 열쇠가 되어 같은 보고서를 다시 만들고, 지역 글자에 앞뒤 빈칸이 있거나 맥(NFD) 표기이면 같은 지역도 다른 열쇠가 된다. 보고서 한 건은 후보 단지 조회와 여러 외부 조회를 묶어 만드는 무거운 일이라, 같은 내용을 되풀이해 만드는 것은 서버 CPU 한도에 직접 닿는다. 한편 추천 요청(`POST /api/properties/recommend`)은 예산을 `!maxBudget || maxBudget <= 0` 로만 검사해서 `'abc'` 같은 글자가 통과해 `NaN` 으로 계산과 기억 열쇠까지 간다. 이 계획이 끝나면 보고서 열쇠는 보고서가 실제로 읽는 11개 필드를 같은 모양으로 고친 값으로만 만들어지고, 추천은 보고서와 같은 예산 범위(0.1억에서 500억)를 벗어나면 400 을 돌려준다.

## 지금 상태

- `backend/routes/report.js` : 맞춤 보고서. `POST /generate` 가 요청 본문을 정리하고(47~90행) 기억 열쇠를 만든다(92~101행). 후보 단지 조회 `fetchCandidateApts`(1156행)와 본문 만들기 `buildDataOnlyReport`(369행)가 정리된 `userInput` 을 읽는다.
- `backend/routes/properties.js` : 추천 경로. `POST /recommend` 가 `getAIRecommendations` 를 부른다.
- `backend/services/propertyService.js` : 추천 계산과 기억 열쇠 `rec:v30:...`(600행). 이 계획은 고치지 않는다.
- `backend/middleware/validation.js` : 추천 경로 앞의 `validatePropertySearch`. 지역을 NFC 로 바꾸고 trim 한다(111~118행). 이 계획은 고치지 않는다.

`backend/routes/report.js:46-47`

```js
router.post('/generate', async (req, res) => {
  const userInput = req.body || {};
```

`backend/routes/report.js:56-67` 과 `69` (정리 도우미와 예산 검사. 68행의 주석 한 줄은 뺐다)

```js
  const _num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : NaN; };
  const _clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);
  const _str = (v, max) => String(v == null ? '' : v).slice(0, max);
  const _enum = (v, allowed, dflt) => { const t = String(v == null ? '' : v).trim(); return allowed.includes(t) ? t : dflt; };

  const _budget = _num(userInput.maxBudget);
  if (!Number.isFinite(_budget) || _budget <= 0) {
    return res.status(400).json({ error: '매수가 (maxBudget) 필수' });
  }
  if (!userInput.region || !String(userInput.region).trim()) {
    return res.status(400).json({ error: '희망 지역 (region) 필수' });
  }
  userInput.maxBudget = _clamp(_budget, 0.1, 500);
```

`backend/routes/report.js` 70, 72, 74, 75, 77, 78, 79행(사이의 주석 줄은 뺐다. 정리 뒤에도 모르는 키는 `userInput` 에 그대로 남는다)

```js
  const _cash = _num(userInput.myCash);
  userInput.myCash = Number.isFinite(_cash) ? _clamp(_cash, 0, 500) : null;
  const _inc = _num(userInput.annualIncome);
  userInput.annualIncome = Number.isFinite(_inc) ? _clamp(_inc, 0, 1000000) : 0;
  userInput.region = _str(userInput.region, 40);
  userInput.lawdCd = _str(userInput.lawdCd, 41); // MULTI-REGION-2026-08-30: 5자리×6 + 콤마 5
  userInput.workplaceArea = _str(userInput.workplaceArea, 40);
```

(72행 `userInput.myCash = ...` 한 줄은 `backend/test/price-same-basis.test.js:129` 가 글자 그대로 찾는다. 이 줄은 바꾸지 않는다.)

`backend/routes/report.js:81-90` 은 `houseStatus`, `pyeong`, `priority`, `kidPlan`, `stayYears` 를 허용 목록으로 고르고, `isFirstBuyer`, `firstBuyerKnown`, `schoolNeeded` 를 참거짓으로 만든다.

`backend/routes/report.js:95` 와 `101` (문제의 열쇠 만들기)

```js
  const _sortedInput = Object.keys(userInput).sort().reduce((o, k) => { o[k] = userInput[k]; return o; }, {});
```

```js
  const SCORE_VERSION = 'v4'; // DISTRICT-SCALE-2026-09-05 위계 가점 축소
  const cacheKey = `report:${SCORE_VERSION}:noai:${crypto.createHash('sha256').update(JSON.stringify(_sortedInput)).digest('hex').slice(0, 16)}`;
```

`backend/routes/report.js:1164-1166` (후보 조회가 지역 코드를 거르는 방식. 열쇠도 같은 규칙으로 거른다)

```js
  const _reqLawdCd = String(input.lawdCd || '').split(',').map(x => x.trim())
    .filter(x => /^\d{5}$/.test(x)).join(',');
  const pyeong = String(input.pyeong || '').trim();
```

`backend/routes/report.js:275` 는 보고서를 21600초(6시간) 기억한다. 277행은 Redis 에도 같은 시간 저장한다.

```js
    cache.set(cacheKey, out, _aiDown ? 300 : 21600);
```

`backend/services/propertyService.js:595-600` (추천 쪽은 지역을 NFC 와 trim 한 뒤 열쇠에 넣는다)

```js
const normReg = String(region || '').normalize('NFC').trim();
const normWp = String(workplaceArea || '').normalize('NFC').trim();
// MULTI-REGION-2026-08-30: 콤마 구분 다중 코드 허용("41597,41595"). 캐시 키에도 그대로 실린다.
const _lawd = String(lawdCd || '').split(',').map(x => x.trim()).filter(x => /^\d{5}$/.test(x)).join(',');
// WP-COMMUTE-ONLY-1116: 희망 지역이 있으면 직장 위치는 결과에 영향이 없다. 키에서 빼 같은 결과를 직장 위치마다 따로 계산하지 않는다.
const cacheKey = `rec:v30:${_lawd}:${normReg}:${maxBudget}:${houseStatus}:${isFirstBuyer}:${normReg ? '' : normWp}:${minPy}:${maxPy}:${fMinHh}:${fMinPark}:${fSaleOnly}`;
```

`backend/routes/properties.js:23-25` 와 `31-32` (추천 예산 검사. 글자 `'abc'` 는 `'abc' <= 0` 이 거짓이라 통과한다)

```js
  if (!maxBudget || maxBudget <= 0) {
    return res.status(400).json({ error: '매수 예산(maxBudget) 필수' });
  }
```

```js
  const result = await getAIRecommendations({
    maxBudget: parseFloat(maxBudget),
```

`backend/middleware/validation.js:111-113` 은 `validatePropertySearch` 가 지역을 `String(region).normalize('NFC').trim()` 으로 바꿔 `out.region` 에 되넣는다. 그래서 추천 쪽 지역은 이미 맞다. 보고서 쪽만 빠져 있다.

보고서가 읽는 `userInput` 필드(2026-11-28 직접 확인, 명령은 1단계)
- 열쇠에 넣을 11개: `maxBudget`, `myCash`, `region`, `lawdCd`, `pyeong`, `priority`, `kidPlan`, `stayYears`, `isFirstBuyer`, `firstBuyerKnown`, `houseStatus`.
  - `fetchCandidateApts` 가 읽는 것: `maxBudget`, `region`, `lawdCd`, `pyeong`, `priority`, `kidPlan`, `stayYears`, `isFirstBuyer`(1158~1172행).
  - `buildDataOnlyReport` 가 읽는 것: `maxBudget`, `myCash`, `region`(484행), `firstBuyerKnown`(494행), `isFirstBuyer`, `houseStatus`(506행).
  - 핸들러 본체가 읽는 것: `region`(142행, 미분양 조회), `maxBudget`(255행).
- 정리만 하고 어디서도 읽지 않는 3개: `annualIncome`(74, 75행), `workplaceArea`(79행), `schoolNeeded`(90행). 열쇠에서 뺀다.
- `req.user` 는 로그만 쓴다(48, 210행). 보고서 내용에 들어가지 않는다.

테스트에 쓸 기존 본보기
- 라우터 핸들러를 꺼내 부르는 도우미 `mkRes`, `extractLastHandler`, `callHandler`, `stubModule`: `backend/test/express5-migration.test.js:32-80`
- `require.cache` 에 가짜 서비스를 끼우고 라우터를 다시 읽는 방식: `backend/test/audit6-1114.test.js:40-75`, `backend/test/sec-1030-limits.test.js:80-95`

저장소 규칙
- 주석은 한국어로 쓰고, 고친 자리에 이름표를 붙인다. 이 계획의 이름표는 `REPORT-KEY-1128`(보고서)과 `REC-BUDGET-1128`(추천)이다. 주석에는 [왜], [어떻게]를 짧게 적는다.
- 검사는 `node:test` 와 `node:assert/strict`, 파일 첫 줄 근처에 `'use strict';`.
- 백엔드는 `@sentry/node` 를 직접 부르지 않는다(이 계획은 부를 일이 없다).
- 새 정규식은 `^\d{5}$` 처럼 단순한 것만 쓴다(`npm run verify` 의 느린 정규식 기준선 검사가 있다).
- Windows 에서 heredoc 으로 정규식이나 `\n` 이 든 파일을 만들지 않는다. 편집 도구로 고친다.
- `.env` 로 시작하는 파일은 읽지도 않는다.

## 쓸 명령

| 목적 | 명령 | 성공했을 때 |
|---|---|---|
| 검사 하나 | `cd backend` 뒤 PowerShell 에서 `$env:TZ='UTC'; node --test test/<파일>.test.js` (Git Bash 는 `TZ=UTC node --test test/<파일>.test.js`) | `ℹ fail 0` |
| 문법 확인 | `cd backend` 뒤 `node -e "require('./routes/report'); require('./routes/properties')"` | 오류 없이 끝난다 |
| 전체 검증 | 저장소 루트에서 `npm run verify` | exit 0, 끝에 `ℹ fail 0`. 검사 수는 기준 커밋에서 약 1,370개이고 이 계획의 새 검사 수만큼 늘어난다(정확한 기준 수는 확인 불가, 실행 전후 차이로 본다) |

전체 검증은 무겁다. 한 번에 하나만 돌리고 겹쳐 돌리지 않는다.

## 범위

고쳐도 되는 파일
- `backend/routes/report.js` (열쇠 도우미 추가, 입력 정리 세 줄, 열쇠 만들기 교체, 내보내기 두 줄)
- `backend/routes/properties.js` (예산 검사와 전달값)
- `backend/test/report-key-1128.test.js` (새로 만든다)
- `backend/test/rec-budget-1128.test.js` (새로 만든다)
- 이 계획 때문에 기대값이 바뀌는 기존 검사 파일(5단계에서 조건에 맞는 것만)
- `plans/README.md` (220 줄의 상태만)

고치면 안 되는 것
- `backend/services/propertyService.js` : 추천 기억 열쇠 `rec:v30:` 와 계산식은 그대로 둔다. 버전을 올리지 않는다.
- `backend/middleware/validation.js` : 지역 검증은 이미 맞다.
- `frontend/index.html`, `frontend/js/*.js` : 화면은 건드리지 않는다. 요청 본문 모양을 바꾸지 않는다.
- 보고서 본문을 만드는 로직(`buildDataOnlyReport`, `fetchCandidateApts`, 점수 계산), 보고서의 예산 범위 0.1~500 과 `clamp` 동작, LTV 계산식 세 곳.
- `report.js` 의 `SCORE_VERSION` 값. `'v4'` 로 둔다(이유는 "뒤에 맡을 사람에게" 와 3단계).
- `backend/cache.js` 의 `FREE_TEXT_PREFIXES`. `report:` 를 넣을지는 이 계획에서 정하지 않는다.
- 배포, 운영 DB 쓰기, 브랜치 병합, 운영 주소 요청은 이 계획 범위 밖이다(운영자가 한다).

## Git 작업 방식

- 브랜치: `advisor/220-report-cache-key-input`
- 커밋 제목 형식(이 저장소의 실제 예: `perf(alias): 별칭 대응표를 첫 쪽 뒤 4쪽씩 병렬로 읽기(결과 맵은 종전과 같음), 계획 213 배포 뒤 실측 기록 (Sprint 1128-plan213)`): `fix(report): 보고서 기억 열쇠를 실제로 쓰는 입력 필드만으로 만들고 추천 예산 검증을 맞춤 (Sprint 1128-plan220)`. 본문에 `[근본 원인]`, `[Fix 내용]`, `[회귀 위험]` 세 줄을 적는다.
- 푸시하지 않는다. 운영 배포는 운영자가 "배포해"라고 할 때만 한다.

## 단계

### 1단계: 읽는 필드를 다시 센다

계획을 쓴 뒤 코드가 바뀌었는지 확인하는 단계다. 코드는 고치지 않는다.

`backend/routes/report.js` 에서 아래를 돌린다(저장소 루트에서).

```
grep -oh "\(userInput\|\binput\)\.[A-Za-z]*" backend/routes/report.js | sort | uniq -c
```

확인: 출력에 나오는 이름이 정확히 아래 14개다(`userInput.` 쪽 14개이고 `input.` 쪽 8개는 그 안에 들어 있다). 줄마다 세는 횟수는 달라도 이름 집합이 같으면 된다.
`annualIncome`, `firstBuyerKnown`, `houseStatus`, `isFirstBuyer`, `kidPlan`, `lawdCd`, `maxBudget`, `myCash`, `priority`, `pyeong`, `region`, `schoolNeeded`, `stayYears`, `workplaceArea`(14개).
여기에 새 이름이 하나라도 있으면(예: `userInput.xxx`) 멈춤 조건이다. 그 필드가 보고서 내용에 영향을 주는지 판단하는 것은 이 계획 밖이다.

그리고 아래가 각각 정리 줄 한 곳씩만 나와야 한다(읽는 곳이 없다는 뜻이다).

```
grep -n "annualIncome\|workplaceArea\|schoolNeeded" backend/routes/report.js
```

확인: 출력이 `report.js` 의 주석 한 줄(53행 근처)과 정리 줄(74, 75, 79, 90행)뿐이고, `buildDataOnlyReport` 나 `fetchCandidateApts` 안에는 없다.

### 2단계: 열쇠 도우미를 더한다

`backend/routes/report.js` 의 `const router = express.Router();`(44행) 바로 아래, `router.post('/generate', ...` 앞에 더한다.

```js
// REPORT-KEY-1128 (plans/220): 보고서 기억 열쇠는 보고서가 실제로 읽는 11개 필드만, 같은 모양으로 고쳐서 만든다.
//   [왜] 종전엔 요청 본문의 모든 키로 해시를 만들어, 읽지 않는 값(annualIncome, workplaceArea, schoolNeeded)이나
//     모르는 키, 지역 앞뒤 빈칸과 NFD 표기만 달라도 같은 보고서를 다시 만들었다.
//   [어떻게] 필드 11개를 고정된 순서의 객체로 만들어 JSON 으로 해시한다. 글자는 NFC 와 trim, 숫자는 소수 둘째 자리 반올림.
//     lawdCd 는 후보 조회(fetchCandidateApts)가 쓰는 것과 같은 규칙(5자리 숫자만, 순서 유지)으로 거른다.
//     지역 코드 순서를 바꿔도 같은 결과인지는 확인하지 못했으므로 순서는 합치지 않는다(다른 열쇠가 될 뿐 틀린 결과는 없다).
//   보고서가 읽는 필드를 새로 쓰면 REPORT_KEY_FIELDS 와 _reportKeyInput 에 반드시 더할 것(안 더하면 다른 입력이 같은 보고서로 나간다).
const REPORT_KEY_FIELDS = ['maxBudget', 'myCash', 'region', 'lawdCd', 'pyeong', 'priority', 'kidPlan', 'stayYears', 'isFirstBuyer', 'firstBuyerKnown', 'houseStatus'];
const _round2 = (n) => Math.round(n * 100) / 100;
const _keyText = (v) => String(v == null ? '' : v).normalize('NFC').trim();
const _keyNum = (v) => (typeof v === 'number' && Number.isFinite(v) ? _round2(v) : null);
function _reportKeyInput(u) {
  const x = u || {};
  return {
    maxBudget: _keyNum(x.maxBudget),
    myCash: _keyNum(x.myCash),
    region: _keyText(x.region),
    lawdCd: _keyText(x.lawdCd).split(',').map(s => s.trim()).filter(s => /^\d{5}$/.test(s)).join(','),
    pyeong: _keyText(x.pyeong),
    priority: _keyText(x.priority),
    kidPlan: _keyText(x.kidPlan),
    stayYears: _keyText(x.stayYears),
    isFirstBuyer: x.isFirstBuyer === true,
    firstBuyerKnown: x.firstBuyerKnown !== false,
    houseStatus: _keyText(x.houseStatus),
  };
}
function _reportCacheKey(u, version) {
  const h = crypto.createHash('sha256').update(JSON.stringify(_reportKeyInput(u))).digest('hex').slice(0, 16);
  return `report:${version}:noai:${h}`;
}
```

그리고 파일 맨 끝 내보내기 묶음(지금 1910~1916행)에 두 줄을 더한다. `module.exports.applyObjectiveScore = applyObjectiveScore;` 바로 아래.

```js
module.exports._reportCacheKey = _reportCacheKey; // REPORT-KEY-1128: 검사용
module.exports._reportKeyInput = _reportKeyInput; // REPORT-KEY-1128: 검사용
```

`REPORT_KEY_FIELDS` 는 검사가 `_reportKeyInput` 의 키 목록과 맞는지 보는 데 쓴다. 그래서 같이 내보낸다.

```js
module.exports.REPORT_KEY_FIELDS = REPORT_KEY_FIELDS; // REPORT-KEY-1128: 검사용
```

확인: `cd backend` 뒤 `node -e "const r=require('./routes/report'); console.log(Object.keys(r._reportKeyInput({})).length, r.REPORT_KEY_FIELDS.length)"` → `11 11`

### 3단계: 입력 정리와 열쇠 만들기를 바꾼다

`backend/routes/report.js` 의 `router.post('/generate', ...` 안에서 세 곳을 고친다. 72행과 그 앞뒤 정리 줄은 바꾸지 않는다(기존 검사가 72행을 글자 그대로 찾는다).

(1) 77행 `userInput.region = _str(userInput.region, 40);` 를 아래로 바꾼다. 앞뒤 빈칸과 맥 표기를 자르기 전에 먼저 정리해서, 40자 제한이 정리 전 글자에 걸리지 않게 한다.

```js
  userInput.region = _str(String(userInput.region).normalize('NFC').trim(), 40).trim(); // REPORT-KEY-1128: 열쇠와 후보 조회가 같은 글자를 보게 한다(추천 쪽 propertyService 와 같은 NFC, trim)
```

(2) 90행 `userInput.schoolNeeded = !!userInput.schoolNeeded;` 바로 아래에 더한다. 열쇠가 소수 둘째 자리로 반올림하니, 실제 조회와 본문에 쓰는 값도 같은 자리로 맞춰서 "열쇠는 같은데 결과가 다르다"를 없앤다. UI 입력은 0.1 단위라 보통 바뀌지 않는다.

```js
  // REPORT-KEY-1128: 열쇠가 소수 둘째 자리로 반올림하므로 실제 계산도 같은 값으로 한다.
  userInput.maxBudget = _round2(userInput.maxBudget);
  if (userInput.myCash != null) userInput.myCash = _round2(userInput.myCash);
```

(3) 열쇠 만들기를 바꾼다. (2)에서 줄이 늘었으니 줄 번호 말고 글자로 찾는다. 원래 92~95행인 주석 세 줄(`// 캐시 키` 로 시작하는 `동일 입력 30분 캐시` 주석)과 `const _sortedInput = ...` 줄을 지우고, 원래 101행인 `const cacheKey = ...` 한 줄을 아래로 바꾼다. 96~100행의 `SCORE_VERSION` 설명 주석과 `const SCORE_VERSION = 'v4';` 줄은 그대로 두고, 그 설명 주석 끝에 한 줄만 더한다.

```js
  //   v4 유지(REPORT-KEY-1128, plans/220): 열쇠의 해시 입력이 바뀌어 옛 열쇠는 새 열쇠와 겹치지 않고 6시간 뒤 저절로 사라진다. 보고서 내용은 같으니 올리지 않는다.
```

```js
  const cacheKey = _reportCacheKey(userInput, SCORE_VERSION);
```

지운 자리에는 아래 한 줄 주석을 둔다.

```js
  // 캐시 키: 보고서가 읽는 필드만(REPORT_KEY_FIELDS). 같은 입력은 6시간 기억한다(아래 cache.set 과 redis rset).
```

확인 1: `grep -n "_sortedInput" backend/routes/report.js` → 결과 없음.
확인 2: `grep -n "_reportCacheKey(userInput, SCORE_VERSION)" backend/routes/report.js` → 한 줄.
확인 3: `grep -n "userInput.myCash = Number.isFinite(_cash) ? _clamp(_cash, 0, 500) : null;" backend/routes/report.js` → 한 줄(72행, 그대로 남아 있다).
확인 4: `cd backend` 뒤 `node -e "require('./routes/report')"` → 오류 없음.

### 4단계: 추천 예산 검사를 보고서와 맞춘다

`backend/routes/properties.js` 의 `router.post('/recommend', ...` 안에서 23~25행의 검사를 아래로 바꾼다. 범위 0.1과 500 은 `report.js:69` 의 `_clamp(_budget, 0.1, 500)` 와 같다(그 값의 근거는 화면 입력칸 `frontend/index.html:2421` 의 `min="0.1" max="500"`).

```js
  // REC-BUDGET-1128 (plans/220): 종전엔 글자 'abc' 가 '<= 0' 검사를 통과해 NaN 으로 계산과 기억 열쇠(rec:v30:...:NaN:...)까지 갔고, 상한도 없었다.
  //   보고서(report.js)와 같은 범위(0.1억에서 500억)를 벗어나거나 숫자로 못 바꾸면 400. 소수 셋째 자리부터는 반올림해 기억 열쇠가 끝없이 늘지 않게 한다.
  const _budget = Number.parseFloat(maxBudget);
  if (!Number.isFinite(_budget) || _budget < 0.1 || _budget > 500) {
    return res.status(400).json({ error: '매수 예산(maxBudget)은 0.1억에서 500억 사이의 숫자여야 해요' });
  }
```

그리고 32행의 `maxBudget: parseFloat(maxBudget),` 를 아래로 바꾼다.

```js
    maxBudget: Math.round(_budget * 100) / 100,
```

화면은 이 경로에 숫자(`parseFloat(...)||7`)를 보내므로 정상 입력의 동작은 같다(`frontend/index.html` 의 추천 요청 본문). 지역 검증은 `validatePropertySearch` 가 이미 NFC 와 trim 을 해서 고치지 않는다.

확인 1: `grep -n "maxBudget <= 0" backend/routes/properties.js` → 결과 없음.
확인 2: `grep -n "REC-BUDGET-1128" backend/routes/properties.js` → 한 줄 이상.
확인 3: `cd backend` 뒤 `node -e "require('./routes/properties')"` → 오류 없음.

### 5단계: 회귀 검사를 쓴다

새 파일 두 개. 구조와 도우미는 `backend/test/express5-migration.test.js:32-80` 을 본뜬다(그 파일의 함수를 가져오지 말고 필요한 만큼 안에 복사한다).

(1) `backend/test/report-key-1128.test.js`

준비
- `const report = require('../routes/report');`, `const cache = require('../cache');`
- 기준 입력 `BASE = { maxBudget: 6.5, myCash: 3, region: '서울 강남구', lawdCd: '11680', houseStatus: '무주택', isFirstBuyer: false, firstBuyerKnown: true, pyeong: '전체', priority: '환금성', kidPlan: '없음', stayYears: '5~10년' }`
- `const keyOf = (o) => report._reportCacheKey({ ...BASE, ...o }, 'v4');`

검사 7개
1. 열쇠 모양: `keyOf({})` 이 `/^report:v4:noai:[0-9a-f]{16}$/` 에 맞는다.
2. 읽지 않는 값과 모르는 키는 열쇠를 바꾸지 않는다: `{ annualIncome: 9000, workplaceArea: '판교', schoolNeeded: true, junk: 'x' }` 를 더해도 `keyOf({})` 와 같다. 객체 키를 거꾸로 만든 입력도 같다.
3. 읽는 11개 필드는 하나만 바뀌어도 열쇠가 달라진다. 바꿀 값 표 `{ maxBudget: 7, myCash: null, region: '서울 서초구', lawdCd: '11650', houseStatus: '1주택', isFirstBuyer: true, firstBuyerKnown: false, pyeong: '중형 23~33평', priority: '학군', kidPlan: '초등', stayYears: '10년+' }` 를 돌며 각각 `notEqual`. 그리고 이 표의 키를 정렬한 것이 `report.REPORT_KEY_FIELDS` 를 정렬한 것과 같고 `Object.keys(report._reportKeyInput(BASE))` 를 정렬한 것과도 같다(새 필드를 빠뜨리면 이 검사가 깨진다).
4. 지역 글자: `'  ' + '서울 강남구'.normalize('NFD') + ' '` 와 `'서울 강남구'` 의 열쇠가 같다.
5. 숫자: `maxBudget: 6.5004` 와 `6.5` 가 같고 `6.51` 은 다르다. `myCash: null` 과 `myCash: 0` 은 다르다(자기자본 미입력과 0억 구분, CASH-UNKNOWN-2026-10-30 을 지킨다).
6. 지역 코드: `' 11680 '` 와 `'11680'` 이 같고, `'abc'` 와 `''` 가 같고, `'11680,11650'` 과 `'11650,11680'` 은 다르다(순서는 합치지 않는다고 정했다).
7. 실제 핸들러 배선(DB 가 필요 없는 경로만 쓴다). `report` 라우터에서 `/generate` 의 POST 핸들러를 `extractLastHandler` 로 꺼낸다.
   - 기억 채우기: `cache.set(keyOf({}), { report: { coreMessages: ['시험'] } }, 60)`. 끝나면 `finally` 에서 `cache.del([keyOf({})])`.
   - 아래 본문 네 개를 차례로 `await handler({ body, user: undefined }, res, () => {})` 로 부르면 `res.statusCode === 200` 이고 `res.body.fromCache === true` 다. 본문: (a) `BASE` 에 `annualIncome: 9000, workplaceArea: '판교', schoolNeeded: true, extra: 'x'` 를 더한 것, (b) `region` 만 `'  ' + '서울 강남구'.normalize('NFD') + ' '`, (c) `maxBudget: '6.5', myCash: '3'`(글자 숫자), (d) `maxBudget: 6.5004`.
   - 잘못된 입력은 기억과 DB 앞에서 400: `{ body: { maxBudget: 'abc', region: '서울' } }` 와 `{ body: { maxBudget: 6, region: '   ' } }` 가 `400`. 둘은 기억을 건드리기 전에 끝나므로 DB 를 부르지 않는다. `{ body: { maxBudget: 6.5, myCash: 3, region: '서울 강남구' } }` 처럼 기억에 없는 입력은 이 검사에서 부르지 않는다(기억이 비면 DB 를 부르려 한다).
   - 재현 확인: `_sortedInput` 이 남은 옛 코드에서는 (a)(b)(d) 가 기억 미스가 된다. 이 검사가 그것을 잡는지 확인하려면 3단계 (3)의 `_reportCacheKey(userInput, SCORE_VERSION)` 줄을 잠깐 원래 식으로 되돌려 보고 검사가 깨지는지 본 뒤 다시 되돌린다(되돌리고 `git diff` 로 3단계 상태와 같은지 확인한다).

(2) `backend/test/rec-budget-1128.test.js`

준비
- `require.cache` 에 가짜 `../services/propertyService` 를 끼운다: `getAIRecommendations: async (c) => { calls.push(c); return { recommendations: [] }; }`. 그 뒤 `delete require.cache[require.resolve('../routes/properties')]` 하고 다시 읽는다. 끝나면 `finally` 에서 두 캐시 항목을 원래대로 돌린다(`backend/test/audit6-1114.test.js:40-75` 방식).
- `extractLastHandler(router, '/recommend', 'post')`.

검사 3개
1. 거절: `maxBudget` 가 `'abc'`, `''`, `0`, `-1`, `0.05`, `501`, `'1e9'`, `null` 이거나 아예 없을 때, 그리고 본문 자체가 `undefined` 일 때 `res.statusCode === 400` 이고 `calls.length === 0`.
2. 통과: `6.5`, `'6.5'`, `0.1`, `500` 이 `res.statusCode === 200` 이고 `calls` 마지막 항목의 `maxBudget` 이 각각 `6.5`, `6.5`, `0.1`, `500`.
3. 반올림: `6.123456` 이 `calls` 마지막 항목의 `maxBudget === 6.12`.

확인: `cd backend` 뒤
- `$env:TZ='UTC'; node --test test/report-key-1128.test.js` → `ℹ pass 7`, `ℹ fail 0`
- `$env:TZ='UTC'; node --test test/rec-budget-1128.test.js` → `ℹ pass 3`, `ℹ fail 0`

### 6단계: 전체 검증

저장소 루트에서 `npm run verify`.

기존 검사가 실패하면 그 검사가 무엇을 단언하는지 읽는다.
- `userInput.myCash = ...` 한 줄이나 `firstBuyerKnown` 줄, `if (hit) {` 앞뒤의 글자를 찾는 검사(`backend/test/price-same-basis.test.js:129`, `backend/test/report.test.js:524-543`, `:563-580`)가 깨졌다면 3단계에서 그 줄을 건드린 것이다. 줄을 원래대로 되돌린다.
- 추천 예산 `<= 0` 의 옛 동작을 단언하는 검사가 있으면(기준 커밋에서는 찾지 못했다) 새 범위를 기대하도록 고치고 커밋 본문에 파일 이름을 적는다.
- 그 밖의 이유로 실패하면 멈춤 조건이다.

확인: `npm run verify` → exit 0, `ℹ fail 0`, 검사 수(node:test 가 세는 pass 수)가 시작 전보다 정확히 10개 늘었다(새 검사 7 + 3).

## 검사 계획

- 새 검사: `backend/test/report-key-1128.test.js` 7개, `backend/test/rec-budget-1128.test.js` 3개(5단계).
- 함께 돌려 보는 기존 검사(범위에 적은 것): `backend/test/report.test.js`, `backend/test/price-same-basis.test.js`, `backend/test/recommend.test.js`, `backend/test/express5-migration.test.js`(추천 핸들러의 `req.body undefined → 400`, 검증 미들웨어 `validatePropertySearch`), `backend/test/report-pool-region-1127.test.js`, `backend/test/report-cold-retry-1113.test.js`. 마지막 둘은 `fetchCandidateApts` 를 직접 부르므로 이 계획의 영향이 없어야 한다.
- 본보기: `backend/test/express5-migration.test.js:32-80`, `backend/test/audit6-1114.test.js:40-75`.
- 확인: `npm run verify` → 모두 통과.

## 끝났다고 볼 조건

모두 참이어야 한다.

- [ ] `npm run verify` 가 exit 0 이고 `ℹ fail 0`
- [ ] `backend/test/report-key-1128.test.js`(7개)와 `backend/test/rec-budget-1128.test.js`(3개)가 있고 모두 통과한다
- [ ] `grep -n "_sortedInput" backend/routes/report.js` 결과 없음
- [ ] `grep -n "_reportCacheKey(userInput, SCORE_VERSION)" backend/routes/report.js` 한 줄
- [ ] `grep -n "const SCORE_VERSION = 'v4'" backend/routes/report.js` 한 줄(버전을 올리지 않았다)
- [ ] `grep -n "maxBudget <= 0" backend/routes/properties.js` 결과 없음
- [ ] `git diff --stat 759d0ef..HEAD` 에 범위 밖 파일이 없다(`backend/services/propertyService.js`, `backend/middleware/validation.js`, `frontend/` 가 없다)
- [ ] `git status --short` 에 범위 밖 파일이 없다
- [ ] `plans/README.md` 의 220 줄 상태를 고쳤다

## 멈춤 조건

아래에 해당하면 멈추고 보고한다.

- "지금 상태"의 발췌와 실제 코드가 글자까지 다르다(줄 번호만 다른 것은 해당하지 않는다).
- 1단계의 필드 이름 집합에 새 이름이 있다. 보고서가 읽는 새 필드가 생긴 것이라 열쇠에 넣을지 사람이 정해야 한다.
- 1단계 두 번째 명령에서 `annualIncome`, `workplaceArea`, `schoolNeeded` 를 읽는 곳(정리 줄 밖)이 나온다. 그러면 열쇠에서 빼면 안 된다.
- 6단계에서 위 목록 밖의 이유로 기존 검사가 깨진다.
- 5단계 7번 검사의 핸들러 호출이 DB 나 네트워크를 부르려 한다(예: `getSupabaseAdmin` 에서 연결을 시도). 기억 채우기와 열쇠가 어긋났다는 뜻이다. 열쇠 식을 고치려 하지 말고 보고한다.
- 고치려면 범위 밖 파일(`propertyService.js`, `validation.js`, 화면 파일)을 건드려야 한다.
- 추천 쪽에서 `maxBudget` 가 0.1 미만이거나 500 초과인 정상 요청이 실제로 쓰인다는 근거(검사, 화면 코드, 주석)를 발견했다.

## 뒤에 맡을 사람에게

- 열쇠의 해시 입력 모양이 바뀌었으므로 배포 직후에는 이미 기억된 보고서(Redis 에 최대 6시간)는 새 열쇠로 찾지 못해 한 번씩 다시 만들어진다. 옛 항목은 6시간 안에 저절로 사라진다. 보고서 내용(`SCORE_VERSION` 'v4' 가 가리키는 점수와 문구)은 바뀌지 않아서 버전은 올리지 않았다. 올리면 같은 일이 한 번 더 생길 뿐 얻는 것이 없다. 점수나 문구를 바꾸는 계획이 생기면 그때 올린다.
- 보고서가 읽는 `userInput` 필드를 새로 쓰는 변경은 `REPORT_KEY_FIELDS` 와 `_reportKeyInput` 에 같이 더해야 한다. 5단계 3번 검사가 필드 목록 누락을 잡지만, 이름이 바뀌어 목록과 함께 바뀐 경우는 못 잡는다.
- 보고서 지역 글자(`region`)는 자유 입력 최대 40자라 서로 다른 글자마다 열쇠가 따로 생긴다. 로그인한 사용자만 쓸 수 있는 경로(화면의 로그인 안내와 서버 일일 한도 0, `backend/server.js` 의 `/api/report` 연결)라 위험은 낮다고 보지만, `backend/cache.js` 의 `FREE_TEXT_PREFIXES` 에 `report:` 를 넣어 가득 찰 때 먼저 지워지게 할지는 이 계획에서 정하지 않았다(운영 기억 사용량은 확인 불가).
- 추천 요청에서 예산이 범위 밖이면 이제 400 이고, 화면은 이 경우 `HTTP 400` 오류로 처리한다(`frontend/index.html` 추천 요청 뒤의 `!res.ok` 분기). 예산 입력칸에 0.05 나 600 을 직접 쳐 넣은 사용자에게 보이는 안내를 더 친절하게 하려면 화면 계획이 따로 필요하다(화면 파일이라 이 계획에서 뺐다).
- 추천 쪽 `rec:v30:` 열쇠에는 `houseStatus` 등이 정리 없이 들어간다. 이 계획은 예산만 맞췄다. `houseStatus` 의 허용 목록 검사를 추천에도 넣을지는 별도 판단이다.
- 리뷰할 때 볼 것: 3단계에서 72행을 건드리지 않았는지, 2단계의 `lawdCd` 거르기가 `fetchCandidateApts`(1164~1165행)와 같은 규칙인지, `_round2` 를 정리 단계와 열쇠가 같이 쓰는지.
