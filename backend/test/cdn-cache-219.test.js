/**
 * CDN-CACHE-1128 (plans/219 1단계): 지역 요약 응답(GET /api/region/dashboard)은 정상일 때만 CDN 이 6시간 기억한다.
 *  예외로 빠진 칸이 있거나 다섯 칸이 모두 비면 no-store. 방문 수 응답(2단계, 4단계)은 운영자 확인 대상이라 바꾸지 않았다.
 * 실행: cd backend && TZ=UTC node --test test/cdn-cache-219.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const region = require('../routes/region');
const cc = region._dashboardCacheControl;
const OK = 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400';

test('정상 요약은 6시간 CDN 기억, 한 칸만 있어도 정상', () => {
  assert.equal(cc({ priceIndex: { v: 1 }, txTrend: [1], unsold: { n: 1 }, netMigration: { n: 1 }, regulation: { status: 'x' } }), OK);
  assert.equal(cc({ priceIndex: null, txTrend: null, unsold: null, netMigration: null, regulation: { status: 'x' } }), OK);
});

test('빠진 칸이 있거나 모두 비었거나 값이 없으면 no-store', () => {
  assert.equal(cc({ regulation: { status: 'x' }, partial: ['unsold'] }), 'no-store');
  assert.equal(cc({ priceIndex: null, txTrend: null, unsold: null, netMigration: null, regulation: null }), 'no-store');
  assert.equal(cc(null), 'no-store');
  assert.equal(cc({ regulation: { status: 'x' }, partial: [] }), OK, '빈 partial 은 정상');
});

test('핸들러가 헤더를 붙이고 400 에는 붙이지 않는다. 방문 수 응답은 그대로다', () => {
  const src = fs.readFileSync(path.join(__dirname, '../routes/region.js'), 'utf8');
  const h = src.slice(src.indexOf("router.get('/dashboard'"));
  assert.ok(h.indexOf("res.set('Cache-Control', dashboardCacheControl(payload));") > h.indexOf('return res.status(400)'));
  const visits = fs.readFileSync(path.join(__dirname, '../routes/visits.js'), 'utf8');
  assert.equal(visits.split("res.set('Cache-Control', 'public, max-age=30, s-maxage=60');").length - 1, 2, '방문 수 기억 시간은 바꾸지 않았다');
});
