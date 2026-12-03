/**
 * 지역 대시보드 — "한 화면에 그 동네 시장 전체" (블룸버그 Phase 2 / Sprint TTTTTT)
 *
 * GET /api/region/dashboard?lawdCd=11680  (또는 ?name=강남구)
 *
 * 6칸 구성 — 전부 **공식 통계 실측치만**. 판단어·예측 없음(절대 룰 ①②).
 *   ① 가격지수 추이   R-ONE 부동산원 (매매·전세, 월)      ← 신규
 *   ② 거래량 추이     자체 molit DB 월별 집계              ← 기존 재사용
 *   ③ 미분양 추이     KOSIS                                 ← 기존 재사용
 *   ④ 평당가(연차별)  자체 molit 집계                       ← 기존 재사용
 *   ⑤ 규제 상태       regulations_snapshot                  ← 기존 재사용
 *   ⑥ (예정) 인구 순이동 — 운영자 data.go.kr 승인 후
 *
 * 설계 원칙:
 *   - 각 칸은 독립 graceful — 하나가 실패해도 나머지는 나온다. 실패한 칸은 **null 로 생략**
 *     (틀린 값·추정치 대신 미표시. Sprint PPPPPP 의 교훈).
 *   - 지역 식별은 **lawd_cd 우선**. 이름은 표시용일 뿐 판정 근거로 쓰지 않는다
 *     ('중구'·'서구' 동명 — Sprint PPPPPP P0 재발 방지).
 *   - AI 호출 0 · DB 스키마 변경 0 · 외부는 무료 공공 API + 6h 캐시.
 */
const express = require('express');
const cache = require('../cache');
const logger = require('../logger');
const { LAWD_CODES, LAWD_CODE_TO_NAME, RETIRED_LAWD_CODES } = require('../services/transactionService');

const router = express.Router();
const TTL = 6 * 3600;

/** 입력(lawdCd 또는 name) → { lawdCd, name } 정규화. 이름은 표시용. */
function resolveRegion({ lawdCd, name }) {
  const code = String(lawdCd || '').trim();
  // AUDIT2-1111 (보안 점검 run-2): 객체를 허용 목록으로 쓸 때 constructor 같은 상속 키가 통과하지 않게 자기 키만 본다.
  if (code && Object.hasOwn(LAWD_CODE_TO_NAME, code)) return { lawdCd: code, name: LAWD_CODE_TO_NAME[code] };
  const n = String(name || '').trim();
  if (n) {
    // 정확 키 일치만 허용 — 부분일치는 동명 오매칭 위험(‘중구’)이라 쓰지 않는다.
    if (Object.hasOwn(LAWD_CODES, n)) return { lawdCd: String(LAWD_CODES[n]), name: n };
  }
  return null;
}

/**
 * REGION-PAGE-2026-08-29 (Sprint NNNNNNN-31): 대시보드 조립을 함수로 분리했다.
 *   서버렌더 지역 페이지(/region/:lawdCd)가 **같은 함수**를 쓴다 — 사본 금지
 *   (취득세 tier 사본 2개가 3주간 갈렸던 이력).
 * @param {{lawdCd:string,name:string}} region  resolveRegion 의 결과
 * @returns {object} payload — 캐시 읽기/쓰기까지 이 함수가 담당한다
 */
async function buildDashboard(region) {
  const ck = `region:dash:v3:${region.lawdCd}`; // v3 — 미분양 sido 수정 반영(구 캐시의 unsold:null 재사용 방지)
  // CACHE-2026-07-25 (Sprint TTTTTT-3, 실측): Vercel 서버리스는 요청마다 다른 인스턴스일 수 있어
  //   node-cache(인메모리)만으로는 재요청도 콜드였다 — 병렬화 후 재측정에서 캐시 히트가 4.1s 로
  //   콜드와 동일. Sprint AAAAAA 가 추천 경로에 쓴 것과 같은 **Redis 2차 캐시**를 적용해
  //   인스턴스 간 공유. Redis 미설정 시 rget/rset 이 no-op → 기존 동작으로 자연 폴백.
  const memHit = cache.get(ck);
  if (memHit !== undefined && memHit) return memHit;
  try {
    const rHit = await require('../services/redisCache').rget(ck);
    if (rHit) { cache.set(ck, rHit, TTL); return rHit; }
  } catch (_) { /* Redis 실패는 무시하고 계산 경로로 */ }

  const started = Date.now();
  // REGION-PARTIAL-1118 (2차 감사 발견 22): 원천이 예외로 실패한 칸도 '자료 없음'과 같은 null 이 되어 6시간 메모리와 Redis 에 굳었다.
  //   예외가 난 칸 이름을 모아, 하나라도 있으면 짧게(5분) 이 인스턴스에만 기억하고 Redis 와 지역 페이지 CDN 에는 굳히지 않는다.
  const _failed = [];
  const [priceIndex, txTrend, unsold, netMigration, regulation] = await Promise.all([
    // ① R-ONE 가격지수 (신규)
    (async () => {
      try { return await require('../services/roneService').getRegionIndex(region.lawdCd, { months: 6 }); }
      catch (_e) { _failed.push('priceIndex'); return null; }
    })(),
    // ② 월별 거래량 + ④ 연차별 평당가 — 자체 DB (report.js 와 동일 소스·캐시 공유)
    (async () => {
      try {
        const { getRegionRecentTransactions } = require('../services/transactionService');
        const txs = await getRegionRecentTransactions(region.lawdCd, 6);
        if (!txs || !txs.length) return null;
        const byMonth = {};
        for (const t of txs) {
          const ym = `${t.dealYear}${String(t.dealMonth).padStart(2, '0')}`;
          byMonth[ym] = (byMonth[ym] || 0) + 1;
        }
        const months = Object.keys(byMonth).sort().map(ym => ({ ym, n: byMonth[ym] }));
        return { months, note: '최근 월은 신고 지연으로 집계 중일 수 있어요', source: '국토교통부 실거래 신고' };
      } catch (_e) { _failed.push('txTrend'); return null; }
    })(),
    // ③ KOSIS 미분양
    // UNSOLD-FIX-2026-08-08 (Sprint BBBBBBB-2, 라이브 실측): 첫 인자를 '' 로 넘겨 sido 매칭이 항상
    //   실패 → 이 칸이 **무조건 null** 이었다(강남 실측 unsold:false). 시도는 lawd_cd 앞 2자리로
    //   유도한다(이름 판정 금지 원칙 유지 — 코드가 근거, 이름은 KOSIS 응답 키 조합용일 뿐).
    (async () => {
      try {
        const SIDO_BY_PREFIX = { 11: '서울', 26: '부산', 27: '대구', 28: '인천', 29: '광주', 30: '대전',
          31: '울산', 36: '세종', 41: '경기', 42: '강원', 51: '강원', 43: '충북', 44: '충남',
          45: '전북', 46: '전남', 47: '경북', 48: '경남', 50: '제주' };
        const sido = SIDO_BY_PREFIX[region.lawdCd.slice(0, 2)] || '';
        return await require('../services/kosisService').getUnsoldTrend(sido, region.name);
      } catch (_e) { _failed.push('unsold'); return null; }
    })(),
    // ⑥ 인구 순이동 — KOSIS 국내인구이동통계(Sprint YYYYYY, 실호출로 명세 확정 후 배선)
    //    ★ lawd_cd 를 그대로 키로 쓴다(KOSIS C1 = 우리 lawd_cd 5자리 동일) — 이름 매칭 없음.
    (async () => {
      try {
        const { getNetMigration } = require('../services/kosisService');
        let mig = await getNetMigration(region.lawdCd);
        // CITY-FALLBACK-2026-08-12 (Sprint KKKKKKK-12, 라이브 실측): **시 산하 일반구는 이 칸이
        //   전부 비어 있었다** — KOSIS 인구이동에 구 단위 행이 없기 때문(안양시만안구·청주시상당구
        //   null, 단일 구인 해운대구는 정상). 상위 시 코드(행안부 체계상 앞 4자리+'0' — 안양시
        //   41170·청주시 43110)로 폴백하되, **시 단위 수치임을 basis 에 명시**한다(단정 없는 표기).
        //   상위 코드마저 KOSIS 에 없으면 종전대로 null → 칸 생략. 폴백은 이름이 '○○시…구' 형태일
        //   때만 — 군(끝자리 0)·광역 구는 parentCd 가 자기 자신이라 애초에 발동하지 않는다.
        if (!mig) {
          const parentCd = region.lawdCd.slice(0, 4) + '0';
          const cityName = (String(region.name || '').match(/^(.+?시)/) || [])[1];
          if (parentCd !== region.lawdCd && cityName) {
            mig = await getNetMigration(parentCd);
            if (mig) mig.basis = `${cityName} 전체 기준(구 단위 미공표) · ${mig.basis}`;
          }
        }
        return mig;
      } catch (_e) { _failed.push('netMigration'); return null; }
    })(),
    // ⑤ 규제 상태 — 스냅샷 기준(서울은 lawd_cd 11 prefix 로 확정, 그 외는 스냅샷 키워드)
    (async () => {
      // REG-BY-LAWD-2026-08-29 (Sprint NNNNNNN-31): 문자열 `region.name.includes(kw)` 판정을 폐기하고
      //   **lawd_cd 집합**으로 바꿨다. 이 이름은 LAWD_CODE_TO_NAME 이라 시도 접두가 떨어져 있어
      //   '중구'(6곳)·'서구'(4곳)가 전부 같은 문자열이다 — 지금 키워드로는 우연히 충돌이 없지만
      //   (전수 시뮬레이션 2026-08-29: 15/15 정확, 오탐 0) 규제 목록에 '중구'가 한 번만 들어와도 깨진다.
      //   이 값은 이제 공개 지역 페이지 118개에 그대로 실린다 — 우연에 기대면 안 된다.
      try {
        const { getRegulatedLawdCodes } = require('../services/regulationsService');
        const { codes, seoulRegulated } = await getRegulatedLawdCodes();
        if (codes.has(String(region.lawdCd))) {
          return {
            status: '규제지역',
            basis: (seoulRegulated && String(region.lawdCd).startsWith('11')) ? '서울 전 지역' : region.name,
          };
        }
        return { status: '고시된 규제지역 목록에 없음', basis: null }; // 단정하지 않음 — "비규제" 라고 쓰지 않는다
      } catch (_e) { _failed.push('regulation'); return null; }
    })(),
  ]);

  const payload = {
    region: { lawdCd: region.lawdCd, name: region.name },
    priceIndex,   // null 이면 프론트에서 해당 칸 생략
    txTrend,
    unsold,
    netMigration,
    regulation,
    generatedAt: new Date().toISOString(),
    ...(_failed.length ? { partial: _failed } : {}), // REGION-PARTIAL-1118: 예외로 빠진 칸(자료가 없어 빈 칸과 구별)
    disclaimer: '공식 통계 수치를 정리한 정보이며, 매수·매도 추천이나 가격 예측이 아닙니다.',
  };
  logger.info({
    src: 'region-dash', lawdCd: region.lawdCd,
    has: { priceIndex: !!priceIndex, txTrend: !!txTrend, unsold: !!unsold, netMigration: !!netMigration, regulation: !!regulation },
    ms: Date.now() - started,
  }, '지역 대시보드 조립');

  if (_failed.length) {
    cache.set(ck, payload, 300); // REGION-PARTIAL-1118: 일시 오류를 6시간 굳히지 않는다
  } else {
    cache.set(ck, payload, TTL);
    require('../services/redisCache').rset(ck, payload, TTL).catch(() => {}); // 인스턴스 간 공유(fire-and-forget)
  }
  return payload;
}

/**
 * REGION-MENU-2026-08-30 (Sprint OOOOOOO, 운영자 "경기는 시 자체도 이상하게 되어 있고, 동탄도 없어"):
 *   프론트 지역 칩이 **손으로 적은 52개 문자열**이었다. LAWD_CODES 는 122개인데
 *   칩으로 도달 가능한 시군구는 **56개뿐**(pickRegions 로 전수 계산) — 적재된 실거래
 *   448,508건 중 **194,951건(43.5%)이 선택 자체가 불가능**했다(동탄 9,784건 포함).
 *   목록을 손으로 관리하는 한 지역이 늘 때마다 다시 어긋난다 → **LAWD_CODES 에서 파생**한다.
 *
 *   ⚠ 칩은 이름이 아니라 `lawdCd` 를 실어 보낸다 — 이 저장소가 6회 겪은 "이름 문자열로
 *     행정구역 판정" 결함 계열을 원천 차단한다([[region-judgment-by-lawdcd]]).
 *   ⚠ 이미 폐지된 코드(RETIRED_LAWD_CODES)는 뺀다 — 고르면 신규 거래가 0인 곳이다.
 */
/**
 * MENU-EMPTY-2026-08-30 (Sprint OOOOOOO): 메뉴에 있는데 **실거래가 0건**인 시군구를 뺀다.
 *   전수조사에서 인천 옹진군(28720)이 4개 조건 모두 "데이터 조회 실패" 안내카드를 냈다
 *   (molit_transactions 0행 — 섬 지역이라 아파트 거래 자체가 없다). 고를 수 있게 해놓고
 *   고르면 실패를 보여주는 건 지역을 늘린 것의 반대 효과다.
 *   ⚠ 실측 결과 **옹진군 하나뿐**이다 — 나머지 118곳은 최근 6개월 20건 이상.
 *   ⚠ fail-open: 조회가 실패하면 **전부** 내보낸다(상위집합). 빈 목록을 캐시에 굳히는 사고를
 *     이미 겪었다([[degraded-response-cached-at-edge]]) — 열화 시에는 짧은 캐시만 준다.
 */
const MENU_TX_CACHE_KEY = 'region:menu:activeLawd:v1';
async function activeLawdCodes() {
  const cache = require('../cache');
  const hit = cache.get(MENU_TX_CACHE_KEY);
  if (hit !== undefined) return hit;
  try {
    const { getSupabaseAdmin } = require('../db/client');
    const admin = getSupabaseAdmin();
    if (!admin) return null;
    const since = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
    const { data, error } = await admin
      .rpc('active_lawd_codes', { since_date: since });
    if (error) throw error;
    const set = new Set((data || []).map(r => String(r.lawd_cd)));
    if (!set.size) throw new Error('빈 결과');
    cache.set(MENU_TX_CACHE_KEY, set, 21600); // 6h
    return set;
  } catch (e) {
    logger.warn({ err: e.message }, '지역 메뉴: 활성 시군구 조회 실패 — 전체 노출(fail-open)');
    return null;
  }
}

// SIDO-2026-09-28 (Plan 125): /menu·menuEntryForLawd 가 함께 쓰는 시도 코드 접두 표.
const SIDO = {
  '11': '서울', '41': '경기', '28': '인천', '26': '부산', '27': '대구',
  '30': '대전', '31': '울산', '36': '세종', '43': '충북',
};
/**
 * REGION-MENU-EXTRACT-2026-09-28 (Plan 125): `/menu` 핸들러 안에서만 계산되던 광역·라벨 규칙을
 *   모듈 수준 순수 함수로 뽑았다 — `/region/:lawdCd` 상세 CTA(regionPage.js) 가 앱 딥링크
 *   (`?region=<광역> <세부>`, restoreSearchFromUrl() 이 그 형식을 그대로 파싱)에 쓸 라벨을
 *   **같은 규칙**으로 만들어야 한다. 사본을 두면 이 저장소가 반복 겪은 "두 곳이 갈리는" 결함이
 *   재발한다(취득세 tier 사본 2개가 3주간 갈렸던 이력 — 위 44행 주석 참고).
 *   ⚠ 출력 계약은 바꾸지 않았다 — `/menu` 핸들러는 이 함수 결과에 active 필터·정렬·캐시 헤더를
 *   그대로 얹어 종전과 바이트 동일한 JSON 을 낸다(회귀 고정: backend/test/region-deeplink.test.js).
 * @param {string} code  lawd_cd (5자리 문자열)
 * @returns {{wide:string,label:string}|null}  퇴역 코드·시도 표에 없음·이름 없음이면 null
 */
function menuEntryForLawd(code) {
  const c = String(code || '');
  if (RETIRED_LAWD_CODES.has(c)) return null;
  const sido = SIDO[c.slice(0, 2)];
  const label = LAWD_CODE_TO_NAME[c];
  if (!sido || !label) return null;
  // 프론트 광역 탭은 서울·경기·인천·지방 4개다 — 그 외 시도는 '지방' 아래에 시도명을 붙여 모은다.
  const wide = ['서울', '경기', '인천'].includes(sido) ? sido : '지방';
  // '고양시덕양구' → '고양시 덕양구' (시+구 결합형에만 공백. priceRecordsService.regionLabel 과 같은 규칙)
  const pretty = label.replace(/^([가-힣]{2,}시)([가-힣]+[구군])$/, '$1 $2');
  const shown = wide === '지방' ? `${sido} ${pretty}` : pretty;
  return { wide, label: shown };
}

router.get('/menu', async (req, res) => {
  const active = await activeLawdCodes();
  const groups = new Map();
  for (const code of new Set(Object.values(LAWD_CODES).map(String))) {
    if (active && !active.has(code)) continue; // 실거래 0건 — 고르면 실패만 보게 된다
    const entry = menuEntryForLawd(code);
    if (!entry) continue; // 퇴역 코드·시도 표에 없음·이름 없음
    if (!groups.has(entry.wide)) groups.set(entry.wide, []);
    groups.get(entry.wide).push({ label: entry.label, lawdCd: code });
  }
  for (const arr of groups.values()) arr.sort((a, b) => a.label.localeCompare(b.label, 'ko'));
  const out = ['서울', '경기', '인천', '지방'].filter(w => groups.has(w))
    .map(w => ({ wide: w, items: groups.get(w) }));
  // LAWD_CODES 는 코드 상수라 실패 경로가 없다 — 열화 캐시([[degraded-response-cached-at-edge]]) 위험 없음.
  // 활성 시군구 조회가 열화됐을 때는 상위집합(전체)을 내보내므로 그 응답을 하루씩 굳히지 않는다
  //   ([[degraded-response-cached-at-edge]]). 목록 자체는 LAWD_CODES 파생이라 절대 비지 않는다.
  res.set('Cache-Control', active
    ? 'public, max-age=0, s-maxage=86400, stale-while-revalidate=604800'
    : 'public, max-age=0, s-maxage=300');
  res.json({ groups: out, total: out.reduce((n, g) => n + g.items.length, 0), filtered: !!active });
});

// CDN-CACHE-1128 (plans/219 1단계): 정상 요약은 CDN 이 6시간 기억하고(재검증 24시간) 함수 호출을 줄인다.
//   [왜] 이 응답은 헤더가 없어 열 때마다 함수가 돌았다. 서버 렌더 지역 페이지(regionPage.js)는 이미 같은 값을 쓴다.
//   [어떻게] 예외로 빠진 칸(partial)이 있거나 다섯 칸이 모두 비었으면 CDN 에 굳히지 않는다([[degraded-response-cached-at-edge]]).
//   그 응답은 buildDashboard 가 이 인스턴스에서 5분만 기억하므로 DB 와 외부 조회가 몰리지 않는다.
//   방문 수 응답(visits.js, 계획 219 2단계와 4단계)은 화면의 "실시간" 글자 변경이 운영자 확인 대상이라 이번에 하지 않았다.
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

// GWCHECK-REMOVED-2026-08-08 (Sprint AAAAAAA-5→6): 임시 진단 라우트 `_gwcheck` 삭제(1c7890a 에서 추가).
//   실측 결론: 프로덕션(icn1)발 **더미 키 'test' 요청조차 400 INVALID_REQUEST_PARAMETER code=10** —
//   비 AWS IP(브라우저·curl·로컬 Node 동일 형태)는 전부 정상 403/30. ⇒ 08-02 장애는 키·코드가 아니라
//   **data.go.kr 게이트웨이의 발신 IP(AWS/Vercel 대역) 거부**. 재진단 필요 시 git history 에서 되살린다.

// KOSISCHK-REMOVED-2026-07-25 (Sprint YYYYYY): 임시 검증 endpoint `_kosischk` 삭제.
//   목적(인구이동 통계표의 itmId·objL·prdSe 확정)을 달성했고, 확정 명세는 kosisService 주석과
//   memory/popmove-api-pairwise-blocked 에 기록했다. 재검증이 필요하면 git history 에서 되살린다.
//   ⚠ 이 표에서 배운 것: **objL2 를 넣으면 err21** (미분양표는 반대로 objL2 누락 시 err20) —
//     표마다 분류 단계가 달라 파라미터 조합은 표별 실호출로만 확정된다.

module.exports = router;
// 서버렌더 지역 페이지가 재사용한다(사본 금지).
module.exports.buildDashboard = buildDashboard;
module.exports.resolveRegion = resolveRegion;
module.exports.menuEntryForLawd = menuEntryForLawd;
module.exports._dashboardCacheControl = dashboardCacheControl; // 테스트용(CDN-CACHE-1128)
