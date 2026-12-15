/* 평가자 설문 설정. 배포 전에 ENDPOINT_URL만 채우면 된다(README 3절). */
window.VM_CONFIG = {
  /* 연구 식별자. 응답과 진행 저장의 이름표로 쓴다. 본 연구를 시작한 뒤에는 바꾸지 않는다. */
  STUDY_ID: "voicemap-rater-2026-12",

  /* Google Apps Script 웹 앱 주소(…/exec). 비워 두면 제출 대신 응답 파일 내려받기만 보인다. */
  ENDPOINT_URL: "https://script.google.com/macros/s/AKfycbxaZAy6_ld9iClrnq_ZIyrPXvFgccKNW-Aps0xgGCh7bOZ1J0CPws-DAWi4tlza-01J/exec",

  /* 설문 자료 목록(tools/build_stimuli.py가 만든다) */
  MANIFEST_URL: "stimuli/manifest.json",

  /* 파트 순서. 적합도 평가를 먼저 한다(축 방향 듣기가 적합도 판단을 축 위주로 끌고 가지 않도록).
     주소에 ?part=fit 또는 ?part=axis 를 붙이면 그 파트만 진행한다. */
  PART_ORDER: ["fit", "axis"],

  /* 평가자 일관성 확인용으로 적합도 파트 끝에 다시 들려줄 클립 수(분석에서는 첫 응답만 쓴다) */
  REPEAT_FIT_CLIPS: 1,

  /* 문의처(안내 화면 아래에 보인다). 비워 두면 숨긴다. */
  CONTACT: ""
};
