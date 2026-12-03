/**
 * LOGOUT-CLEAR-1203 (plans/216 선택지 B, 운영자 승인 2026-12-03): 로그아웃할 때 이 기기의 관심 단지, 임장 기록, 도우미 대화 화면을 비운다.
 *  진행 중이거나 기다리던 올리기(관심 단지, 임장 기록)를 먼저 끝내고, 실패한 것이 있으면 지울지 묻는다.
 *  비운 뒤 로그인 없이 담은 것은 다음 로그인 계정(같은 계정 포함)이 올려서 가져간다.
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
  };
}
const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
const NOTES = '{"가단지":{"memo":"남향"}}';

// logout 을 가짜 환경에서 돌린다.
//  pending: 관심 단지 올리기 예약이 있었는지, pushFails: 그 올리기가 실패하는지, answer: 묻는 창의 대답,
//  inflightMs: 이미 진행 중인 올리기가 끝나는 시간, notePending/noteFailed: 임장 기록 올리기 상태.
async function runLogout({ pending = false, pushFails = false, answer = true, failedBefore = false, inflightMs = 0, notePending = 0, noteFailed = false } = {}) {
  const ls = makeStorage({
    mhl_local_owner: 'A', mhl_bookmarks: '[{"aptName":"가단지"}]', mhl_bookmarks_synced_at: '1', mhl_notes: NOTES,
    mhl_alerts: '[1]', mhl_deals: '[1]', mhl_theme: 'dark',
  });
  const log = [];
  const env = {
    localStorage: ls, currentDetail: null, _fnPulled: new Set(['가단지']),
    window: { MHL: { auth: { ready: true, signOut: async () => { log.push('signOut'); } } } },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: () => { log.push('clearTimeout'); },
    _pushBookmarksToServer: async () => { log.push('push'); env._bmSyncFailed = pushFails; },
    confirm: (m) => { log.push('confirm:' + m); return answer; },
    newChatSession: (skip) => { log.push('chat:' + skip); },
    closeUserMenu: () => {}, toast: (m) => { log.push('toast:' + m); },
    renderBookmarks: () => { log.push('render'); }, renderFieldNote: () => {},
  };
  env._syncTimer = pending ? 7 : null;
  env._bmSyncFailed = failedBefore;
  env._syncInflight = inflightMs > 0;
  if (inflightMs > 0) setTimeout(() => { log.push('inflightDone'); env._syncInflight = false; }, inflightMs);
  env._fnSyncPending = notePending;
  if (notePending) setTimeout(() => { log.push('noteDone'); env._fnSyncPending = 0; }, 150);
  env._fnSyncFailed = noteFailed;
  const body = CONSTS + ['_setLocalOwner', '_clearLocalOwnedOnLogout'].map(fnSrc).join('\n')
    + '\nasync ' + fnSrc('_flushBookmarkSync') + '\nasync ' + fnSrc('logout') + '\nreturn logout();';
  await new AsyncFn('env', `with(env){ ${body} }`)(env);
  return { ls, log, env };
}
const asked = (log) => log.some((x) => x.startsWith('confirm:'));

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
  assert.ok(!asked(log), '실패한 올리기가 없으면 묻지 않는다');
});

test('기다리던 관심 단지 올리기는 로그아웃 전에 보낸다', async () => {
  const { log } = await runLogout({ pending: true });
  assert.ok(log.indexOf('push') >= 0 && log.indexOf('push') < log.indexOf('signOut'));
  assert.ok(log.includes('clearTimeout'));
});

test('올리기가 실패했으면 묻고, 아니요면 로그아웃하지 않고 아무것도 지우지 않는다', async () => {
  const no = await runLogout({ pending: true, pushFails: true, answer: false });
  assert.ok(no.log.some((x) => x.startsWith('confirm:올리지 못한 관심 단지나 임장 기록 변경이 있어요')));
  assert.ok(!no.log.includes('signOut'));
  assert.notEqual(no.ls.getItem('mhl_bookmarks'), null);
  assert.equal(no.ls.getItem('mhl_local_owner'), 'A');
  const yes = await runLogout({ failedBefore: true, answer: true });
  assert.ok(yes.log.includes('signOut'));
  assert.equal(yes.ls.getItem('mhl_bookmarks'), null);
});

test('반증 검토 1번: 올리는 중이면 끝나기를 기다린 뒤 남은 예약을 보내고 로그아웃한다', async () => {
  const { log } = await runLogout({ pending: true, inflightMs: 250 });
  assert.ok(log.indexOf('inflightDone') >= 0 && log.indexOf('inflightDone') < log.indexOf('push'), log.join(','));
  assert.ok(log.indexOf('push') < log.indexOf('signOut'));
  assert.ok(!asked(log));
});

test('반증 검토 5번: 임장 기록 올리기를 기다리고, 실패한 기록이 있으면 묻는다', async () => {
  const ok = await runLogout({ notePending: 1 });
  assert.ok(ok.log.indexOf('noteDone') >= 0 && ok.log.indexOf('noteDone') < ok.log.indexOf('signOut'), ok.log.join(','));
  assert.ok(!asked(ok.log));
  const bad = await runLogout({ noteFailed: true, answer: false });
  assert.ok(asked(bad.log));
  assert.ok(!bad.log.includes('signOut'));
  assert.equal(bad.ls.getItem('mhl_notes'), NOTES);
});

function reconcile(init, uid) {
  const ls = makeStorage(init);
  const env = { localStorage: ls, _fnPulled: new Set(), currentDetail: null, renderBookmarks: () => {}, renderFieldNote: () => {}, toast: () => {} };
  const names = ['_getLocalOwner', '_setLocalOwner', '_ownerIsForeign', '_otherAccountLoggedInHere', '_reconcileLocalOwner'];
  const r = new Function('env', `with(env){ ${CONSTS}${names.map(fnSrc).join('\n')}\nreturn [_ownerIsForeign(${JSON.stringify(uid)}), _reconcileLocalOwner(${JSON.stringify(uid)})]; }`)(env);
  return { r, ls };
}

test('비운 뒤("-") 담은 목록은 다음에 로그인하는 계정이 가져가고 올리기를 막지 않는다', () => {
  for (const uid of ['A', 'B']) {
    const { r, ls } = reconcile({ mhl_local_owner: '-', 'mhl_bookmarks_migrated:A': '1', mhl_bookmarks: '[{"aptName":"나단지"}]' }, uid);
    assert.deepEqual(r, [false, 'adopt'], uid);
    assert.equal(ls.getItem('mhl_bookmarks'), '[{"aptName":"나단지"}]', '로그아웃 뒤 담은 것은 지우지 않는다');
    assert.equal(ls.getItem('mhl_local_owner'), uid);
    // 반증 검토 3번: 같은 계정(A)이 다시 로그인해도 올리기 표시를 지워 첫 로그인 올리기가 다시 돈다(서버는 upsert 라 지우지 않는다)
    assert.equal(ls.getItem('mhl_bookmarks_migrated:' + uid), null, `${uid}: 올리기 표시`);
  }
});

test('임장 기록 올리기는 진행 수를 세고 실패를 남기며, 관심 단지 올리기는 성공과 실패를 표시한다', () => {
  const fn = fnSrc('_syncFieldNote');
  assert.match(fn, /_fnSyncPending\+\+;/);
  assert.match(fn, /finally \{ _fnSyncPending--; \}/);
  assert.match(fn, /if \(!r\.ok\) _fnSyncFailed = true;/);
  const push = fnSrc('_pushBookmarksToServer');
  assert.match(push, /_setSyncBadge\('ok'\);\r?\n\s*_bmSyncFailed = false;/);
  assert.match(push, /\} catch\(e\)\{\r?\n\s*_bmSyncFailed = true;/);
  assert.match(html, /let _bmSyncFailed=false;/);
  assert.match(html, /let _fnSyncPending=0, _fnSyncFailed=false;/);
});
