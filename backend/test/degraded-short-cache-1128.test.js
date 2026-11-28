/**
 * DEGRADED-SHORT-CACHE-1128 (plans/218): 일부 조회 실패로 덜 채운 추천과 보고서는 서버 안에만 짧게 기억하고
 * degraded 를 싣는다. 정상 결과의 Redis 저장은 응답 전에 끝낸다.
 */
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

test('모두 성공하면 degraded 가 없고 3시간 기억하며 Redis 저장을 기다린다', async () => {
  const spy = spyRecTtl();
  const rsetTtls = [];
  let finished = false;
  try {
    await _withRecStubs(FIX({}), async (ps) => {
      require('../services/redisCache').rset = async (k, v, ttl) => {
        rsetTtls.push(ttl);
        await new Promise(r => setTimeout(r, 30));
        finished = true;
      };
      const result = await ps.getAIRecommendations(REQ('11350'));
      assert.ok((result.recommendations || []).length >= 1);
      assert.equal('degraded' in result, false);
      assert.equal(finished, true, 'Redis 저장을 기다리지 않았다');
    });
    assert.ok(spy.ttls.includes(10800), `정상 결과가 3시간 기억되지 않았다: ${JSON.stringify(spy.ttls)}`);
    assert.deepEqual(rsetTtls, [10800]);
  } finally { spy.restore(); }
});

test('건축물대장이 2초를 넘기면 degraded 를 싣고 10분만 기억하며 Redis 에 쓰지 않는다', async () => {
  const spy = spyRecTtl();
  const rsetTtls = [];
  try {
    await _withRecStubs({
      lawdCd: '11350', sigungu: '노원구', umdNm: '상계동',
      complexes: [{ name: '느린대장단지', buildYear: 2010, price: 50000, n: 3 }],
      getBuildingTitle: () => new Promise(r => setTimeout(() => r({ hhldCnt: 1500 }), 3500)),
    }, async (ps) => {
      require('../services/redisCache').rset = async (k, v, ttl) => { rsetTtls.push(ttl); };
      const result = await ps.getAIRecommendations(REQ('11350'));
      assert.equal(result.degraded, true);
    });
    assert.ok(spy.ttls.includes(600), `짧은 기억이 아니다: ${JSON.stringify(spy.ttls)}`);
    assert.equal(rsetTtls.length, 0, '덜 채운 결과가 Redis 에 저장됐다');
  } finally { spy.restore(); }
});

test('추천 소스: Redis 저장을 기다리고 이유 표식이 모두 있다', () => {
  const src = read('services/propertyService.js');
  assert.ok(src.includes("await require('./redisCache').rset(cacheKey, result, _recTtl)"));
  assert.ok(!src.includes('.rset(cacheKey, result, _recTtl).catch'));
  assert.ok(src.split("_degradedWhy.add('regionTx')").length - 1 >= 2);
  for (const w of ['aptList', 'txPartial', 'brLate']) {
    assert.ok(src.includes(`_degradedWhy.add('${w}')`), w);
  }
});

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

test('전세 조회가 예외를 던지면 _degraded 에 rent 가 있다', async () => {
  const out = await runCandidates(async () => { throw new Error('가짜 전세 실패'); });
  assert.ok(out._degraded.includes('rent'));
});

test('전세 조회가 일부 달을 못 읽으면 _degraded 에 rent 가 있다', async () => {
  const out = await runCandidates(async () => Object.assign([], { monthsTotal: 6, monthsFailed: ['202606'] }));
  assert.ok(out._degraded.includes('rent'));
});

test('전세 조회가 모두 읽히면 _degraded 에 rent 가 없다', async () => {
  const out = await runCandidates(async () => Object.assign([], { monthsTotal: 6, monthsFailed: [] }));
  assert.ok(!out._degraded.includes('rent'));
});

test('보고서 소스: 짧은 기억, Redis 대기, 이유 표식이 있다', () => {
  const src = read('routes/report.js');
  assert.ok(src.includes("if (!_short) await require('../services/redisCache').rset(cacheKey, out, 21600);"));
  for (const w of ['policy', 'unsold', 'trend']) {
    assert.ok(src.includes(`_degradedParts.add('${w}')`), w);
  }
  assert.ok(src.includes("'_degraded'"));
  assert.ok(src.includes('...(_degradedParts.size ? { degraded: true } : {})'));
  assert.ok(!src.includes("if (!_aiDown) require('../services/redisCache').rset"));
});
