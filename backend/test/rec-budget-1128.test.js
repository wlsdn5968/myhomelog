/**
 * REC-BUDGET-1128 (plans/220): 추천 요청의 예산 검증을 보고서와 같은 범위(0.1억에서 500억)로 맞춘다.
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

function mkRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    set() { return this; },
  };
}

function extractLastHandler(routerModule, p, method) {
  const layer = routerModule.stack.find(
    (l) => l.route && l.route.path === p && (!method || (l.route.methods && l.route.methods[method]))
  );
  assert.ok(layer, `${p}(${method || '*'}) 라우트를 router.stack 에서 찾지 못했다`);
  return layer.route.stack[layer.route.stack.length - 1].handle;
}

// 가짜 추천 서비스를 끼우고 라우터를 다시 읽는다. 끝나면 두 캐시 항목을 원래대로 돌린다.
async function withFakeService(fn) {
  const svcPath = require.resolve('../services/propertyService');
  const routePath = require.resolve('../routes/properties');
  const savedSvc = require.cache[svcPath];
  const savedRoute = require.cache[routePath];
  const calls = [];
  const real = require(svcPath);
  require.cache[svcPath] = {
    id: svcPath, filename: svcPath, loaded: true,
    exports: { ...real, getAIRecommendations: async (c) => { calls.push(c); return { recommendations: [] }; } },
  };
  delete require.cache[routePath];
  try {
    const handler = extractLastHandler(require('../routes/properties'), '/recommend', 'post');
    return await fn(handler, calls);
  } finally {
    if (savedSvc) require.cache[svcPath] = savedSvc; else delete require.cache[svcPath];
    if (savedRoute) require.cache[routePath] = savedRoute; else delete require.cache[routePath];
  }
}

test('범위 밖이거나 숫자가 아닌 예산은 400 이고 추천을 부르지 않는다', async () => {
  await withFakeService(async (handler, calls) => {
    for (const maxBudget of ['abc', '', 0, -1, 0.05, 501, '1e9', null, undefined]) {
      const res = mkRes();
      await handler({ body: { maxBudget, region: '서울' } }, res, () => {});
      assert.equal(res.statusCode, 400, `예산 ${String(maxBudget)}`);
    }
    const res = mkRes();
    await handler({ body: undefined }, res, () => {});
    assert.equal(res.statusCode, 400, '본문 없음');
    assert.equal(calls.length, 0);
  });
});

test('범위 안의 예산은 통과하고 값이 그대로 전달된다', async () => {
  await withFakeService(async (handler, calls) => {
    for (const [input, expected] of [[6.5, 6.5], ['6.5', 6.5], [0.1, 0.1], [500, 500]]) {
      const res = mkRes();
      await handler({ body: { maxBudget: input, region: '서울' } }, res, () => {});
      assert.equal(res.statusCode, 200, `예산 ${input}`);
      assert.equal(calls[calls.length - 1].maxBudget, expected);
    }
  });
});

test('소수 셋째 자리부터는 반올림해 전달한다', async () => {
  await withFakeService(async (handler, calls) => {
    const res = mkRes();
    await handler({ body: { maxBudget: 6.123456, region: '서울' } }, res, () => {});
    assert.equal(res.statusCode, 200);
    assert.equal(calls[calls.length - 1].maxBudget, 6.12);
  });
});
