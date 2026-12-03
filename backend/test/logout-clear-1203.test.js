/**
 * LOGOUT-CLEAR-1203 (plans/216 선택지 B, 운영자 승인 2026-12-03): 로그아웃할 때 이 기기의 관심 단지, 임장 기록, 도우미 대화 화면을 비운다.
 *  기다리던 관심 단지 올리기는 먼저 보내고, 올리기가 실패했으면 지울지 묻는다. 비운 뒤 로그인 없이 담은 것은 다음 로그인 계정이 가져간다.
 * 실행: cd backend && TZ=UTC node --test test/logout-clear-1203.test.js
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
const CONSTS = ['const LOCAL_OWNER_KEY=', 'const _LOCAL_OWNED_KEYS=', 'const LOCAL_OWNER_NONE='].map(lineOf).join('\n') + '\n';
function makeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    _m: m,
  };
}
const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;

// logout 을 가짜 환경에서 돌린다. pending: 올리기 예약이 있었는지, pushFails: 그 올리기가 실패하는지, answer: 묻는 창의 대답.
async function runLogout({ pending = false, pushFails = false, answer = true, failedBefore = false } = {}) {
  const ls = makeStorage({
    mhl_local_owner: 'A', mhl_bookmarks: '[{"aptName":"가단지"}]', mhl_bookmarks_synced_at: '1', mhl_notes: '{"가단지":{"memo":"남향"}}',
    mhl_alerts: '[1]', mhl_deals: '[1]', mhl_theme: 'dark',
  });
  const log = [];
  const env = {
    localStorage: ls, currentDetail: null, _fnPulled: new Set(['가단지']),
    window: { MHL: { auth: { ready: true, signOut: async () => { log.push('signOut'); } } } },
    clearTimeout: () => { log.push('clearTimeout'); },
    _pushBookmarksToServer: async () => { log.push('push'); env._bmSyncFailed = pushFails; },
    confirm: (m) => { log.push('confirm:' + m); return answer; },
    newChatSession: (skip) => { log.push('chat:' + skip); },
    closeUserMenu: () => {}, toast: (m) => { log.push('toast:' + m); },
    renderBookmarks: () => { log.push('render'); }, renderFieldNote: () => {},
  };
  env._syncTimer = pending ? 7 : null;
  env._bmSyncFailed = failedBefore;
  const body = CONSTS + ['_setLocalOwner', '_clearLocalOwnedOnLogout'].map(fnSrc).join('\n') + '\nasync ' + fnSrc('logout') + '\nreturn logout();';
  await new AsyncFn('env', `with(env){ ${body} }`)(env);
  return { ls, log, env };
}

test('로그아웃: 관심 단지와 임장 기록을 비우고 주인을 "-" 로, 대화 화면을 새로, 알림과 일정과 설정은 남긴다', async () => {
  const { ls, log, env } = await runLogout();
  assert.ok(log.includes('signOut'));
  for (const k of ['mhl_bookmarks', 'mhl_bookmarks_synced_at', 'mhl_notes']) assert.equal(ls.getItem(k), null, k);
  assert.equal(ls.getItem('mhl_local_owner'), '-');
  for (const k of ['mhl_alerts', 'mhl_deals', 'mhl_theme']) assert.notEqual(ls.getItem(k), null, `${k} 는 서버 사본이 없어 남긴다`);
  assert.equal(env._fnPulled.size, 0);
  assert.ok(log.includes('chat:true'), '대화 화면을 묻지 않고 새로 시작');
  assert.ok(log.includes('render'));
  assert.equal(log[log.length - 1], 'toast:로그아웃했어요', '마지막 안내는 로그아웃');
  assert.ok(!log.some((x) => x.startsWith('confirm')), '실패한 올리기가 없으면 묻지 않는다');
});

test('기다리던 올리기는 로그아웃 전에 보낸다', async () => {
  const { log } = await runLogout({ pending: true });
  assert.ok(log.indexOf('push') >= 0 && log.indexOf('push') < log.indexOf('signOut'));
  assert.ok(log.includes('clearTimeout'));
});

test('올리기가 실패했으면 묻고, 아니요면 로그아웃하지 않고 아무것도 지우지 않는다', async () => {
  const no = await runLogout({ pending: true, pushFails: true, answer: false });
  assert.ok(no.log.some((x) => x.startsWith('confirm:올리지 못한 관심 단지 변경이 있어요')));
  assert.ok(!no.log.includes('signOut'));
  assert.notEqual(no.ls.getItem('mhl_bookmarks'), null);
  assert.equal(no.ls.getItem('mhl_local_owner'), 'A');
  const yes = await runLogout({ failedBefore: true, answer: true });
  assert.ok(yes.log.includes('signOut'));
  assert.equal(yes.ls.getItem('mhl_bookmarks'), null);
});

test('비운 뒤("-") 로그인 없이 담은 목록은 다음에 로그인하는 계정이 가져가고, 올리기를 막지 않는다', () => {
  for (const uid of ['A', 'B']) {
    const ls = makeStorage({ mhl_local_owner: '-', 'mhl_bookmarks_migrated:A': '1', mhl_bookmarks: '[{"aptName":"나단지"}]' });
    const env = { localStorage: ls, _fnPulled: new Set(), currentDetail: null, renderBookmarks: () => {}, renderFieldNote: () => {}, toast: () => {} };
    const names = ['_getLocalOwner', '_setLocalOwner', '_ownerIsForeign', '_otherAccountLoggedInHere', '_reconcileLocalOwner'];
    const r = new Function('env', `with(env){ ${CONSTS}${names.map(fnSrc).join('\n')}\nreturn [_ownerIsForeign(${JSON.stringify(uid)}), _reconcileLocalOwner(${JSON.stringify(uid)})]; }`)(env);
    assert.deepEqual(r, [false, 'adopt'], uid);
    assert.equal(ls.getItem('mhl_bookmarks'), '[{"aptName":"나단지"}]', '로그아웃 뒤 담은 것은 지우지 않는다');
    assert.equal(ls.getItem('mhl_local_owner'), uid);
  }
});

test('올리기 실패 표시: 성공하면 끄고 실패하면 켠다', () => {
  const src = fnSrc('_pushBookmarksToServer');
  assert.ok(src.indexOf("_setSyncBadge('ok');\n    _bmSyncFailed = false;") > 0 || /_setSyncBadge\('ok'\);\r?\n\s*_bmSyncFailed = false;/.test(src));
  assert.match(src, /\} catch\(e\)\{\r?\n\s*_bmSyncFailed = true;/);
  assert.match(html, /let _bmSyncFailed=false;/);
});
