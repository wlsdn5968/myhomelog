/**
 * LOCAL-OWNER-1128 (plans/216): 다른 계정이 로그인하면 이 기기의 관심 단지를 올리지 않고 비운다.
 * 실행: cd backend && TZ=UTC node --test test/logout-owner-1128.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readIndexHtml } = require('../testSupport/readFrontend');

const html = readIndexHtml();
function fnSrc(name) {
  const a = html.indexOf(`function ${name}(`);
  assert.ok(a > 0, `${name} 를 찾지 못했다`);
  let i = html.indexOf('{', html.indexOf(')', a)), depth = 0;
  for (; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) return html.slice(a, i + 1); }
  }
  throw new Error(`${name} 의 끝을 찾지 못했다`);
}
function lineOf(prefix) {
  const a = html.indexOf(prefix);
  assert.ok(a >= 0, `${prefix} 를 찾지 못했다`);
  const b = html.indexOf('\n', a);
  return html.slice(a, b < 0 ? html.length : b);
}
// LOGOUT-CLEAR-1203: 로그아웃 뒤 주인 없음 표시('-') 상수도 함께 읽는다.
const CONSTS = lineOf('const LOCAL_OWNER_KEY=') + '\n' + lineOf('const _LOCAL_OWNED_KEYS=') + '\n' + lineOf('const LOCAL_OWNER_NONE=') + '\n';

function makeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

// _reconcileLocalOwner 를 가짜 환경에서 실제로 돌린다.
function reconcile(init, userId) {
  const ls = makeStorage(init);
  const calls = { toast: [], render: 0 };
  const env = {
    localStorage: ls, _fnPulled: new Set(['어떤단지']), currentDetail: null,
    renderBookmarks: () => { calls.render++; }, renderFieldNote: () => {},
    toast: (m) => { calls.toast.push(m); },
  };
  const names = ['_getLocalOwner', '_setLocalOwner', '_ownerIsForeign', '_otherAccountLoggedInHere', '_reconcileLocalOwner'];
  const body = CONSTS + names.map(fnSrc).join('\n') + `\nreturn _reconcileLocalOwner(${JSON.stringify(userId)});`;
  const result = new Function('env', `with(env){ ${body} }`)(env);
  return { result, ls, calls, env };
}

// _migrateBookmarksOnce 를 가짜 환경에서 돌려 나간 요청 주소를 모은다.
async function runMigrate({ owner, list }) {
  const ls = makeStorage({ ...(owner ? { mhl_local_owner: owner } : {}), mhl_bookmarks: JSON.stringify(list) });
  const urls = [];
  const env = {
    localStorage: ls, BK_KEY: 'mhl_bookmarks',
    window: { MHL: { auth: { user: { id: 'B' }, session: { access_token: 'tok' } } } },
    getBookmarks: () => JSON.parse(ls.getItem('mhl_bookmarks') || '[]'),
    _authHdr: async (h) => h,
    fetch: async (url) => { urls.push(url); return { ok: true, json: async () => ({ migrated: 1, bookmarks: [] }) }; },
    toast: () => {}, renderBookmarks: () => {}, _deleteBookmarkOnServer: async () => {},
  };
  // fnSrc 는 `async` 접두어를 빼고 자르므로 async 함수로 다시 붙인다.
  const body = CONSTS + ['_getLocalOwner', '_ownerIsForeign'].map(fnSrc).join('\n')
    + '\nasync ' + fnSrc('_migrateBookmarksOnce') + '\nreturn _migrateBookmarksOnce();';
  const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFn('env', `with(env){ ${body} }`)(env);
  return { urls, ls };
}

const ONE = JSON.stringify([{ aptName: '가단지', area: '노원구 상계동', avgPrice: 5 }]);
const ONE_LIST = [{ aptName: '가단지', area: '노원구 상계동', avgPrice: 5 }];

test('주인 표시와 올리기 표시가 없으면(로그인 없이 담은 목록) 이 계정 것으로 삼고 목록은 그대로다', () => {
  const r = reconcile({ mhl_bookmarks: ONE }, 'B');
  assert.equal(r.result, 'adopt');
  assert.equal(r.ls.getItem('mhl_local_owner'), 'B');
  assert.equal(r.ls.getItem('mhl_bookmarks'), ONE);
});

test('주인이 이미 이 계정이면 same 이고 아무것도 바뀌지 않는다', () => {
  const r = reconcile({ mhl_local_owner: 'B', mhl_bookmarks: ONE, mhl_notes: '{"가단지":{"memo":"x"}}' }, 'B');
  assert.equal(r.result, 'same');
  assert.equal(r.ls.getItem('mhl_bookmarks'), ONE);
  assert.equal(r.ls.getItem('mhl_notes'), '{"가단지":{"memo":"x"}}');
  assert.equal(r.calls.toast.length, 0);
  assert.equal(r.env._fnPulled.size, 1);
});

test('주인이 다른 계정이면 관심 단지와 임장 기록만 비우고 기기 설정 알림 일정은 남긴다', () => {
  const r = reconcile({
    mhl_local_owner: 'A', mhl_bookmarks: ONE, mhl_bookmarks_synced_at: '123', mhl_notes: '{"가단지":{"memo":"x"}}',
    mhl_theme: 'dark', mhl_alerts: '{"a":1}', mhl_deals: '[{"b":2}]',
  }, 'B');
  assert.equal(r.result, 'cleared');
  assert.equal(r.ls.getItem('mhl_bookmarks'), null);
  assert.equal(r.ls.getItem('mhl_bookmarks_synced_at'), null);
  assert.equal(r.ls.getItem('mhl_notes'), null);
  assert.equal(r.ls.getItem('mhl_local_owner'), 'B');
  assert.equal(r.ls.getItem('mhl_theme'), 'dark');
  assert.equal(r.ls.getItem('mhl_alerts'), '{"a":1}');
  assert.equal(r.ls.getItem('mhl_deals'), '[{"b":2}]');
  assert.equal(r.calls.toast.length, 1);
  assert.equal(r.env._fnPulled.size, 0);
  assert.ok(r.calls.render >= 1);
});

test('주인이 다른데 지울 것이 비어 있으면 cleared 이되 안내 문구는 없다', () => {
  const r = reconcile({ mhl_local_owner: 'A', mhl_bookmarks: '[]', mhl_notes: '{}' }, 'B');
  assert.equal(r.result, 'cleared');
  assert.equal(r.calls.toast.length, 0);
});

test('주인 표시가 없어도 다른 계정의 올리기 표시만 있으면 앞 계정 것으로 보고 비운다', () => {
  const r = reconcile({ mhl_bookmarks: ONE, 'mhl_bookmarks_migrated:A': '1' }, 'B');
  assert.equal(r.result, 'cleared');
  assert.equal(r.ls.getItem('mhl_bookmarks'), null);
  assert.equal(r.ls.getItem('mhl_local_owner'), 'B');
});

test('주인 표시가 없고 이 계정의 올리기 표시가 있으면 다른 계정 표시가 있어도 adopt 다', () => {
  const r = reconcile({ mhl_bookmarks: ONE, 'mhl_bookmarks_migrated:A': '1', 'mhl_bookmarks_migrated:B': '1' }, 'B');
  assert.equal(r.result, 'adopt');
  assert.equal(r.ls.getItem('mhl_bookmarks'), ONE);
});

test('주인이 다른 목록은 첫 로그인 올리기 요청을 보내지 않는다', async () => {
  const r = await runMigrate({ owner: 'A', list: ONE_LIST });
  assert.deepEqual(r.urls, ['/api/bookmarks']);
  assert.equal(r.ls.getItem('mhl_bookmarks_migrated:B'), null);
  assert.equal(r.ls.getItem('mhl_bookmarks'), '[]');
});

test('대조군: 주인 표시가 없는 목록은 종전처럼 올린 뒤 서버 목록을 받는다', async () => {
  const r = await runMigrate({ owner: '', list: ONE_LIST });
  assert.deepEqual(r.urls, ['/api/bookmarks/migrate', '/api/bookmarks']);
  assert.equal(r.ls.getItem('mhl_bookmarks_migrated:B'), '1');
});

test('글자 검사: 문이 제자리에 있고 로그아웃 동작은 바뀌지 않았다', () => {
  const upd = fnSrc('_updateAuthUi');
  const a = upd.indexOf('_reconcileLocalOwner(session.user.id)');
  assert.ok(a >= 0, '_updateAuthUi 에 _reconcileLocalOwner 호출이 없다');
  assert.ok(a < upd.indexOf('_lastAuthSyncTok'), '주인 맞추기가 토큰 확인보다 앞이어야 한다');
  assert.ok(fnSrc('_pushBookmarksToServer').includes('_ownerIsForeign(A.user.id)'));
  const owned = lineOf('const _LOCAL_OWNED_KEYS=');
  assert.ok(!owned.includes('mhl_theme'));
  assert.ok(owned.includes('mhl_bookmarks') && owned.includes('mhl_notes'));
  const lo = fnSrc('logout');
  assert.ok(!lo.includes('LOCAL_OWNER_KEY') && !lo.includes('removeItem'));
});
