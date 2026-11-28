/**
 * DETAIL-STALE-1128 (plans/217): 단지 상세를 연 뒤 다른 단지를 열거나 닫으면, 늦게 온 이전 응답이 새 화면을 덮지 않는다.
 *  - openAptDetail: 시작할 때 번호(_detailSeq)를 올리고, 기다린 뒤마다 번호가 그대로인지 본다.
 *  - showDetail, cDM: 번호를 올리고 로딩 덮개를 걷는다.
 *  - loadAnalysis, loadFacility, _loadBuildingRegister: 응답이 오면 currentDetail 이 아직 이 단지 객체인지 본다.
 * 실행: cd backend && TZ=UTC node --test test/detail-stale-1128.test.js
 */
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
    nodes, calls, gates, mk, shown: [], currentDetail: null, _detailSeq: 0,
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

test('늦게 온 A 의 응답은 그 사이 연 B 화면을 덮지 않고 단지 정보 요청도 보내지 않는다', async () => {
  const env = makeEnv();
  const { openAptDetail } = load(env, ['openAptDetail']);
  const gate = deferred();
  env.gates.set('aptName=A', gate);
  const pa = openAptDetail(R('A'));
  await openAptDetail(R('B'));
  gate.ok();
  await pa;
  assert.deepEqual(env.shown, ['B']);
  assert.equal(env.calls.filter((u) => u.includes('aptName=A') && u.includes('/search/facility')).length, 0);
});

test('응답이 오기 전에 모달을 닫으면 다시 열리지 않고 로딩 덮개도 남지 않는다', async () => {
  const env = makeEnv();
  const { openAptDetail, cDM } = load(env, ['openAptDetail', 'cDM']);
  const gate = deferred();
  env.gates.set('aptName=A', gate);
  const pa = openAptDetail(R('A'));
  cDM();
  gate.ok();
  await pa;
  assert.deepEqual(env.shown, []);
  assert.equal(env.nodes.dmLoading.style.display, 'none');
});

test('회귀: 방해가 없으면 종전처럼 열리고 로딩 덮개를 걷는다', async () => {
  const env = makeEnv();
  const { openAptDetail } = load(env, ['openAptDetail']);
  await openAptDetail(R('A'));
  assert.deepEqual(env.shown, ['A']);
  assert.equal(env.nodes.dmLoading.style.display, 'none');
});

async function runAnalysis({ switchTo, reject }) {
  const env = makeEnv();
  const log = [];
  env.renderAnalysis = () => { log.push('ok'); };
  env.renderAnalysisFallback = () => { log.push('fallback'); };
  const gate = deferred();
  if (reject) env.fetch = () => gate.promise.then(() => { throw new Error('x'); });
  else env.gates.set('/analysis?', gate);
  const { loadAnalysis } = load(env, ['loadAnalysis']);
  const A = { aptName: 'A', area: '', avgPrice: 5 };
  const B = { aptName: 'B', area: '', avgPrice: 6 };
  env.currentDetail = A;
  const pr = loadAnalysis(A);
  if (switchTo === 'B') env.currentDetail = B;
  if (switchTo === 'closed') env.currentDetail = null;
  gate.ok();
  await pr;
  return log;
}

test('loadAnalysis 성공 경로: 다른 단지로 바뀌었거나 닫았으면 그리지 않고, 그대로면 그린다', async () => {
  assert.deepEqual(await runAnalysis({ switchTo: 'B' }), []);
  assert.deepEqual(await runAnalysis({ switchTo: 'closed' }), []);
  assert.deepEqual(await runAnalysis({}), ['ok']);
});

test('loadAnalysis 실패 경로: 다른 단지로 바뀌었으면 대체 화면도 그리지 않고, 그대로면 그린다', async () => {
  assert.deepEqual(await runAnalysis({ switchTo: 'B', reject: true }), []);
  assert.deepEqual(await runAnalysis({ reject: true }), ['fallback']);
});

test('loadFacility: 기다리는 사이 다른 단지로 바뀌면 기본정보 상자와 학교 요청을 건드리지 않는다', async () => {
  async function run(switchAway) {
    const env = makeEnv();
    const schools = [];
    env.nodes.facilityBox = env.mk();
    env.nodes.altAptBox = env.mk();
    env._loadFacilitySchools = (p) => { schools.push(p.aptName); };
    const gate = deferred();
    env.gates.set('/search/facility?', gate);
    const { loadFacility } = load(env, ['loadFacility']);
    const p = { aptName: 'A', sigungu: '', umdNm: '' };
    env.currentDetail = p;
    const pr = loadFacility(p);
    if (switchAway) env.currentDetail = { aptName: 'B' };
    gate.ok();
    await pr;
    return { schools, display: env.nodes.facilityBox.style.display };
  }
  const away = await run(true);
  assert.deepEqual(away.schools, []);
  assert.equal(away.display === undefined ? '' : away.display, '');
  const same = await run(false);
  assert.deepEqual(same.schools, ['A']);
});

test('소스 계약: 번호 변수, 시작과 닫기, 기다린 뒤 확인, 건축물대장 확인이 제자리에 있다', () => {
  assert.match(html, /^let _detailSeq=0;/m);
  assert.equal((html.match(/^let _detailSeq=0;/gm) || []).length, 1);
  const sd = fnSrc('showDetail').slice(0, 600);
  assert.ok(sd.includes('_detailSeq++') && sd.includes('dmLoading'));
  const cdm = fnSrc('cDM');
  assert.ok(cdm.includes('_detailSeq++') && cdm.includes('dmLoading'));
  const oad = fnSrc('openAptDetail');
  assert.equal(oad.split('const _seq = ++_detailSeq;').length - 1, 1);
  assert.equal(oad.split('if (_seq !== _detailSeq) return;').length - 1, 3);
  const a = html.indexOf('const _loadBuildingRegister = async');
  const b = html.indexOf("document.getElementById('t6').innerHTML = (() => {");
  assert.ok(a > 0 && b > a, '_loadBuildingRegister 범위를 찾지 못했다');
  assert.equal(html.slice(a, b).split('currentDetail !== p').length - 1, 2);
});
