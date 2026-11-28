/**
 * REPORT-KEY-1128 (plans/220): 보고서 기억 열쇠는 보고서가 실제로 읽는 11개 필드만, 같은 모양으로 고쳐서 만든다.
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const report = require('../routes/report');
const cache = require('../cache');

const BASE = {
  maxBudget: 6.5, myCash: 3, region: '서울 강남구', lawdCd: '11680', houseStatus: '무주택',
  isFirstBuyer: false, firstBuyerKnown: true, pyeong: '전체', priority: '환금성', kidPlan: '없음', stayYears: '5~10년',
};
const keyOf = (o) => report._reportCacheKey({ ...BASE, ...o }, 'v4');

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

test('열쇠 모양', () => {
  assert.match(keyOf({}), /^report:v4:noai:[0-9a-f]{16}$/);
});

test('읽지 않는 값과 모르는 키는 열쇠를 바꾸지 않는다', () => {
  assert.equal(keyOf({ annualIncome: 9000, workplaceArea: '판교', schoolNeeded: true, junk: 'x' }), keyOf({}));
  const reversed = {};
  for (const k of Object.keys(BASE).reverse()) reversed[k] = BASE[k];
  assert.equal(report._reportCacheKey(reversed, 'v4'), keyOf({}));
});

test('읽는 11개 필드는 하나만 바뀌어도 열쇠가 달라진다', () => {
  const changes = {
    maxBudget: 7, myCash: null, region: '서울 서초구', lawdCd: '11650', houseStatus: '1주택', isFirstBuyer: true,
    firstBuyerKnown: false, pyeong: '중형 23~33평', priority: '학군', kidPlan: '초등', stayYears: '10년+',
  };
  const base = keyOf({});
  for (const [k, v] of Object.entries(changes)) {
    assert.notEqual(keyOf({ [k]: v }), base, `${k} 가 열쇠에 반영되지 않는다`);
  }
  assert.deepEqual(Object.keys(changes).sort(), [...report.REPORT_KEY_FIELDS].sort());
  assert.deepEqual(Object.keys(report._reportKeyInput(BASE)).sort(), [...report.REPORT_KEY_FIELDS].sort());
});

test('지역 글자는 NFC 와 trim 으로 같은 열쇠가 된다', () => {
  assert.equal(keyOf({ region: '  ' + '서울 강남구'.normalize('NFD') + ' ' }), keyOf({ region: '서울 강남구' }));
});

test('숫자는 소수 둘째 자리로 맞추고, 자기자본 미입력과 0 은 구분한다', () => {
  assert.equal(keyOf({ maxBudget: 6.5004 }), keyOf({ maxBudget: 6.5 }));
  assert.notEqual(keyOf({ maxBudget: 6.51 }), keyOf({ maxBudget: 6.5 }));
  assert.notEqual(keyOf({ myCash: null }), keyOf({ myCash: 0 }));
});

test('지역 코드는 5자리 숫자만 남기고 순서는 합치지 않는다', () => {
  assert.equal(keyOf({ lawdCd: ' 11680 ' }), keyOf({ lawdCd: '11680' }));
  assert.equal(keyOf({ lawdCd: 'abc' }), keyOf({ lawdCd: '' }));
  assert.notEqual(keyOf({ lawdCd: '11680,11650' }), keyOf({ lawdCd: '11650,11680' }));
});

test('실제 핸들러: 같은 보고서는 기억에서 나오고 잘못된 입력은 400', async () => {
  const handler = extractLastHandler(report, '/generate', 'post');
  const key = keyOf({});
  cache.set(key, { report: { coreMessages: ['시험'] } }, 60);
  try {
    const bodies = [
      { ...BASE, annualIncome: 9000, workplaceArea: '판교', schoolNeeded: true, extra: 'x' },
      { ...BASE, region: '  ' + '서울 강남구'.normalize('NFD') + ' ' },
      { ...BASE, maxBudget: '6.5', myCash: '3' },
      { ...BASE, maxBudget: 6.5004 },
    ];
    for (const body of bodies) {
      const res = mkRes();
      await handler({ body, user: undefined }, res, () => {});
      assert.equal(res.statusCode, 200, JSON.stringify(body));
      assert.equal(res.body && res.body.fromCache, true, `기억에서 나오지 않았다: ${JSON.stringify(body)}`);
    }
    for (const body of [{ maxBudget: 'abc', region: '서울' }, { maxBudget: 6, region: '   ' }]) {
      const res = mkRes();
      await handler({ body, user: undefined }, res, () => {});
      assert.equal(res.statusCode, 400, JSON.stringify(body));
    }
  } finally {
    cache.del([key]);
  }
});
