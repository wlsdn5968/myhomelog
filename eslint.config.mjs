// LINT-MINIMAL-2026-08-16 (Plan 020) — **정확성 규칙만** 켜는 최소 린트 설정
//
// 왜 도입하나:
//   계획 010 의 결함 B(`fetch` 옵션 객체에 `signal` 키가 두 번 → 90s 타임아웃 의도가 죽고
//   180s 가 적용)는 표준 규칙 `no-dupe-keys` 하나면 잡혔을 결함인데 CI 를 그냥 통과했다.
//   중복 키는 **문법적으로 합법**이라 `node --check` 도 `new Function()` 도 절대 못 잡는다.
//
// 도입 전에 실측했다 (2026-08-16, eslint 10.8.1):
//   · backend/routes·services·jobs·middleware + scripts + api  → **에러 0**
//   · frontend/index.html 인라인 JS(6블록)                      → **에러 1**(의도된 게이트, 아래 참조)
//   즉 "11,070행 프론트에서 위반이 대량으로 나올 것"이라던 사전 추정은 **틀렸다**.
//   고쳐야 할 기존 부채가 없으므로 baseline·점진 적용 전략 없이 바로 켤 수 있다.
//
// 설계 원칙:
//   1) **스타일 규칙은 켜지 않는다.** 들여쓰기·따옴표·세미콜론은 전부 무규칙 유지.
//      목적은 "코드 취향 통일"이 아니라 **버그 클래스 차단** 하나뿐이다.
//   2) 규칙을 추가할 때는 "이 규칙이 없어서 실제로 사고가 났는가"를 근거로 삼는다.
//      늘리고 싶으면 기존 코드에서 위반 수를 먼저 실측할 것(대량이면 도입 보류).
//   3) 경고는 CI 를 막지 않는다(에러만 막는다). 스타일 논쟁으로 배포가 멈추면 안 된다.
export default [
  {
    // ── 백엔드/스크립트/서버리스 진입점 (CommonJS) ──
    files: ['backend/**/*.js', 'scripts/**/*.js', 'api/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      globals: {
        require: 'readonly', module: 'writable', exports: 'writable',
        process: 'readonly', console: 'readonly', Buffer: 'readonly',
        __dirname: 'readonly', __filename: 'readonly',
        setTimeout: 'readonly', clearTimeout: 'readonly',
        setInterval: 'readonly', clearInterval: 'readonly',
        AbortSignal: 'readonly', fetch: 'readonly', URL: 'readonly',
        // NO-UNDEF-2026-08-17 (Sprint MMMMMMM-14): no-undef 를 켜면서 실측으로 확인된 Node 내장.
        URLSearchParams: 'readonly', TextEncoder: 'readonly', TextDecoder: 'readonly',
        atob: 'readonly', btoa: 'readonly',
      },
    },
    linterOptions: {
      // backend/jobs/retention.js 에 `no-console` 용 disable 주석이 남아 있는데 그 규칙을
      // 켜지 않아 "unused directive" 경고가 뜬다. 무해한 잔재라 프로덕션 파일을 건드리지
      // 않고 경고만 끈다(에러가 아니므로 CI 에는 애초에 영향이 없다).
      reportUnusedDisableDirectives: 'off',
    },
    rules: {
      // ★ 실사고 클래스 — 리팩터링이 남긴 **매달린 참조**
      //   2026-08-17 에 같은 날 두 건을 잡았다:
      //   ① chatDataRouter._market 이 교체 후 옛 변수(`sorted`)를 계속 참조 → 시세 답변이
      //      router_error 로 죽었다. `node --check` 도 `new vm.Script()` 도 못 잡는다(문법은 합법).
      //   ② backend/routes/kakao.js 가 acfd032(SSOT 리팩터링)에서 **선언만 지워진** 상수를
      //      계속 참조 → 카카오 알림 OAuth 의 state 서명이 통째로 죽어 있었다(무증상 3개월).
      //   globals 는 위에서 실측으로 채웠고 이 규칙 도입 시점 위반은 **0** 이다.
      'no-undef': 'error',
      // NO-EMPTY-2026-09-05 (감사 P2-12): 빈 catch 44곳이 실패를 소리 없이 삼켰다 — 열화 응답이 엣지에 굳은 사고의
      //   원인 추적을 막은 것도 `catch(_){}` 였다. 삼켜야 하면 **왜 삼키는지 주석**을 남긴다(주석이 있으면 통과).
      //   도입 시점 위반 0 (44곳 전부 주석 또는 logger.warn 으로 전환).
      'no-empty': ['error', { allowEmptyCatch: false }],
      // ★ 실사고 클래스 — 중복 키/인자/분기
      'no-dupe-keys': 'error',
      'no-dupe-args': 'error',
      'no-dupe-else-if': 'error',
      'no-duplicate-case': 'error',
      // 죽은 코드·자기대입 — 의도와 실제가 갈린 신호
      'no-unreachable': 'error',
      'no-self-assign': 'error',
      'no-func-assign': 'error',
      // 조건문 실수
      'no-cond-assign': 'error',
      'no-unsafe-negation': 'error',
      'use-isnan': 'error',
      'valid-typeof': 'error',
      // 호출/배열 실수
      'no-obj-calls': 'error',
      'no-sparse-arrays': 'error',
      'no-setter-return': 'error',
    },
  },
  {
    // ── frontend/*.html 에서 뽑아낸 인라인 <script> (scripts/extract-inline-js.js) ──
    //   .lint-tmp/<base>-block<N>.js 는 원본 줄번호를 보존한다(앞을 개행으로 패딩) → 에러 줄번호를
    //   그대로 frontend/<base>.html 의 줄번호로 읽으면 된다.
    //   MULTI-HTML-2026-08-28: index.html 외에 billing·terms·privacy·refund.html 도 대상이다
    //   (그전까지 그 4개는 로컬 lint·CI 어디서도 검사되지 않았다 — 결제 코드가 그 안에 있다).
    // SPLIT-1116 (plans/202): index.html 에서 옮긴 일반 스크립트(frontend/js)도 같은 규칙으로 본다.
    files: ['.lint-tmp/**/*.js', 'frontend/js/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: {
        window: 'readonly', document: 'readonly', location: 'readonly',
        localStorage: 'readonly', sessionStorage: 'readonly', navigator: 'readonly',
        console: 'readonly', fetch: 'readonly', alert: 'readonly', confirm: 'readonly',
        setTimeout: 'readonly', clearTimeout: 'readonly',
        setInterval: 'readonly', clearInterval: 'readonly',
        requestAnimationFrame: 'readonly', AbortSignal: 'readonly', AbortController: 'readonly',
        URL: 'readonly', URLSearchParams: 'readonly', FormData: 'readonly', Blob: 'readonly',
        naver: 'readonly', kakao: 'readonly', Sentry: 'readonly',
        // NO-UNDEF-2026-08-17 (Sprint MMMMMMM-14): 실측으로 확인된 브라우저 내장.
        history: 'readonly', MutationObserver: 'readonly', ResizeObserver: 'readonly',
        Notification: 'readonly', prompt: 'readonly',
        getComputedStyle: 'readonly', // FOCUS-TRAP-2026-08-20: 브라우저 내장(window.getComputedStyle) — 실존 전역
        atob: 'readonly', btoa: 'readonly', TextEncoder: 'readonly', TextDecoder: 'readonly',
        L: 'readonly',              // Leaflet (지도 라이브러리, 외부 <script src>)
        // MULTI-HTML-2026-08-28: billing.html 을 린트 대상에 넣으면서 실측된 외부 SDK 전역 2개.
        //   둘 다 frontend/billing.html 의 <script src> 로 로드된다(212·214행) — 오타가 아니다.
        supabase: 'readonly',       // @supabase/supabase-js UMD
        TossPayments: 'readonly',   // 토스페이먼츠 v2 standard SDK
        // ⚠ refreshQuota 는 **다른 인라인 블록에 선언된 우리 함수**다. classic script 는 전역을
        //   공유하므로 런타임엔 정상이지만(호출부도 typeof 가드가 있다), 블록별로 뽑아 린트하는
        //   이 설정에서는 알 수 없다. 진짜 오타를 놓치지 않으려면 이런 크로스블록 참조만 명시한다.
        refreshQuota: 'readonly',
      },
    },
    rules: {
      // 백엔드 블록과 동일 — 매달린 참조 차단(위 블록의 도입 근거 주석 참조).
      //   ⚠ 한쪽만 켜면 반대쪽 오타가 그대로 통과한다(계약 테스트가 두 블록을 함께 본다).
      'no-undef': 'error',
      'no-dupe-keys': 'error',
      'no-dupe-args': 'error',
      'no-dupe-else-if': 'error',
      'no-duplicate-case': 'error',
      'no-unreachable': 'error',
      'no-self-assign': 'error',
      'no-func-assign': 'error',
      'no-cond-assign': 'error',
      'no-unsafe-negation': 'error',
      'use-isnan': 'error',
      'valid-typeof': 'error',
      'no-obj-calls': 'error',
      'no-sparse-arrays': 'error',
      'no-setter-return': 'error',
    },
  },
  {
    // SPLIT-1116 (plans/202 1단계): 본체 스크립트가 부르는 frontend/js/swap-checklist.js 의 함수.
    //   일반 스크립트는 전역을 함께 쓰므로 실행에는 문제가 없다. 린트가 파일을 따로 보기 때문에 적어 준다(2026-11-16 린트 출력으로 센 이름).
    files: ['.lint-tmp/**/*.js'],
    languageOptions: { globals: { _dclFromTimeline: 'readonly', _dclOpen: 'readonly', _swpRender: 'readonly', _polOpen: 'readonly', _polRecent: 'readonly',
      // SPLIT-1117 (plans/202 2단계): frontend/js/calc.js 의 계산 함수
      _pickTierRate: 'readonly', _pickTierRateUnder: 'readonly', computePolicyLoan: 'readonly', _loanBaseRate: 'readonly', calcLoanLimitsPure: 'readonly', calcInputProblem: 'readonly',
      calcHoldingTaxes: 'readonly', _sqmToPy: 'readonly', PYEONG_M2: 'readonly',
      // SPLIT-1118 (plans/202 4단계): frontend/js/data.js 의 자료 상수
      POLICY_TIMELINE: 'readonly', PERSONAS: 'readonly', FN_CHECKS: 'readonly',
      // SPLIT-1119 (plans/202 4단계 둘째 묶음): frontend/js/subs.js 의 청약 함수
      loadSubs: 'readonly',
      // SPLIT-1120 (plans/202 4단계 셋째 묶음): frontend/js/briefing.js 의 브리핑 함수(2026-11-20 린트 출력으로 센 이름)
      loadNews: 'readonly', renderBriefing: 'readonly',
      // SPLIT-1127 (plans/202 4단계 넷째 묶음): frontend/js/chat.js 의 도우미 함수(2026-11-27 린트 출력으로 센 이름)
      closeChatHistory: 'readonly',
      // LOGOUT-CLEAR-1203 (plans/216 선택지 B): 본체 logout 이 로그아웃 뒤 대화 화면을 비울 때 부른다
      newChatSession: 'readonly' } },
  },
  {
    // SPLIT-1127: chat.js 가 실행 시점에 부르는 본체의 함수와 값(2026-11-27 린트 출력으로 센 23개). 세 값은 chat.js 가 바꾼다.
    files: ['frontend/js/chat.js'],
    languageOptions: { globals: { chatH: 'writable', chatLd: 'writable', _chatSessionId: 'writable',
      CFG: 'readonly', _authHdr: 'readonly', _chatBudgetSearch: 'readonly', _closeAiPanel: 'readonly', _escHtml: 'readonly', _logSearch: 'readonly',
      _relTime: 'readonly', _rpOverlay: 'readonly', _syncQuotaFromRes: 'readonly', closeDrawer: 'readonly', currentDetail: 'readonly', gct: 'readonly',
      getBookmarks: 'readonly', gt: 'readonly', openQuotaModal: 'readonly', props: 'readonly', sv: 'readonly', toast: 'readonly', toggleRpOverlay: 'readonly' } },
  },
  {
    // SPLIT-1120: briefing.js 가 실행 시점에 부르는 본체의 함수와 값(2026-11-20 린트 출력으로 센 11개).
    files: ['frontend/js/briefing.js'],
    languageOptions: { globals: { CFG: 'readonly', _dispAptName: 'readonly', _escHtml: 'readonly', _fmtSgg: 'readonly', _jsonAttr: 'readonly',
      _kstMD: 'readonly', _popRows: 'readonly', dDayLabel: 'readonly', fmtSubsDate: 'readonly', healthJson: 'readonly', toast: 'readonly' } },
  },
  {
    // SPLIT-1119: subs.js 가 실행 시점에 부르는 본체의 함수와 값.
    files: ['frontend/js/subs.js'],
    languageOptions: { globals: { CFG: 'readonly', _escHtml: 'readonly', fmtSubsDate: 'readonly', dDayLabel: 'readonly' } },
  },
  {
    // 반대 방향: swap-checklist.js 가 실행 시점에 부르는 본체의 함수와 값.
    files: ['frontend/js/swap-checklist.js'],
    languageOptions: { globals: {
      _escHtml: 'readonly', renderDealDays: 'readonly', getDeals: 'readonly', calcLTV: 'readonly', REGION_MENU: 'readonly',
      isRegFront: 'readonly', _loanBaseRate: 'readonly', toast: 'readonly', sv: 'readonly', cp: 'readonly', dc: 'readonly',
      currentDetail: 'readonly', _repAreaOf: 'readonly', cDM: 'readonly',
    } },
  },
  {
    // SPLIT-1117: calc.js 가 실행 시점에 부르는 본체의 함수(공시 금리 보관값 읽기).
    files: ['frontend/js/calc.js'],
    languageOptions: { globals: { _polRate: 'readonly' } },
  },
];
