/**
 * ALIAS-PAR-1128 (plans/213 2단계): 별칭 대응표를 첫 쪽 다음부터 4쪽씩 병렬로 읽되, 처리는 쪽 순서대로 해
 *  종전 차례 읽기와 같은 맵을 만든다. 왕복 수가 줄어드는지와 오류 처리(빈 맵, 기억하지 않음)가 그대로인지 본다.
 * 실행: cd backend && TZ=UTC node --test test/alias-par-1128.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

// 행 n 개. 같은 열쇠(이름|동)가 여러 쪽에 걸쳐 다른 단지명으로 나오게 해서 "뒤 쪽이 덮는다" 순서가 결과에 드러나게 한다.
function rows(n) {
  return Array.from({ length: n }, (_, i) => ({
    kapt_code: 'A' + String(100000 + i),
    apt_name: '정식' + i,
    umd_nm: '동' + (i % 7),
    molit_aliases: ['별칭' + (i % 1500), ...(i % 5 === 0 ? ['연도별칭|2001'] : [])],
  }));
}

function withFakeDb(all, { failAt = -1 } = {}) {
  const dbPath = require.resolve('../db/client');
  const txPath = require.resolve('../services/transactionService');
  const saved = { db: require.cache[dbPath], tx: require.cache[txPath] };
  const ranges = [];
  const q = () => {
    const s = {
      select() { return s; }, in() { return s; }, not() { return s; }, neq() { return s; }, order() { return s; },
      range(a, b) {
        ranges.push(a);
        if (a === failAt) return Promise.resolve({ data: null, error: { message: '시험 오류' } });
        return Promise.resolve({ data: all.slice(a, b + 1), error: null });
      },
    };
    return s;
  };
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { hasAdminEnv: () => true, getSupabaseAdmin: () => ({ from: () => q() }) } };
  delete require.cache[txPath];
  const svc = require('../services/transactionService');
  const restore = () => {
    if (saved.db) require.cache[dbPath] = saved.db; else delete require.cache[dbPath];
    if (saved.tx) require.cache[txPath] = saved.tx; else delete require.cache[txPath];
  };
  return { svc, ranges, restore };
}

// 종전 동작(차례 읽기)을 그대로 옮긴 기대값
function sequentialMap(all, parseAlias) {
  const map = new Map();
  for (let from = 0; from < 20000; from += 1000) {
    const data = all.slice(from, from + 1000);
    if (!data.length) break;
    for (const r of data) {
      for (const a of r.molit_aliases) {
        const p = parseAlias(a);
        map.set(p.year ? `${p.name}|${r.umd_nm || ''}|${p.year}` : `${a}|${r.umd_nm || ''}`, r.apt_name);
      }
    }
    if (data.length < 1000) break;
  }
  return map;
}

test('같은 맵: 0, 999, 1000, 2814(서울), 5000, 14000 행', async () => {
  for (const n of [0, 999, 1000, 2814, 5000, 14000]) {
    const all = rows(n);
    const { svc, ranges, restore } = withFakeDb(all);
    try {
      const got = await svc.getAliasCanonicalMap(['11110', '11140', String(n)]); // 묶음 기억 열쇠가 겹치지 않게
      const exp = sequentialMap(all, svc.parseAlias);
      assert.deepEqual([...got.entries()], [...exp.entries()], `${n}행`);
      assert.equal(ranges[0], 0, '첫 쪽은 혼자');
      if (n === 2814) assert.deepEqual(ranges, [0, 1000, 2000, 3000, 4000], '서울: 첫 쪽 뒤 4쪽 한 묶음(왕복 2번)');
    } finally { restore(); }
  }
});

test('뒤 쪽 오류는 종전처럼 그 앞 쪽까지 채운 맵이고 기억하지 않는다. 짧은 쪽 뒤의 오류는 영향 없다', async () => {
  const all = rows(2500);
  {
    // 종전 코드도 첫 쪽을 채운 뒤 두 번째 쪽에서 던지면 채운 맵을 그대로 돌려줬다(로그 문구만 "빈 맵").
    const { svc, ranges, restore } = withFakeDb(all, { failAt: 1000 });
    try {
      const got = await svc.getAliasCanonicalMap(['11110', 'e1']);
      assert.deepEqual([...got.entries()], [...sequentialMap(all.slice(0, 1000), svc.parseAlias).entries()]);
      const n1 = ranges.length;
      await svc.getAliasCanonicalMap(['11110', 'e1']);
      assert.ok(ranges.length > n1, '실패한 결과는 기억하지 않아 다시 묻는다');
    } finally { restore(); }
  }
  {
    // 2500행이면 2000 쪽이 짧은 마지막 쪽이다. 함께 나간 3000 쪽이 오류여도 쓰지 않으므로 결과는 정상.
    const { svc, restore } = withFakeDb(all, { failAt: 3000 });
    try {
      const got = await svc.getAliasCanonicalMap(['11110', 'e2']);
      assert.deepEqual([...got.entries()], [...sequentialMap(all, svc.parseAlias).entries()]);
    } finally { restore(); }
  }
});
