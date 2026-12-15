# VoiceMap 평가자 설문 (rater-survey)

참가자가 아닌 평가자가 **목소리 클립만 듣고** 평가하는 설문 사이트와 관리자 화면. 사용자 연구(앱 안의 참가자 설문)와 별개로, 다음 두 주장을 외부 평가로 뒷받침하기 위한 것.

| 파트 | 평가자가 하는 일 | 뒷받침하는 주장 |
|---|---|---|
| 적합도 평가 | 캐릭터 설정을 읽고 참가자들이 만든 최종 목소리를 하나씩 들으며 7점 두 문항(캐릭터에 어울림, 게임에 쓸 만큼 자연스러움)에 답함. 어느 도구로 만든 목소리인지 모름 | H2 결과물 적합도(자기 보고의 한계 보완) |
| 방향 듣기 | 같은 목소리를 축 방향으로 펼친 두 클립을 듣고 "어느 쪽이 더 묵직하고 낮은가 / 거칠고 허스키한가"를 고름(2지선다) | 축이 사람 귀에도 그 방향으로 들린다(시스템 타당성) |

정적 사이트(GitHub Pages)라 응답은 Google Apps Script를 거쳐 Google 스프레드시트에 쌓이고, 관리자 화면이 토큰으로 불러와 브라우저 안에서 통계를 계산함.

## 1. 폴더 구성

| 경로 | 내용 | 공개 |
|---|---|---|
| `index.html`, `js/survey.js` | 평가자 설문 화면 | 공개 |
| `admin.html`, `js/admin.js` | 관리자 화면(응답 현황, 통계, CSV 내보내기) | 공개(자료는 토큰과 비공개 키가 있어야 보임) |
| `js/stats.js` | 통계 함수(정확 Wilcoxon, Hodges–Lehmann, 이항 검정, Clopper–Pearson, ICC) | 공개 |
| `js/config.js` | 설정. **배포 전에 `ENDPOINT_URL`을 채움** | 공개 |
| `stimuli/manifest.json`, `stimuli/audio/` | 설문 자료. 클립 id와 캐릭터만 있고 도구 정보는 없음 | 공개 |
| `../rater-survey_private/key.json` | 조건 키(클립 → 참가자·도구, 쌍 → 정답 파일). 사이트 폴더 **밖**에 생김 | **비공개. 절대 올리지 않음** |
| `apps_script/Code.gs` | 응답 저장소(Apps Script) | 스프레드시트에 붙여 넣음 |
| `tools/build_stimuli.py` | 서버 세션 폴더 → 설문 자료 + 조건 키 | |
| `tools/make_demo_sessions.py` | 데모용 가짜 세션(시험용) | |

GitHub 저장소에는 `stimuli/`(음성과 manifest)가 들어 있지 않음. 사이트가 동작하려면 `stimuli/` 폴더를 통째로 올려야 함.
- 먼저 시험하려면: 로컬 `rater-survey/stimuli/`의 **데모 자료**(합성 신호음, 화면 위에 "데모 자료" 띠가 보임)를 올림.
- 실제 평가: 4절로 만든 `stimuli/`로 바꿔 올림.
- 올리는 방법: `git add stimuli && git commit && git push`, 또는 GitHub 저장소 화면의 Add file → Upload files에 `stimuli` 폴더를 끌어다 놓음(폴더 구조가 그대로 유지됨).

## 2. 응답 저장소 만들기 (Apps Script, 10분)

1. Google 스프레드시트를 새로 만듦(이름 예: VoiceMap 평가자 응답).
2. 메뉴 확장 프로그램 → Apps Script → `apps_script/Code.gs` 내용을 통째로 붙여 넣고 저장.
3. 왼쪽 톱니바퀴(프로젝트 설정) → 스크립트 속성 추가 → 이름 `ADMIN_TOKEN`, 값은 길고 추측하기 어려운 문자열.
4. 오른쪽 위 배포 → 새 배포 → 유형 "웹 앱" → 실행 사용자 "나", 액세스 권한 "모든 사용자" → 배포 → 권한 승인.
5. 나온 웹 앱 주소(`https://script.google.com/macros/s/…/exec`)를 복사.
6. 확인: 브라우저에서 `<주소>?action=ping`을 열면 `{"ok":true,…}`가 나와야 함.

`Code.gs`를 고친 뒤에는 배포 → 배포 관리 → 수정 → 버전 "새 버전"으로 다시 배포해야 반영됨(주소는 그대로).

## 3. 사이트 배포 (GitHub Pages)

1. `js/config.js`의 `ENDPOINT_URL`에 2절의 주소를 넣고 커밋.
2. GitHub 저장소 Settings → Pages → Source "Deploy from a branch" → 브랜치 `main`, 폴더 `/ (root)` → Save.
3. 1~2분 뒤 `https://<계정>.github.io/<저장소>/`가 설문, `…/admin.html`이 관리자 화면.
4. 데모 자료 상태에서 본인이 한 번 끝까지 응답해 보고, 관리자 화면에서 그 응답이 보이는지 확인.

무료 계정의 GitHub Pages는 공개 저장소에서만 켜짐. 공개 저장소에는 설문 클립(합성 목소리)이 공개되므로, 조건 키가 올라가지 않았는지 꼭 확인. 웹 화면 업로드에는 `.gitignore`가 적용되지 않으므로 키는 사이트 폴더 밖(`rater-survey_private/`)에 둠.

## 4. 실제 자료로 바꾸기

### 4.1 방향 듣기 자료 (참가자 세션 전에 가능)

1. 공개 서버의 진행자 화면에서 **시험용 세션**을 만들고, 그 링크로 들어가 과제 화면에서 설명을 서로 다르게 6번 넣어 후보를 만듦. 높낮이와 질감이 고르게 퍼지도록 고름. 예시:
   - 가늘고 높은 20대 남자 목소리
   - 아주 낮고 거친 60대 남자 목소리
   - 차분하고 부드러운 40대 남자 목소리
   - 허스키하고 낮은 30대 남자 목소리
   - 밝고 맑은 10대 후반 남자 목소리
   - 굵고 탁한 50대 남자 목소리
2. 후보마다 둘레 8개가 자동으로 펼쳐질 때까지 기다림(펼치기가 끝나야 양 끝 파일이 생김).
3. 서버의 `<VOICEMAP_ROOT>/app_data/sessions/` 폴더를 통째로 내려받음.
4. 이 폴더에서 실행:

```bash
python3 tools/build_stimuli.py --sessions <내려받은 sessions 폴더> --parts axis
```

특정 세션만 쓰려면 `--axis-sessions s_xxxx,s_yyyy`. 기준 목소리 수는 `--axis-seeds 6`(축마다 6쌍, 총 12쌍).

### 4.2 적합도 자료 (참가자 세션이 끝난 뒤)

본 세션이 모두 끝나면 `sessions/` 폴더를 다시 받아 두 파트를 함께 만듦.

```bash
python3 tools/build_stimuli.py --sessions <sessions 폴더>
```

- 시험용·제외 세션은 자동으로 빠짐. 시간 초과로 고른 목소리가 없는 과제나 한 도구만 있는 참가자는 경고로 알려 줌.
- 실행할 때마다 클립 번호를 새로 섞고 자료 버전이 바뀜. **평가자에게 링크를 보낸 뒤에는 다시 실행하지 않음**(버전이 바뀌면 이전 응답과 조건 키가 맞지 않음).
- 끝나면 `stimuli/`만 커밋·푸시(또는 웹 화면에서 `stimuli` 폴더 업로드). 조건 키는 `rater-survey_private/key.json`에 생기며, 본인 컴퓨터와 팀 드라이브 같은 비공개 장소에만 둠.

### 4.3 평가 진행

- 평가자에게 `https://<계정>.github.io/<저장소>/?r=R01`처럼 번호를 붙인 링크를 한 명씩 보냄(번호는 R01, R02…).
- 한 PC에서 여러 명이 차례로 할 때는 다음 사람 링크 끝에 `&new=1`을 붙이면 이전 기록을 지우고 새로 시작함.
- 파트를 나눠 진행하려면 `?part=axis` 또는 `?part=fit`. 같은 평가자가 두 번에 나눠 해도 됨.
- 제출이 실패하면 평가자 화면에 "응답 파일 내려받기"가 있음. 받은 파일은 관리자 화면에서 그대로 불러올 수 있음.

## 5. 분석 규칙 (결과를 보기 전에 정한 것)

관리자 화면 `admin.html`에서 웹 앱 주소, `ADMIN_TOKEN`, 조건 키(`rater-survey_private/key.json`)를 넣으면 아래가 계산됨. 토큰과 키는 브라우저 밖으로 나가지 않음.

**평가자 포함 기준.** 조건별 결과를 보기 전에 응답 현황 표에서 정함. 기본으로 빠지는 것: 다른 연구 id, 자료 버전이 다른 응답, 데모 응답, 같은 평가자 번호의 이전 제출. "반복 클립 점수 차 ≥ 3"은 표시만 하고 자동으로 빼지 않음.

**적합도.**
- 반복 클립은 일관성 확인용이라 분석에서 첫 응답만 씀.
- 클립 점수 = 포함한 평가자 점수의 평균. 분석 단위는 참가자이고, 차이 = VoiceMap 클립 점수 − 기준 도구 클립 점수.
- 정확 Wilcoxon 부호순위 검정(양측). 차이 0은 제외하고, 동점은 중간 순위로 모든 부호 조합을 세어 조건부 정확 p를 냄.
- 효과크기는 짝지은 순위 이연 상관(Kerby 2014), Hodges–Lehmann 추정과 정확 신뢰구간(동점이 없을 때의 분포 기준).
- 참가자마다 두 도구의 캐릭터가 다르므로(집단 배정으로 균형) 캐릭터 × 도구 평균을 함께 보고함.
- 평가자 간 신뢰도: ICC(2,1), ICC(2,k), 2원 무선효과·절대 일치(Shrout & Fleiss 1979; McGraw & Wong 1996). 분석 값이 평가자 평균이므로 ICC(2,k)를 주로 씀. 해석 구간은 Koo & Li(2016).
- 자연스러움은 섞은 목소리의 음질 저하가 적합도 결과를 왜곡하지 않았는지 보는 보조 지표.

**방향 듣기.**
- 정답 = 축 위로 더 멀리 옮긴 쪽(더 묵직하고 낮은 쪽, 더 거칠고 허스키한 쪽)을 고른 경우.
- 축별 정답률, 정확 이항 검정(50% 대비, 양측), Clopper–Pearson 95% 구간.
- 같은 평가자의 판단끼리는 독립이 아니므로, 평가자 단위로 50%보다 높은 사람 수를 세는 검정도 함께 보고함.

n이 작으므로 p값만 쓰지 않고 참가자별 그래프와 효과크기를 함께 보여 줌. "유의하지 않음"을 "차이 없음"으로 쓰지 않음.

## 6. 평가자는 몇 명이 필요한가

- **평가자: 5명 내외 권장(최소 3명).** 모든 평가자가 모든 클립을 듣는 완전 교차 설계라, 평가자 평균의 신뢰도(ICC(2,k))는 평가자 수가 늘수록 올라감. 3명은 중간 발표 때 약속한 최소선이고, 5명이면 방향 듣기에서 축마다 30개 판단(6쌍 × 5명)이 모여 정답률 75%일 때 이항 검정 p ≈ .01 수준이 됨.
- **참가자(앱 사용자 연구)와는 별개.** 참가자 수는 교수님 가이드의 8~12명 기준을 따름(집단이 4개라 4의 배수).
- 평가자는 참가자가 아닌 사람, 가능하면 게임이나 영상 제작 경험이 있는 사람. 팀원은 어느 클립이 어느 도구인지 짐작할 수 있으므로 평가자로 쓰지 않음.

예상 소요: 적합도 17클립(반복 1 포함) 약 10분 + 방향 12쌍 약 5분 + 안내 약 3분.

## 7. 데모로 시험하기

```bash
python3 tools/make_demo_sessions.py --out /tmp/demo_sessions
python3 tools/build_stimuli.py --sessions /tmp/demo_sessions --demo
python3 -m http.server 8000      # http://localhost:8000 과 http://localhost:8000/admin.html
```

데모 자료는 조건 키가 manifest 안에 들어 있어 관리자 화면에서 키 파일 없이 통계가 나옴. 실제 자료(`--demo` 없이 만든 것)에는 키가 들어가지 않음.

## 8. 참고문헌

- Cherry & Latulipe. 2014. Quantifying the Creativity Support of Digital Tools through the Creativity Support Index. ACM TOCHI 21(4).
- Dell, Vaidyanathan, Medhi, Cutrell & Thies. 2012. "Yours is Better!" Participant Response Bias in HCI. CHI 2012.
- Kerby. 2014. The Simple Difference Formula: An Approach to Teaching Nonparametric Correlation. Comprehensive Psychology 3.
- Koo & Li. 2016. A Guideline of Selecting and Reporting Intraclass Correlation Coefficients for Reliability Research. J. Chiropractic Medicine 15(2).
- McGraw & Wong. 1996. Forming Inferences About Some Intraclass Correlation Coefficients. Psychological Methods 1(1).
- Norton, Mochon & Ariely. 2012. The IKEA Effect: When Labor Leads to Love. J. Consumer Psychology 22(3).
- Shrout & Fleiss. 1979. Intraclass Correlations: Uses in Assessing Rater Reliability. Psychological Bulletin 86(2).
- ITU-T Recommendation P.800. 1996. Methods for Subjective Determination of Transmission Quality.
