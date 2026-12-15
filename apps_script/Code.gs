/**
 * VoiceMap 평가자 설문: 응답 저장소 (Google Apps Script 웹 앱).
 *
 * 설치(README 3절):
 *  1. 새 Google 스프레드시트 → 확장 프로그램 → Apps Script → 이 파일 내용을 붙여 넣고 저장
 *  2. 프로젝트 설정(톱니바퀴) → 스크립트 속성 → ADMIN_TOKEN = 길고 추측하기 어려운 값
 *  3. 배포 → 새 배포 → 유형: 웹 앱 → 실행 사용자: 나 / 액세스 권한: 모든 사용자 → 배포
 *  4. 나온 웹 앱 주소(…/exec)를 js/config.js 의 ENDPOINT_URL 과 관리자 화면에 넣는다
 *
 * 시트:
 *  submissions : 제출 1건 = 1행 (원본 JSON 포함). 관리자 화면은 이 시트의 raw 열만 읽는다.
 *  fit         : 적합도 응답 1건 = 1행 (스프레드시트에서 바로 보기 위한 사본)
 *  axis        : 방향 듣기 응답 1건 = 1행 (스프레드시트에서 바로 보기 위한 사본)
 * 같은 submission_id 는 한 번만 저장한다(재전송 대비).
 */

var SHEETS = {
  submissions: ["received_at", "submission_id", "study_id", "rater_id", "manifest_version", "demo", "started_at", "finished_at",
                "prod_exp", "voice_exp", "headphones", "n_fit", "n_axis", "comment", "user_agent", "raw"],
  fit: ["received_at", "submission_id", "rater_id", "trial", "clip_id", "character", "repeat", "fit", "natural",
        "n_plays", "full_listens", "t_shown", "t_first_end", "t_answer"],
  axis: ["received_at", "submission_id", "rater_id", "trial", "pair_id", "axis", "presented", "choice", "chosen_file",
         "n_plays", "full_listens", "t_shown", "t_answer"]
};

function sheet_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(SHEETS[name]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var d = JSON.parse(e.postData.contents);
    if (!d || d.type !== "submission" || !d.submission_id) return json_({ ok: false, error: "bad_payload" });
    var subs = sheet_("submissions");
    var ids = subs.getLastRow() > 1 ? subs.getRange(2, 2, subs.getLastRow() - 1, 1).getValues() : [];
    for (var i = 0; i < ids.length; i++) {
      if (ids[i][0] === d.submission_id) return json_({ ok: true, duplicate: true });
    }
    var now = new Date().toISOString();
    var b = d.background || {};
    var raw = JSON.stringify(d);
    if (raw.length > 49000) raw = JSON.stringify({ truncated: true, submission_id: d.submission_id }); // 셀 한도(50,000자)
    subs.appendRow([now, d.submission_id, d.study_id, d.rater_id, d.manifest_version, !!d.demo, d.started_at, d.finished_at,
                    b.prod_exp, b.voice_exp, b.headphones, (d.fit || []).length, (d.axis || []).length, d.comment || "", d.user_agent || "", raw]);
    var fr = (d.fit || []).map(function (t) {
      return [now, d.submission_id, d.rater_id, t.trial, t.clip_id, t.character, !!t.repeat, t.fit, t.natural,
              t.n_plays, t.full_listens, t.t_shown, t.t_first_end, t.t_answer];
    });
    if (fr.length) { var fs = sheet_("fit"); fs.getRange(fs.getLastRow() + 1, 1, fr.length, fr[0].length).setValues(fr); }
    var ar = (d.axis || []).map(function (t) {
      return [now, d.submission_id, d.rater_id, t.trial, t.pair_id, t.axis, JSON.stringify(t.presented), t.choice, t.chosen_file,
              JSON.stringify(t.n_plays), JSON.stringify(t.full_listens), t.t_shown, t.t_answer];
    });
    if (ar.length) { var as = sheet_("axis"); as.getRange(as.getLastRow() + 1, 1, ar.length, ar[0].length).setValues(ar); }
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action === "ping") return json_({ ok: true, service: "voicemap-rater" });
  if (p.action === "results") {
    var token = PropertiesService.getScriptProperties().getProperty("ADMIN_TOKEN");
    if (!token || p.token !== token) return json_({ ok: false, error: "unauthorized" });
    var subs = sheet_("submissions");
    var out = [];
    if (subs.getLastRow() > 1) {
      var rows = subs.getRange(2, 1, subs.getLastRow() - 1, SHEETS.submissions.length).getValues();
      rows.forEach(function (r) {
        try {
          var d = JSON.parse(r[SHEETS.submissions.length - 1]);
          d.received_at = r[0];
          out.push(d);
        } catch (err) { /* 깨진 행은 건너뛴다 */ }
      });
    }
    return json_({ ok: true, n: out.length, submissions: out });
  }
  return json_({ ok: false, error: "unknown_action" });
}
