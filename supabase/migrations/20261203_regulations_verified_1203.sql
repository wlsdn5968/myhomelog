-- 20261203_regulations_verified_1203.sql
-- 운영자 실행용(운영 DB 는 운영자가 SQL Editor 에서 실행한다). 작성 2026-12-03 KST.
--
-- 무엇을: regulations_snapshot 두 행의 검증일(source_effective_date)을 2026-11-27 에서 2026-12-03 으로 올린다. 저장값(data)은 바꾸지 않는다. note 끝에 이번 대조 한 문단을 붙인다.
-- 왜: 정책 감지 대기 수(pendingReview)가 4 였다(health 2026-12-02 21:55 UTC 회차, 소스 실패 0/4). 원문을 대조했고 저장값을 바꾸는 발표가 없었다.
--
-- 대조 범위와 근거:
--   네 기관(금융위원회, 국토교통부, 재정경제부, 국세청) 보도자료 목록에서 2026-11-27 ~ 2026-12-03 글 제목 전부를 크롬으로 확인(낱말로 거르지 않음).
--   금융위원회: 12-02 「사잇돌대출 여전업권 출시」 본문은 신용대출(한도 3천만원)만 다룸. 11-30 「금융권 시장안정 긴급 점검회의」(88266),
--     12-02 「채권·자금시장 안정프로그램 관계기관 회의」(88293) 본문에 주택담보, 주담대, LTV, DSR, 스트레스, 가계대출, 가계부채, 규제지역, 토지거래, 전세대출 낱말 0.
--   국토교통부: 대기 글 3건(10월 주택통계, 외국인 보유통계, 허위 광고 적발)은 통계와 단속이고 본문은 첨부(hwpx, pdf)에만 있어 첨부는 읽지 않음.
--     그 밖 11-27~12-03 글 제목에 대출 규제, 규제지역, 토지거래허가 지정이나 연장 없음(서울 전역과 경기 12곳 토지거래허가 2026.12.31 연장 공고는 아직 없음).
--   재정경제부: 11-30 「2026 세제개편안 재경위 전체회의 통과」. 국회 의안정보시스템에서 2026-12-02 본회의 원안가결 확인:
--     소득세법(대안, 2223414), 종합부동산세법(대안, 2223417), 조세특례제한법(대안, 2223419). 모두 공포 전이라 현행 값은 그대로다.
--     이 행에 저장한 값(취득세율, 생애최초 감면, 중개보수, 등기비)은 지방세법과 지방세특례제한법 소관이라 이번 의결과 겹치지 않는다.
--   국세청: 11-27 뒤 글은 12-02 연말정산, 11-30 국세행정포럼 두 건이고 세율 변경 없음.
-- 남은 것: 세 법률이 공포되면 대출 행 additionalRules 의 "양도세 중과" 문장과 정책 변화 카드의 시행일을 공포된 법률 부칙으로 고친다.
--
-- 실행 전 확인(지금 값: 두 행 모두 2026-11-27):
select key, source_effective_date, length(note) as note_len from public.regulations_snapshot order by key;

-- 적용: 지금 값이 위와 같을 때만 바뀐다(다른 사람이 먼저 고쳤으면 0행).
update public.regulations_snapshot
set source_effective_date = '2026-12-03',
    note = coalesce(note, '') || ' | 2026-12-03 확인(금융위, 국토부, 재정경제부, 국세청 보도자료 목록 11-27~12-03 전부, 대출 관련 가능 글 3건 본문 확인): 대출 저장값을 바꾸는 발표 없음. 국토부 통계 첨부는 미확인.'
where key = 'housing_loan_2025'
  and valid_to is null
  and source_effective_date = '2026-11-27';

update public.regulations_snapshot
set source_effective_date = '2026-12-03',
    note = coalesce(note, '') || ' | 2026-12-03 확인: 2026-12-02 국회 본회의 의결(소득세법, 종합부동산세법, 조세특례제한법 대안)은 공포 전이고 취득세와 지방세특례 값과 겹치지 않음. 네 기관 보도자료 11-27~12-03 에 취득세율 변경 발표 없음.'
where key = 'acquisition_tax_2025'
  and valid_to is null
  and source_effective_date = '2026-11-27';

-- 실행 뒤 확인: 두 행 모두 2026-12-03, note 끝 문단이 "2026-12-03 확인" 으로 시작.
select key, source_effective_date, length(note) as note_len, right(note, 90) as note_tail from public.regulations_snapshot order by key;

-- 되돌리기(필요할 때만): 검증일을 이전 값으로 되돌리고 덧붙인 문단을 뗀다.
-- update public.regulations_snapshot set source_effective_date = '2026-11-27', note = regexp_replace(note, ' \| 2026-12-03 확인\(.*$', '') where key = 'housing_loan_2025' and source_effective_date = '2026-12-03';
-- update public.regulations_snapshot set source_effective_date = '2026-11-27', note = regexp_replace(note, ' \| 2026-12-03 확인: .*$', '') where key = 'acquisition_tax_2025' and source_effective_date = '2026-12-03';
