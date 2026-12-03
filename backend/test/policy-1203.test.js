/**
 * POLICY-1203: 2026.12.2 국회 본회의가 의결한 세법 대안 세 건(종합부동산세법, 소득세법, 조세특례제한법)을 정책 변화에 넣었다.
 *  숫자는 국회 의안정보시스템 의안 상세의 "대안의 주요내용" 원문(2026-12-03 크롬으로 확인)에서 옮겼다. 공포 전이라 '예정'이고 시행일은 비워 둔다.
 * 실행: cd backend && TZ=UTC node --test test/policy-1203.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validate, SRC_HOSTS } = require('../../scripts/build-policy-data');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/policy-changes.json'), 'utf8'));
const one = (word) => {
  const xs = data.items.filter((i) => i.date === '2026-12-02' && i.title.includes(word));
  assert.equal(xs.length, 1, word);
  return xs[0];
};

test('세 카드: 예정, 국회, 시행일 비움, 공포 전 안내, 출처는 의안정보시스템', () => {
  assert.deepEqual(validate(data), []);
  assert.ok(SRC_HOSTS.includes('likms.assembly.go.kr'));
  for (const w of ['종합부동산세법', '소득세법 개정', '조세특례제한법']) {
    const it = one(w);
    assert.equal(it.status, '예정');
    assert.equal(it.org, '국회');
    assert.equal(it.effective, null, '공포 전이라 시행일을 지어내지 않는다');
    assert.equal(it.checked, '2026-12-03');
    assert.match(it.note, /공포 전/);
    assert.ok(it.src.length === 1 && it.src[0].startsWith('https://likms.assembly.go.kr/bill/bi/billDetailPage.do?billId=PRC_'));
  }
});

test('숫자는 원문 그대로', () => {
  const c = one('종합부동산세법');
  for (const w of ['14억 원', '12억 원', '6억 원', '4억 원', '70%', '2028년도']) assert.ok(c.after.includes(w), w);
  const i = one('소득세법 개정');
  for (const w of ['5%p', '10%p', '15%p', '4%~30%', '3%~15%', '2,500만 원', '30억 원']) assert.ok(i.after.includes(w), w);
  const s = one('조세특례제한법');
  for (const w of ['2029.12.31', '1,400만 원', '17%', '5,500만 원', '60세']) assert.ok(s.after.includes(w), w);
});

test('정부안 카드는 끝남, 관련 카드에 의결 사실을 덧붙임, 화면에 국회 출처 이름', () => {
  const find = (t) => data.items.find((x) => x.title === t);
  assert.equal(find('2026년 세제개편안').status, '종료');
  assert.match(find('조정대상지역 다주택자 양도세 중과 다시 적용').note, /2026\.12\.2 국회 본회의/);
  assert.match(find('세컨드홈 세제 특례 확대(지방 건설투자 보강방안)').note, /2029\.12\.31/);
  const js = fs.readFileSync(path.join(__dirname, '../../frontend/js/policy.js'), 'utf8');
  assert.match(js, /'likms\.assembly\.go\.kr': '국회 의안정보'/);
  const pub = fs.readFileSync(path.join(__dirname, '../../frontend/js/policy-data.js'), 'utf8');
  assert.ok(pub.includes('다주택자 양도세 중과 한시 완화와 장기거주 소득공제'), 'policy-data.js 를 다시 만들었다');
});
