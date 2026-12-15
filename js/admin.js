/* 평가자 설문 관리자 화면: 응답 현황, 적합도 블라인드 평가 통계, 축 방향 듣기 통계, CSV 내보내기.
   사전에 정한 분석(README 5절)을 그대로 계산한다. 결과를 보고 분석 방법을 바꾸지 않는다. */
(function () {
  "use strict";
  const CFG = window.VM_CONFIG || {};
  const S = window.VMStats;
  const $ = (id) => document.getElementById(id);
  const out = $("out");

  const COND = { map: "VoiceMap", baseline: "기준 도구" };
  const COLOR = { map: "#6a4fd6", baseline: "#8a919d" };

  let M = null;            // manifest
  let KEY = null;          // 조건 키
  let KEY_SRC = "";
  let subs = [];           // 제출 목록(중복 제거 전)
  const include = {};      // submission_id → 분석 포함 여부

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
  function f2(x, d) { return Number.isFinite(x) ? x.toFixed(d == null ? 2 : d) : "–"; }
  function fp(p) { return !Number.isFinite(p) ? "–" : p < 0.001 ? "< .001" : p.toFixed(3).replace(/^0/, ""); }
  function pct(x) { return Number.isFinite(x) ? (100 * x).toFixed(0) + "%" : "–"; }
  function msg(html, cls) { $("load-msg").innerHTML = html ? '<div class="note ' + (cls || "") + '">' + html + "</div>" : ""; }
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; } return null; }
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } return null; }

  // ---------- 불러오기 ----------
  async function loadManifest() {
    try {
      const r = await fetch(CFG.MANIFEST_URL, { cache: "no-store" });
      M = await r.json();
    } catch (e) { M = { fit: [], axis: [], characters: {} }; }
    if (M.demo && M.demo_key && !KEY) { KEY = M.demo_key; KEY_SRC = "데모 키(manifest에 포함)"; }
  }

  function addSubs(list, source) {
    let added = 0;
    list.forEach((d) => {
      if (!d || d.type !== "submission" || !d.submission_id) return;
      if (subs.some((x) => x.submission_id === d.submission_id)) return;
      d._source = source;
      subs.push(d);
      added++;
    });
    return added;
  }

  async function fetchRemote() {
    const url = $("endpoint").value.trim(), token = $("token").value;
    if (!url || !token) { msg("웹 앱 주소와 관리자 토큰을 모두 넣어 주십시오.", "warn"); return; }
    ls("vmrs-admin-endpoint", url); ss("vmrs-admin-token", token);
    msg("불러오는 중입니다…");
    try {
      const r = await fetch(url + (url.includes("?") ? "&" : "?") + "action=results&token=" + encodeURIComponent(token), { cache: "no-store" });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error === "unauthorized" ? "토큰이 맞지 않습니다" : j.error);
      const n = addSubs(j.submissions || [], "server");
      msg("서버에서 제출 " + (j.submissions || []).length + "건을 받았습니다(새로 추가 " + n + "건).", "ok");
      analyze();
    } catch (e) { msg("불러오지 못했습니다: " + esc(e.message), "err"); }
  }

  function readFiles(files, cb) {
    const arr = Array.from(files || []);
    let left = arr.length; const res = [];
    if (!left) return cb(res);
    arr.forEach((f) => {
      const fr = new FileReader();
      fr.onload = () => { try { res.push(JSON.parse(fr.result)); } catch (e) { res.push(null); } if (--left === 0) cb(res); };
      fr.readAsText(f);
    });
  }

  // ---------- 계산 ----------
  function minutesBetween(a, b) { const t = (new Date(b) - new Date(a)) / 60000; return Number.isFinite(t) ? t : NaN; }

  function prepare() {
    const rows = subs.slice().sort((a, b) => String(a.finished_at).localeCompare(String(b.finished_at)));
    // 같은 평가자 번호가 여러 번 제출하면 기본은 마지막 것만 포함(첫 판단 이후 바꾸지 않음)
    const lastByRater = {};
    rows.forEach((d) => { lastByRater[d.rater_id || d.submission_id] = d.submission_id; });
    rows.forEach((d) => {
      d._flags = [];
      if (d.study_id !== CFG.STUDY_ID) d._flags.push("다른 연구 id");
      if (M && d.manifest_version !== M.version) d._flags.push("자료 버전 다름");
      if (M && !!d.demo !== !!M.demo) d._flags.push(d.demo ? "데모 응답" : "데모 아님");
      if (lastByRater[d.rater_id || d.submission_id] !== d.submission_id) d._flags.push("같은 번호의 이전 제출");
      const reps = (d.fit || []).filter((t) => t.repeat);
      d._repDiff = reps.map((t) => {
        const first = (d.fit || []).find((u) => !u.repeat && u.clip_id === t.clip_id);
        return first ? Math.max(Math.abs(first.fit - t.fit), Math.abs(first.natural - t.natural)) : NaN;
      }).filter(Number.isFinite);
      if (d._repDiff.some((x) => x >= 3)) d._flags.push("반복 클립 점수 차 ≥ 3");
      d._minutes = minutesBetween(d.started_at, d.finished_at);
      if (!(d.submission_id in include)) {
        include[d.submission_id] = !d._flags.some((f) => f === "다른 연구 id" || f === "자료 버전 다름" || f === "데모 응답" || f === "같은 번호의 이전 제출");
      }
    });
    return rows;
  }

  function fitRows(rows) {
    const keyFit = (KEY && KEY.fit) || {};
    const out = [];
    rows.filter((d) => include[d.submission_id]).forEach((d) => {
      (d.fit || []).forEach((t) => {
        if (t.repeat) return;
        const k = keyFit[t.clip_id] || {};
        out.push({ rater_id: d.rater_id, submission_id: d.submission_id, clip_id: t.clip_id, character: t.character,
          condition: k.condition || "", participant_id: k.participant_id || "", voice_kind: k.voice_kind || "",
          fit: t.fit, natural: t.natural, n_plays: t.n_plays, full_listens: t.full_listens });
      });
    });
    return out;
  }

  function axisRows(rows) {
    const keyAx = (KEY && KEY.axis) || {};
    const out = [];
    rows.filter((d) => include[d.submission_id]).forEach((d) => {
      (d.axis || []).forEach((t) => {
        const k = keyAx[t.pair_id];
        const correct = k && t.chosen_file != null ? (t.chosen_file === k.hi ? 1 : 0) : null;
        out.push({ rater_id: d.rater_id, submission_id: d.submission_id, pair_id: t.pair_id, axis: t.axis,
          chosen_file: t.chosen_file, hi_file: k ? k.hi : "", correct, n_plays_1: t.n_plays[0], n_plays_2: t.n_plays[1],
          source_description: k ? k.description || "" : "" });
      });
    });
    return out;
  }

  function fitAnalysis(fr, raters) {
    const clips = {};
    fr.forEach((r) => {
      const c = clips[r.clip_id] = clips[r.clip_id] || { clip_id: r.clip_id, character: r.character, condition: r.condition, participant_id: r.participant_id, voice_kind: r.voice_kind, fit: {}, natural: {} };
      c.fit[r.submission_id] = r.fit; c.natural[r.submission_id] = r.natural;
    });
    const clipList = Object.values(clips).sort((a, b) => a.clip_id.localeCompare(b.clip_id));
    clipList.forEach((c) => { c.fit_mean = S.mean(Object.values(c.fit)); c.natural_mean = S.mean(Object.values(c.natural)); c.n_raters = Object.keys(c.fit).length; });
    const iccOf = (m) => S.icc2(clipList.map((c) => raters.map((sid) => (sid in c[m] ? c[m][sid] : NaN))));
    // 참가자별 짝
    const byP = {};
    clipList.forEach((c) => { if (!c.participant_id || !c.condition) return; (byP[c.participant_id] = byP[c.participant_id] || {})[c.condition] = c; });
    const pairs = Object.keys(byP).sort().filter((p) => byP[p].map && byP[p].baseline).map((p) => ({
      participant_id: p, map: byP[p].map, baseline: byP[p].baseline,
      fit_map: byP[p].map.fit_mean, fit_base: byP[p].baseline.fit_mean, nat_map: byP[p].map.natural_mean, nat_base: byP[p].baseline.natural_mean,
      map_character: byP[p].map.character, base_character: byP[p].baseline.character, map_voice_kind: byP[p].map.voice_kind
    }));
    const test = (a, b) => {
      const diffs = pairs.map((p) => p[a] - p[b]);
      return { diffs, w: S.wilcoxonExact(diffs), hl: S.hodgesLehmann(diffs), med_a: S.median(pairs.map((p) => p[a])), med_b: S.median(pairs.map((p) => p[b])),
        mean_a: S.mean(pairs.map((p) => p[a])), mean_b: S.mean(pairs.map((p) => p[b])), n_up: diffs.filter((x) => x > 0).length, n_down: diffs.filter((x) => x < 0).length, n_tie: diffs.filter((x) => x === 0).length };
    };
    return { clipList, icc_fit: iccOf("fit"), icc_nat: iccOf("natural"), pairs, t_fit: pairs.length ? test("fit_map", "fit_base") : null, t_nat: pairs.length ? test("nat_map", "nat_base") : null };
  }

  function axisAnalysis(ar) {
    const scored = ar.filter((r) => r.correct !== null);
    const axes = Array.from(new Set(scored.map((r) => r.axis))).sort();
    const perAxis = axes.map((a) => {
      const rs = scored.filter((r) => r.axis === a), k = rs.reduce((s, r) => s + r.correct, 0), n = rs.length;
      const raters = Array.from(new Set(rs.map((r) => r.submission_id)));
      const raterAcc = raters.map((sid) => { const q = rs.filter((r) => r.submission_id === sid); return q.reduce((s, r) => s + r.correct, 0) / q.length; });
      const above = raterAcc.filter((x) => x > 0.5).length, below = raterAcc.filter((x) => x < 0.5).length;
      return { axis: a, k, n, acc: k / n, ci: S.clopperPearson(k, n), p: S.binomTest(k, n, 0.5), raters: raters.length, above, below,
        p_raters: above + below ? S.binomTest(above, above + below, 0.5) : NaN };
    });
    const pairs = {};
    scored.forEach((r) => { const p = pairs[r.pair_id] = pairs[r.pair_id] || { pair_id: r.pair_id, axis: r.axis, desc: r.source_description, k: 0, n: 0 }; p.k += r.correct; p.n++; });
    const raters = {};
    scored.forEach((r) => { const q = raters[r.submission_id] = raters[r.submission_id] || { rater_id: r.rater_id, x: [0, 0], y: [0, 0] }; const a = q[r.axis] || (q[r.axis] = [0, 0]); a[0] += r.correct; a[1]++; });
    return { perAxis, pairs: Object.values(pairs).sort((a, b) => a.pair_id.localeCompare(b.pair_id)), raters: Object.values(raters), n_unscored: ar.length - scored.length };
  }

  // ---------- 그림 ----------
  function pairedPlot(pairs, a, b, title) {
    const W = 340, H = 270, padL = 40, padR = 20, padT = 26, padB = 36;
    const x0 = padL + 60, x1 = W - padR - 60;
    const y = (v) => padT + (H - padT - padB) * (1 - (v - 1) / 6);
    let g = '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" style="max-width:' + W + 'px" role="img" aria-label="' + esc(title) + '">';
    g += '<text x="' + padL + '" y="15" font-size="12.5" font-weight="700" fill="#3a414f">' + esc(title) + "</text>";
    for (let v = 1; v <= 7; v++) {
      g += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="#e8ebef"/>';
      g += '<text x="' + (padL - 8) + '" y="' + (y(v) + 4) + '" font-size="11" text-anchor="end" fill="#8a919d">' + v + "</text>";
    }
    pairs.forEach((p) => {
      const va = p[a], vb = p[b];
      const up = va > vb, col = up ? COLOR.map : va < vb ? "#c5cbd5" : "#a4abb7";
      g += '<line x1="' + x0 + '" x2="' + x1 + '" y1="' + y(vb) + '" y2="' + y(va) + '" stroke="' + col + '" stroke-width="1.6" opacity="0.85"/>';
      g += '<circle cx="' + x0 + '" cy="' + y(vb) + '" r="4" fill="' + COLOR.baseline + '"><title>' + esc(p.participant_id) + " 기준 " + f2(vb) + "</title></circle>";
      g += '<circle cx="' + x1 + '" cy="' + y(va) + '" r="4" fill="' + COLOR.map + '"><title>' + esc(p.participant_id) + " VoiceMap " + f2(va) + "</title></circle>";
    });
    g += '<text x="' + x0 + '" y="' + (H - 12) + '" font-size="12" text-anchor="middle" fill="#3a414f">기준 도구</text>';
    g += '<text x="' + x1 + '" y="' + (H - 12) + '" font-size="12" text-anchor="middle" fill="#3a414f">VoiceMap</text>';
    return g + "</svg>";
  }

  function barAcc(perAxis) {
    const W = 360, rowH = 46, H = 30 + rowH * perAxis.length, L = 90, R = W - 20;
    const x = (v) => L + (R - L) * v;
    let g = '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" style="max-width:' + W + 'px" role="img" aria-label="축별 정답률">';
    [0, 0.25, 0.5, 0.75, 1].forEach((v) => {
      g += '<line x1="' + x(v) + '" x2="' + x(v) + '" y1="8" y2="' + (H - 18) + '" stroke="' + (v === 0.5 ? "#b8322a" : "#e8ebef") + '"' + (v === 0.5 ? ' stroke-dasharray="4 3"' : "") + "/>";
      g += '<text x="' + x(v) + '" y="' + (H - 4) + '" font-size="11" text-anchor="middle" fill="#8a919d">' + v * 100 + "%</text>";
    });
    perAxis.forEach((a, i) => {
      const yc = 14 + i * rowH + 12, nm = (M.axes && M.axes[a.axis] && M.axes[a.axis].name) || a.axis;
      g += '<text x="' + (L - 8) + '" y="' + (yc + 4) + '" font-size="12" text-anchor="end" fill="#3a414f">' + esc(nm) + "</text>";
      g += '<rect x="' + x(0) + '" y="' + (yc - 9) + '" width="' + (x(a.acc) - x(0)) + '" height="18" rx="4" fill="#6a4fd6" opacity="0.85"/>';
      g += '<line x1="' + x(a.ci[0]) + '" x2="' + x(a.ci[1]) + '" y1="' + yc + '" y2="' + yc + '" stroke="#141820" stroke-width="1.5"/>';
      g += '<line x1="' + x(a.ci[0]) + '" x2="' + x(a.ci[0]) + '" y1="' + (yc - 5) + '" y2="' + (yc + 5) + '" stroke="#141820" stroke-width="1.5"/>';
      g += '<line x1="' + x(a.ci[1]) + '" x2="' + x(a.ci[1]) + '" y1="' + (yc - 5) + '" y2="' + (yc + 5) + '" stroke="#141820" stroke-width="1.5"/>';
    });
    return g + "</svg>";
  }

  // ---------- CSV ----------
  function csv(rows, cols) {
    const q = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    return "﻿" + cols.join(",") + "\n" + rows.map((r) => cols.map((c) => q(r[c])).join(",")).join("\n") + "\n";
  }
  function saveFile(name, text) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- 화면 ----------
  function analyze() {
    if (!subs.length) { out.innerHTML = '<section class="card"><p class="muted">아직 불러온 응답이 없습니다.</p></section>'; return; }
    const rows = prepare();
    const incl = rows.filter((d) => include[d.submission_id]);
    const raterIds = incl.map((d) => d.submission_id);
    const fr = fitRows(rows), ar = axisRows(rows);
    const FA = fitAnalysis(fr, raterIds), AA = axisAnalysis(ar);
    $("loaded-info").textContent = "제출 " + rows.length + "건 · 분석 포함 " + incl.length + "명 · 조건 키: " + (KEY ? KEY_SRC : "없음");

    let h = "";
    // 1. 응답 현황
    h += '<section class="card"><h2>1. 응답 현황</h2>';
    h += '<div class="grid3" style="margin-bottom:14px"><div class="stat"><b>분석에 포함한 평가자</b><div class="v">' + incl.length + '</div></div>' +
      '<div class="stat"><b>적합도 평가 클립</b><div class="v">' + FA.clipList.length + ' <span class="small muted">/ ' + (M.fit || []).length + '</span></div></div>' +
      '<div class="stat"><b>방향 듣기 응답</b><div class="v">' + ar.length + "</div></div></div>";
    h += '<div class="tbl-scroll"><table class="t"><thead><tr><th>포함</th><th>평가자</th><th>제출 시각</th><th class="num">소요(분)</th><th>제작 경험</th><th>음성 경험</th><th class="num">적합도</th><th class="num">방향</th><th class="num">반복 차</th><th>표시</th><th>출처</th></tr></thead><tbody>';
    rows.forEach((d) => {
      h += "<tr><td><input type=\"checkbox\" data-inc=\"" + esc(d.submission_id) + "\"" + (include[d.submission_id] ? " checked" : "") + "></td>" +
        "<td><b>" + esc(d.rater_id || "?") + '</b><div class="small muted mono">' + esc(d.submission_id) + "</div></td>" +
        '<td class="small">' + esc(String(d.finished_at || "").replace("T", " ").slice(0, 16)) + "</td>" +
        '<td class="num">' + f2(d._minutes, 1) + "</td><td>" + esc((d.background || {}).prod_exp) + "</td><td>" + esc((d.background || {}).voice_exp) + "</td>" +
        '<td class="num">' + (d.fit || []).filter((t) => !t.repeat).length + '</td><td class="num">' + (d.axis || []).length + "</td>" +
        '<td class="num">' + (d._repDiff.length ? d._repDiff.join(", ") : "–") + "</td>" +
        "<td>" + d._flags.map((f) => '<span class="badge warn">' + esc(f) + "</span> ").join("") + "</td><td class=\"small muted\">" + esc(d._source) + "</td></tr>";
    });
    h += "</tbody></table></div>";
    h += '<p class="method">포함 여부는 <b>조건별 결과를 보기 전에</b> 정합니다(README 5절). 기본값: 다른 연구·자료 버전·데모 응답과, 같은 평가자 번호의 이전 제출은 빠집니다. 반복 차는 같은 클립을 두 번 들었을 때 두 문항 점수 차의 최댓값입니다.</p></section>';

    // 2. 적합도
    h += '<section class="card"><h2>2. 블라인드 적합도 평가</h2>';
    if (!KEY || !KEY.fit) {
      h += '<div class="note warn">조건 키(key.json)를 불러와야 도구별 비교를 계산할 수 있습니다. 아래는 클립별 평균만 보여 줍니다.</div>';
    } else if (!FA.pairs.length) {
      h += '<div class="note warn">두 도구의 클립이 모두 평가된 참가자가 아직 없습니다.</div>';
    } else {
      const T = [["캐릭터 적합도", FA.t_fit, "fit_map", "fit_base"], ["자연스러움", FA.t_nat, "nat_map", "nat_base"]];
      h += '<div class="grid2">' + T.map(([nm, , a, b]) => "<div>" + pairedPlot(FA.pairs, a, b, nm + " (참가자별, 평가자 평균)") + "</div>").join("") + "</div>";
      h += '<div class="legend" style="margin:6px 0 12px"><span><i style="background:' + COLOR.map + '"></i>VoiceMap 쪽이 높음</span><span><i style="background:#c5cbd5"></i>기준 쪽이 높음</span></div>';
      h += '<div class="tbl-scroll"><table class="t"><thead><tr><th>지표</th><th class="num">참가자 n</th><th class="num">VoiceMap 중앙값</th><th class="num">기준 중앙값</th><th class="num">↑ / ↓ / =</th><th class="num">HL 추정 차이 [95% CI]</th><th class="num">W+</th><th class="num">정확 p (양측)</th><th class="num">r (rank-biserial)</th></tr></thead><tbody>';
      T.forEach(([nm, t]) => {
        h += "<tr><td><b>" + nm + '</b></td><td class="num">' + t.w.n_pairs + (t.w.n_zero ? '<div class="small muted">차이 0인 ' + t.w.n_zero + "명은 검정에서 제외</div>" : "") + '</td><td class="num">' + f2(t.med_a) + '</td><td class="num">' + f2(t.med_b) + '</td><td class="num">' + t.n_up + " / " + t.n_down + " / " + t.n_tie +
          '</td><td class="num">' + f2(t.hl.est) + " [" + f2(t.hl.lo) + ", " + f2(t.hl.hi) + "]" + (t.hl.achieved_conf ? '<div class="small muted">실제 신뢰수준 ' + pct(t.hl.achieved_conf) + "</div>" : "") +
          '</td><td class="num">' + f2(t.w.W_plus, 1) + '</td><td class="num">' + fp(t.w.p) + (t.w.ties ? ' <span class="badge">동점</span>' : "") + '</td><td class="num">' + f2(t.w.r_rb) + "</td></tr>";
      });
      h += "</tbody></table></div>";
      const pmin = FA.t_fit.w.p_min;
      h += '<p class="method">분석 단위는 참가자입니다. 클립 점수 = 포함한 평가자 점수의 평균, 차이 = VoiceMap − 기준. 정확 Wilcoxon 부호순위 검정(차이 0 제외, 동점은 중간 순위로 모든 부호 조합을 셈), 효과크기는 짝지은 순위 이연 상관(Kerby 2014), Hodges–Lehmann 추정과 정확 신뢰구간. 이 n에서 가능한 최소 p는 ' + fp(pmin) + '이며, "유의하지 않음"을 "차이 없음"으로 쓰지 않습니다. 참가자마다 두 도구의 캐릭터가 달라(집단 배정으로 균형) 캐릭터별 평균을 함께 봅니다.</p>';
      // 참가자 표
      h += '<details style="margin-top:10px"><summary><b>참가자별 값</b></summary><div class="tbl-scroll"><table class="t"><thead><tr><th>참가자</th><th>VoiceMap 캐릭터</th><th>VoiceMap 최종 목소리 종류</th><th class="num">적합도 VM</th><th class="num">적합도 기준</th><th class="num">차이</th><th class="num">자연스러움 VM</th><th class="num">자연스러움 기준</th><th class="num">차이</th></tr></thead><tbody>' +
        FA.pairs.map((p) => "<tr><td>" + esc(p.participant_id) + "</td><td>" + esc(charName(p.map_character)) + "</td><td>" + esc(p.map_voice_kind) + '</td><td class="num">' + f2(p.fit_map) + '</td><td class="num">' + f2(p.fit_base) + '</td><td class="num">' + f2(p.fit_map - p.fit_base) + '</td><td class="num">' + f2(p.nat_map) + '</td><td class="num">' + f2(p.nat_base) + '</td><td class="num">' + f2(p.nat_map - p.nat_base) + "</td></tr>").join("") +
        "</tbody></table></div></details>";
      // 캐릭터별
      const chars = Array.from(new Set(FA.clipList.map((c) => c.character)));
      h += '<details style="margin-top:8px"><summary><b>캐릭터 × 도구 평균</b></summary><table class="t"><thead><tr><th>캐릭터</th><th>도구</th><th class="num">클립 수</th><th class="num">적합도 평균</th><th class="num">자연스러움 평균</th></tr></thead><tbody>';
      chars.forEach((ch) => ["map", "baseline"].forEach((cd) => {
        const cs = FA.clipList.filter((c) => c.character === ch && c.condition === cd);
        h += "<tr><td>" + esc(charName(ch)) + "</td><td>" + COND[cd] + '</td><td class="num">' + cs.length + '</td><td class="num">' + f2(S.mean(cs.map((c) => c.fit_mean))) + '</td><td class="num">' + f2(S.mean(cs.map((c) => c.natural_mean))) + "</td></tr>";
      }));
      h += "</tbody></table></details>";
    }
    // 신뢰도
    h += '<h3 style="margin-top:18px">평가자 간 신뢰도</h3><table class="t"><thead><tr><th>지표</th><th class="num">클립 × 평가자</th><th class="num">ICC(2,1) 개별 평가자</th><th class="num">ICC(2,k) 평가자 평균</th><th>해석(ICC(2,k))</th></tr></thead><tbody>' +
      [["캐릭터 적합도", FA.icc_fit], ["자연스러움", FA.icc_nat]].map(([nm, r]) => "<tr><td>" + nm + '</td><td class="num">' + r.n + " × " + r.k + '</td><td class="num">' + f2(r.icc1) + '</td><td class="num">' + f2(r.icck) + "</td><td>" + S.iccLabel(r.icck) + "</td></tr>").join("") +
      '</tbody></table><p class="method">2원 무선효과, 절대 일치 ICC(Shrout & Fleiss 1979; McGraw & Wong 1996). 분석에 쓰는 값은 평가자 평균이므로 ICC(2,k)를 주로 보고합니다. 해석 구간은 Koo & Li(2016). 모든 평가자가 모든 클립을 평가한 행만 씁니다.</p>';
    h += '<details style="margin-top:8px"><summary><b>클립별 평균</b></summary><div class="tbl-scroll"><table class="t"><thead><tr><th>클립</th><th>캐릭터</th><th>도구</th><th>참가자</th><th class="num">평가자 수</th><th class="num">적합도</th><th class="num">자연스러움</th></tr></thead><tbody>' +
      FA.clipList.map((c) => "<tr><td class=\"mono\">" + esc(c.clip_id) + "</td><td>" + esc(charName(c.character)) + "</td><td>" + esc(COND[c.condition] || "?") + "</td><td>" + esc(c.participant_id || "?") + '</td><td class="num">' + c.n_raters + '</td><td class="num">' + f2(c.fit_mean) + '</td><td class="num">' + f2(c.natural_mean) + "</td></tr>").join("") +
      "</tbody></table></div></details></section>";

    // 3. 축
    h += '<section class="card"><h2>3. 축 방향 듣기</h2>';
    if (!KEY || !KEY.axis) h += '<div class="note warn">조건 키(key.json)를 불러와야 정답 여부를 계산할 수 있습니다.</div>';
    else if (!AA.perAxis.length) h += '<div class="note warn">아직 방향 듣기 응답이 없습니다.</div>';
    else {
      h += '<div class="grid2"><div>' + barAcc(AA.perAxis) + '</div><div><table class="t"><thead><tr><th>축</th><th class="num">정답 / 판단</th><th class="num">정답률 [95% CI]</th><th class="num">p (vs 50%)</th><th class="num">평가자 50%↑ / ↓</th></tr></thead><tbody>' +
        AA.perAxis.map((a) => "<tr><td><b>" + esc((M.axes && M.axes[a.axis] && M.axes[a.axis].name) || a.axis) + '</b></td><td class="num">' + a.k + " / " + a.n + '</td><td class="num">' + pct(a.acc) + " [" + pct(a.ci[0]) + ", " + pct(a.ci[1]) + ']</td><td class="num">' + fp(a.p) + '</td><td class="num">' + a.above + " / " + a.below + '<div class="small muted">p ' + fp(a.p_raters) + "</div></td></tr>").join("") +
        "</tbody></table></div></div>";
      h += '<p class="method">정답 = 축 위로 더 멀리 옮긴 쪽(더 묵직하고 낮은 쪽, 더 거칠고 허스키한 쪽)을 고른 경우. 정확 이항 검정(양측)과 Clopper–Pearson 구간. 같은 평가자의 판단끼리는 독립이 아니므로, 평가자 단위로 50%보다 높은 사람 수를 세는 검정(오른쪽 열)을 함께 보고합니다.</p>';
      h += '<div class="grid2"><details><summary><b>문항별 정답률</b></summary><table class="t"><thead><tr><th>문항</th><th>축</th><th>기준 목소리 설명</th><th class="num">정답률</th></tr></thead><tbody>' +
        AA.pairs.map((p) => '<tr><td class="mono">' + esc(p.pair_id) + "</td><td>" + esc(p.axis) + '</td><td class="small">' + esc(p.desc) + '</td><td class="num">' + p.k + "/" + p.n + "</td></tr>").join("") + "</tbody></table></details>" +
        '<details><summary><b>평가자별 정답률</b></summary><table class="t"><thead><tr><th>평가자</th><th class="num">x축</th><th class="num">y축</th></tr></thead><tbody>' +
        AA.raters.map((r) => "<tr><td>" + esc(r.rater_id) + '</td><td class="num">' + (r.x[1] ? r.x[0] + "/" + r.x[1] : "–") + '</td><td class="num">' + (r.y[1] ? r.y[0] + "/" + r.y[1] : "–") + "</td></tr>").join("") + "</tbody></table></details></div>";
    }
    h += "</section>";

    // 4. 내보내기
    h += '<section class="card"><h2>4. 내보내기</h2><div class="row">' +
      '<button class="btn" id="ex-fit" type="button">적합도 응답 (fit_long.csv)</button>' +
      '<button class="btn" id="ex-clip" type="button">클립별 평균 (fit_clips.csv)</button>' +
      '<button class="btn" id="ex-part" type="button">참가자별 짝 (fit_participants.csv)</button>' +
      '<button class="btn" id="ex-axis" type="button">방향 듣기 응답 (axis_long.csv)</button>' +
      '<button class="btn" id="ex-raw" type="button">전체 원본 (submissions.json)</button></div>' +
      '<p class="method">CSV에는 분석에 포함한 평가자만 들어갑니다. 원본 JSON에는 불러온 모든 제출이 들어갑니다.</p></section>';

    out.innerHTML = h;

    out.querySelectorAll("[data-inc]").forEach((cb) => { cb.onchange = () => { include[cb.dataset.inc] = cb.checked; analyze(); }; });
    const bind = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    bind("ex-fit", () => saveFile("fit_long.csv", csv(fr, ["rater_id", "submission_id", "clip_id", "character", "condition", "participant_id", "voice_kind", "fit", "natural", "n_plays", "full_listens"])));
    bind("ex-clip", () => saveFile("fit_clips.csv", csv(FA.clipList, ["clip_id", "character", "condition", "participant_id", "voice_kind", "n_raters", "fit_mean", "natural_mean"])));
    bind("ex-part", () => saveFile("fit_participants.csv", csv(FA.pairs.map((p) => Object.assign({}, p, { fit_diff: p.fit_map - p.fit_base, nat_diff: p.nat_map - p.nat_base, map: undefined, baseline: undefined })), ["participant_id", "map_character", "base_character", "map_voice_kind", "fit_map", "fit_base", "fit_diff", "nat_map", "nat_base", "nat_diff"])));
    bind("ex-axis", () => saveFile("axis_long.csv", csv(ar, ["rater_id", "submission_id", "pair_id", "axis", "chosen_file", "hi_file", "correct", "n_plays_1", "n_plays_2", "source_description"])));
    bind("ex-raw", () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(subs, null, 2)], { type: "application/json" })); a.download = "submissions.json"; a.click(); });
  }

  function charName(id) { const c = M && M.characters && M.characters[id]; return c ? c.name : id; }

  // ---------- 시작 ----------
  async function init() {
    $("endpoint").value = ls("vmrs-admin-endpoint") || CFG.ENDPOINT_URL || "";
    $("token").value = ss("vmrs-admin-token") || "";
    await loadManifest();
    if (M.demo) msg("지금 사이트의 자료는 <b>데모</b>입니다. 데모 조건 키가 자동으로 적용됩니다.", "warn");
    $("fetch").onclick = fetchRemote;
    $("files").onchange = (e) => readFiles(e.target.files, (list) => {
      const flat = [].concat.apply([], list.map((x) => (Array.isArray(x) ? x : [x])));
      const n = addSubs(flat, "파일");
      msg("파일에서 제출 " + n + "건을 추가했습니다.", "ok");
      analyze();
    });
    $("keyfile").onchange = (e) => readFiles(e.target.files, (list) => {
      const k = list[0];
      if (!k || (!k.fit && !k.axis)) { msg("조건 키 형식이 아닙니다.", "err"); return; }
      if (M && k.manifest_version && k.manifest_version !== M.version) msg("주의: 조건 키의 자료 버전(" + esc(k.manifest_version) + ")이 사이트 자료 버전(" + esc(M.version) + ")과 다릅니다.", "warn");
      KEY = k; KEY_SRC = "key.json";
      analyze();
    });
    analyze();
  }
  init();
})();
