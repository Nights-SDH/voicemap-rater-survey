/* 평가자 설문 화면.
   흐름: 안내·동의 → 배경 문항 → 소리 확인 → [적합도 평가] → [축 방향 듣기] → 의견 → 제출.
   - 어느 도구로 만든 목소리인지는 이 화면과 manifest 어디에도 없다(조건 키는 비공개 key.json에만 있음).
   - 순서는 평가자마다 무작위(적합도: 캐릭터 묶음 순서와 묶음 안 클립 순서, 축: 문항 순서와 두 목소리의 재생 순서).
   - 진행 상황은 브라우저에 저장되어 새로고침해도 이어진다. */
(function () {
  "use strict";
  const CFG = window.VM_CONFIG || {};
  const S = window.VMStats;
  const app = document.getElementById("app");
  const params = new URLSearchParams(location.search);

  let M = null;          // manifest
  let st = null;         // 진행 상태(저장 대상)
  let audio = null;      // 재생기 하나만 쓴다
  let playing = null;    // { key, onEnd, onTime }

  const ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>';
  const ICON_STOP = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>';

  // ---------- 저장 ----------
  function storeKey() { return "vmrs:" + CFG.STUDY_ID + ":" + (M ? M.version : ""); }
  function save() { try { localStorage.setItem(storeKey(), JSON.stringify(st)); } catch (e) { /* 저장 불가 환경: 무시 */ } }
  function load() { try { const v = localStorage.getItem(storeKey()); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function clearSaved() { try { localStorage.removeItem(storeKey()); } catch (e) { /* 무시 */ } }

  function nowIso() { return new Date().toISOString(); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
  function uid(n) { const a = new Uint8Array(n || 8); (window.crypto || window.msCrypto).getRandomValues(a); return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join(""); }

  // ---------- 재생 ----------
  function stopAudio() {
    if (audio) { audio.ontimeupdate = null; audio.onended = null; audio.pause(); audio.currentTime = 0; }
    if (playing && playing.btn) { playing.btn.innerHTML = ICON_PLAY; playing.btn.setAttribute("aria-label", "재생"); }
    playing = null;
  }
  function playClip(src, key, btn, bar, onEnd, onStart) {
    if (!audio) audio = new Audio();
    if (playing && playing.key === key) { stopAudio(); return; }
    stopAudio();
    audio.src = src;
    audio.currentTime = 0;
    playing = { key, btn };
    btn.innerHTML = ICON_STOP;
    btn.setAttribute("aria-label", "정지");
    audio.ontimeupdate = () => { if (bar && audio.duration) bar.style.width = Math.min(100, (100 * audio.currentTime) / audio.duration) + "%"; };
    audio.onended = () => {
      if (bar) bar.style.width = "100%";
      const was = playing; stopAudio();
      if (was && was.key === key && onEnd) onEnd();
    };
    audio.onerror = () => { stopAudio(); alert("소리 파일을 불러오지 못했습니다. 새로고침 후 다시 시도해 주십시오."); };
    const p = audio.play();
    if (onStart) onStart();
    if (p && p.catch) p.catch(() => { stopAudio(); });
  }
  function preload(srcs) { srcs.forEach((s) => { const a = new Audio(); a.preload = "auto"; a.src = s; }); }

  function playerHTML(id, title, status, big) {
    return '<div class="player' + (big ? " big" : "") + '" id="pl-' + id + '">' +
      '<button class="play" type="button" aria-label="재생" id="btn-' + id + '">' + ICON_PLAY + "</button>" +
      '<div class="meta"><div class="title">' + esc(title) + '</div><div class="status" id="stat-' + id + '">' + esc(status) + '</div><div class="bar"><span id="bar-' + id + '"></span></div></div></div>';
  }

  function scaleHTML(name, lo, mid, hi, value) {
    let h = '<div class="scale"><div class="scale-row" role="radiogroup">';
    for (let i = 1; i <= 7; i++) h += '<button type="button" class="scale-btn' + (value === i ? " on" : "") + '" data-scale="' + name + '" data-v="' + i + '" role="radio" aria-checked="' + (value === i) + '">' + i + "</button>";
    h += '</div><div class="scale-anchors"><span>1 ' + esc(lo) + "</span><span>" + esc(mid) + "</span><span>" + esc(hi) + " 7</span></div></div>";
    return h;
  }

  // ---------- 순서 만들기 ----------
  function buildPlan() {
    const only = params.get("part");
    let parts = (CFG.PART_ORDER || ["fit", "axis"]).filter((p) => (p === "fit" ? (M.fit || []).length : (M.axis || []).length));
    if (only === "fit" || only === "axis") parts = parts.filter((p) => p === only);
    // 적합도: 캐릭터 묶음 순서 무작위, 묶음 안 순서 무작위, 끝에 반복 클립
    const byChar = {};
    (M.fit || []).forEach((c) => { (byChar[c.character] = byChar[c.character] || []).push(c.id); });
    let fitOrder = [];
    S.shuffle(Object.keys(byChar)).forEach((ch) => { fitOrder = fitOrder.concat(S.shuffle(byChar[ch])); });
    const nRep = Math.min(CFG.REPEAT_FIT_CLIPS || 0, fitOrder.length);
    const reps = S.shuffle(fitOrder).slice(0, nRep);
    const fitTrials = fitOrder.map((id) => ({ clip_id: id, repeat: false })).concat(reps.map((id) => ({ clip_id: id, repeat: true })));
    // 축: 문항 순서 무작위, 두 목소리 재생 순서 무작위
    const axisTrials = S.shuffle(M.axis || []).map((p) => ({ pair_id: p.id, presented: Math.random() < 0.5 ? [0, 1] : [1, 0] }));
    const pages = ["intro", "background", "soundcheck"];
    parts.forEach((p) => {
      pages.push(p + "_intro");
      const n = p === "fit" ? fitTrials.length : axisTrials.length;
      for (let i = 0; i < n; i++) pages.push(p + ":" + i);
    });
    pages.push("comment", "submit");
    return { parts, fitTrials, axisTrials, pages };
  }

  function newState() {
    const plan = buildPlan();
    return {
      type: "submission",
      study_id: CFG.STUDY_ID,
      submission_id: uid(8),
      manifest_version: M.version,
      demo: !!M.demo,
      rater_id: (params.get("r") || "").trim().slice(0, 40),
      started_at: null,
      finished_at: null,
      user_agent: navigator.userAgent,
      url_part: params.get("part") || "",
      part_order: plan.parts,
      pages: plan.pages,
      page: 0,
      consent: false,
      background: { prod_exp: null, voice_exp: null, headphones: null },
      soundcheck: { plays: 0, ok_at: null },
      fit: plan.fitTrials.map((t, i) => ({ trial: i + 1, clip_id: t.clip_id, character: clipById(t.clip_id).character, repeat: t.repeat, fit: null, natural: null, n_plays: 0, full_listens: 0, t_shown: null, t_first_end: null, t_answer: null })),
      axis: plan.axisTrials.map((t, i) => ({ trial: i + 1, pair_id: t.pair_id, axis: pairById(t.pair_id).axis, presented: t.presented, choice: null, chosen_file: null, n_plays: [0, 0], full_listens: [0, 0], t_shown: null, t_answer: null })),
      comment: "",
      submit: { status: null, at: null, mode: null }
    };
  }
  function clipById(id) { return (M.fit || []).find((c) => c.id === id); }
  function pairById(id) { return (M.axis || []).find((p) => p.id === id); }
  function src(rel) { return "stimuli/" + rel; }

  // ---------- 진행 표시 ----------
  function setProgress() {
    const total = st.pages.length - 1;
    const pct = Math.round((100 * st.page) / total);
    document.getElementById("progress-bar").style.width = pct + "%";
    const pg = st.pages[st.page];
    let label = "";
    if (pg.indexOf(":") > 0) {
      const [part, i] = pg.split(":");
      const n = part === "fit" ? st.fit.length : st.axis.length;
      label = (part === "fit" ? "적합도 " : "방향 ") + (Number(i) + 1) + " / " + n;
    }
    document.getElementById("progress-label").textContent = label;
  }
  function go(delta) {
    stopAudio();
    st.page = Math.max(0, Math.min(st.pages.length - 1, st.page + delta));
    save();
    render();
    window.scrollTo(0, 0);
  }

  // ---------- 화면 ----------
  function render() {
    setProgress();
    const pg = st.pages[st.page];
    if (pg === "intro") return renderIntro();
    if (pg === "background") return renderBackground();
    if (pg === "soundcheck") return renderSoundcheck();
    if (pg === "fit_intro") return renderFitIntro();
    if (pg === "axis_intro") return renderAxisIntro();
    if (pg.startsWith("fit:")) return renderFit(Number(pg.slice(4)));
    if (pg.startsWith("axis:")) return renderAxis(Number(pg.slice(5)));
    if (pg === "comment") return renderComment();
    if (pg === "submit") return renderSubmit();
  }

  function estMinutes() {
    let m = 3;
    if (st.part_order.includes("fit")) m += Math.ceil(st.fit.length * 0.6);
    if (st.part_order.includes("axis")) m += Math.ceil(st.axis.length * 0.4);
    return m;
  }

  function renderIntro() {
    const parts = [];
    if (st.part_order.includes("fit")) parts.push("<li><b>적합도 평가</b>: 캐릭터 설정을 읽고 목소리 " + st.fit.length + "개를 하나씩 들으며, 캐릭터에 얼마나 어울리는지와 얼마나 자연스러운지를 7점으로 평가합니다.</li>");
    if (st.part_order.includes("axis")) parts.push("<li><b>방향 듣기</b>: 목소리 두 개를 차례로 듣고, 질문에 해당하는 쪽을 고릅니다(" + st.axis.length + "문항).</li>");
    app.innerHTML =
      '<div class="card"><div class="eyebrow">평가 참여 안내</div><h1>게임 캐릭터 목소리 평가</h1>' +
      "<p>게임 캐릭터를 위해 만들어진 목소리들을 듣고 평가해 주시는 설문입니다. 정답이 있는 시험이 아니므로, 들리는 대로 솔직하게 답해 주십시오.</p>" +
      '<div class="facts"><div class="fact"><b>소요 시간</b>약 ' + estMinutes() + '분</div><div class="fact"><b>준비물</b>헤드폰 또는 이어폰</div><div class="fact"><b>환경</b>PC, 조용한 장소</div></div>' +
      '<h3>진행 내용</h3><ol class="steps">' + parts.join("") + "</ol>" +
      "<h3>수집하는 정보</h3><p class=\"muted\">평가 점수, 제작 경험에 관한 두 문항, 각 목소리를 들은 횟수와 응답 시각, 브라우저 종류만 기록합니다. 이름이나 연락처는 묻지 않습니다. 응답은 연구 분석에만 쓰며, 언제든 중단하실 수 있습니다.</p>" +
      '<label class="field"><span>평가자 번호</span><input type="text" id="rid" maxlength="40" placeholder="안내받은 번호를 적어 주십시오 (예: R01)" value="' + esc(st.rater_id) + '"></label>' +
      '<label class="check"><input type="checkbox" id="consent"' + (st.consent ? " checked" : "") + "><span>위 내용을 읽었으며 평가에 참여하는 데 동의합니다.</span></label>" +
      (CFG.CONTACT ? '<p class="small muted" style="margin-top:12px">문의: ' + esc(CFG.CONTACT) + "</p>" : "") +
      '<div class="actions"><button class="btn primary" id="next" type="button">시작하기</button></div></div>';
    const rid = document.getElementById("rid"), cb = document.getElementById("consent"), nx = document.getElementById("next");
    const upd = () => { nx.disabled = !(cb.checked && rid.value.trim()); };
    rid.oninput = upd; cb.onchange = upd; upd();
    nx.onclick = () => {
      st.rater_id = rid.value.trim().slice(0, 40);
      st.consent = true;
      if (!st.started_at) st.started_at = nowIso();
      go(1);
    };
  }

  function choiceGroup(name, opts, value) {
    return '<div class="choices">' + opts.map(([v, l]) => '<label class="choice' + (value === v ? " on" : "") + '"><input type="radio" name="' + name + '" value="' + v + '"' + (value === v ? " checked" : "") + ">" + esc(l) + "</label>").join("") + "</div>";
  }

  function renderBackground() {
    const b = st.background;
    app.innerHTML =
      '<div class="card"><div class="eyebrow">사전 문항</div><h2>배경 정보</h2>' +
      '<div class="q"><div class="q-label">게임이나 영상 같은 콘텐츠를 제작해 본 경험이 있습니까?</div>' +
      choiceGroup("prod_exp", [["none", "없음"], ["hobby", "개인·학교 프로젝트"], ["work", "직업으로 제작"]], b.prod_exp) + "</div>" +
      '<div class="q"><div class="q-label">캐릭터 목소리를 직접 만들거나 고르는 일(성우 섭외, 음성 합성 포함)을 해 본 적이 있습니까?</div>' +
      choiceGroup("voice_exp", [["none", "없음"], ["1_2", "1~2회"], ["3_plus", "3회 이상"]], b.voice_exp) + "</div>" +
      '<div class="q"><div class="q-label">지금 헤드폰이나 이어폰을 착용하고 계십니까?</div>' +
      choiceGroup("headphones", [["yes", "예"], ["no", "아니요"]], b.headphones) +
      '<p class="small muted" style="margin-top:6px">목소리의 작은 차이를 들어야 하므로 헤드폰이나 이어폰 착용을 부탁드립니다.</p></div>' +
      '<div class="actions"><button class="btn" id="back" type="button">이전</button><button class="btn primary" id="next" type="button">다음</button></div></div>';
    const nx = document.getElementById("next");
    const upd = () => { nx.disabled = !(b.prod_exp && b.voice_exp && b.headphones === "yes"); };
    app.querySelectorAll(".choice input").forEach((inp) => {
      inp.onchange = () => {
        b[inp.name] = inp.value;
        app.querySelectorAll('input[name="' + inp.name + '"]').forEach((o) => o.parentElement.classList.toggle("on", o.checked));
        save(); upd();
      };
    });
    upd();
    document.getElementById("back").onclick = () => go(-1);
    nx.onclick = () => go(1);
  }

  function renderSoundcheck() {
    const sc = st.soundcheck;
    app.innerHTML =
      '<div class="card"><div class="eyebrow">소리 확인</div><h2>소리가 잘 들리는지 확인해 주십시오</h2>' +
      "<p>아래 버튼을 눌러 예시 목소리를 듣고, 편하게 들리도록 음량을 맞춰 주십시오. 설문 중에는 음량을 바꾸지 말아 주십시오.</p>" +
      playerHTML("sc", "예시 목소리", sc.plays ? "들었습니다. 다시 들을 수 있습니다." : "재생 버튼을 눌러 주십시오.", true) +
      '<label class="check"><input type="checkbox" id="ok"' + (sc.ok_at ? " checked" : "") + (sc.plays ? "" : " disabled") + "><span>소리가 잘 들리고, 음량을 맞췄습니다.</span></label>" +
      '<div class="actions"><button class="btn" id="back" type="button">이전</button><button class="btn primary" id="next" type="button">다음</button></div></div>';
    const ok = document.getElementById("ok"), nx = document.getElementById("next");
    const upd = () => { nx.disabled = !ok.checked; };
    document.getElementById("btn-sc").onclick = (e) => playClip(src(M.soundcheck), "sc", e.currentTarget, document.getElementById("bar-sc"), () => {
      sc.plays++; ok.disabled = false;
      document.getElementById("stat-sc").textContent = "들었습니다. 다시 들을 수 있습니다.";
      save();
    });
    ok.onchange = () => { sc.ok_at = ok.checked ? nowIso() : null; save(); upd(); };
    upd();
    document.getElementById("back").onclick = () => go(-1);
    nx.onclick = () => go(1);
    const first = st.part_order[0];
    if (first === "fit" && st.fit[0]) preload([src(clipById(st.fit[0].clip_id).audio)]);
  }

  function renderFitIntro() {
    const chars = Array.from(new Set(st.fit.map((t) => t.character)));
    app.innerHTML =
      '<div class="card"><div class="eyebrow">' + partNo("fit") + '</div><h2>적합도 평가</h2>' +
      "<p>게임에 나오는 캐릭터의 설정과 대사가 화면 왼쪽에 나옵니다. 오른쪽의 목소리를 끝까지 듣고, 두 문항에 답해 주십시오.</p>" +
      '<ol class="steps"><li><b>캐릭터에 어울리는 정도</b>: 설정(나이, 직업, 성격)에 비추어 이 목소리가 얼마나 잘 어울리는지</li>' +
      "<li><b>자연스러운 정도</b>: 캐릭터와 상관없이, 게임에 그대로 쓸 수 있을 만큼 소리가 자연스럽고 깨끗한지</li></ol>" +
      "<p>캐릭터 " + chars.length + "명에 대해 여러 목소리를 듣습니다. 같은 캐릭터의 목소리끼리 비교하며 점수를 매겨도 됩니다. 목소리는 몇 번이든 다시 들을 수 있습니다.</p>" +
      '<div class="note">목소리는 모두 같은 대사를 읽습니다. 말투나 감정 표현보다 <b>목소리 자체</b>(음색, 높낮이, 질감, 나이감)를 기준으로 평가해 주십시오.</div>' +
      '<div class="actions"><button class="btn" id="back" type="button">이전</button><button class="btn primary" id="next" type="button">시작</button></div></div>';
    document.getElementById("back").onclick = () => go(-1);
    document.getElementById("next").onclick = () => go(1);
  }

  function partNo(p) { const i = st.part_order.indexOf(p); return st.part_order.length > 1 ? "파트 " + (i + 1) + " / " + st.part_order.length : "평가"; }

  function charCard(chId) {
    const c = (M.characters || {})[chId] || {};
    return '<aside class="charcard"><div class="eyebrow">캐릭터 설정</div><div class="name">' + esc(c.name || chId) + "</div>" +
      "<dl>" + (c.age ? "<dt>나이</dt><dd>" + esc(c.age) + "</dd>" : "") + (c.occupation ? "<dt>직업</dt><dd>" + esc(c.occupation) + "</dd>" : "") +
      (c.personality && c.personality.length ? "<dt>성격</dt><dd><ul>" + c.personality.map((p) => "<li>" + esc(p) + "</li>").join("") + "</ul></dd>" : "") + "</dl>" +
      (c.line ? '<div class="line"><div class="small muted">대사</div>“' + esc(c.line) + "”</div>" : "") + "</aside>";
  }

  function renderFit(i) {
    const t = st.fit[i], clip = clipById(t.clip_id);
    if (!t.t_shown) { t.t_shown = nowIso(); save(); }
    const heard = t.full_listens > 0;
    app.innerHTML =
      '<div class="card"><div class="eyebrow">' + partNo("fit") + " · 적합도 평가 " + (i + 1) + " / " + st.fit.length + "</div>" +
      '<div class="trial">' + charCard(t.character) + "<section>" +
      playerHTML("f", "목소리 " + (i + 1), heard ? "끝까지 들었습니다. 다시 들을 수 있습니다." : "재생 버튼을 눌러 끝까지 들어 주십시오.", true) +
      '<div class="q"><div class="q-label">이 목소리는 이 캐릭터에 잘 어울린다.</div>' + scaleHTML("fit", "전혀 그렇지 않다", "보통이다", "매우 그렇다", t.fit) + "</div>" +
      '<div class="q"><div class="q-label">이 목소리는 게임에 그대로 쓸 수 있을 만큼 자연스럽다.</div>' + scaleHTML("natural", "전혀 그렇지 않다", "보통이다", "매우 그렇다", t.natural) + "</div>" +
      "</section></div>" +
      '<div class="actions"><span class="hint" id="hint"></span><button class="btn" id="back" type="button">이전</button><button class="btn primary" id="next" type="button">다음</button></div></div>';
    const nx = document.getElementById("next"), hint = document.getElementById("hint");
    const btns = app.querySelectorAll(".scale-btn");
    const upd = () => {
      const listened = t.full_listens > 0;
      btns.forEach((b) => { b.disabled = !listened; });
      nx.disabled = !(listened && t.fit && t.natural);
      hint.textContent = !listened ? "목소리를 끝까지 들으면 답할 수 있습니다." : (!t.fit || !t.natural ? "두 문항에 모두 답해 주십시오." : "");
    };
    document.getElementById("btn-f").onclick = (e) => playClip(src(clip.audio), "f" + i, e.currentTarget, document.getElementById("bar-f"), () => {
      t.full_listens++;
      if (!t.t_first_end) t.t_first_end = nowIso();
      document.getElementById("stat-f").textContent = "끝까지 들었습니다. 다시 들을 수 있습니다.";
      save(); upd();
    }, () => { t.n_plays++; save(); });
    btns.forEach((b) => {
      b.onclick = () => {
        const name = b.dataset.scale, v = Number(b.dataset.v);
        t[name] = v; t.t_answer = nowIso();
        app.querySelectorAll('.scale-btn[data-scale="' + name + '"]').forEach((o) => { o.classList.toggle("on", o === b); o.setAttribute("aria-checked", o === b); });
        save(); upd();
      };
    });
    upd();
    document.getElementById("back").onclick = () => go(-1);
    nx.onclick = () => go(1);
    // 다음 클립 미리 받기
    const nxt = st.fit[i + 1];
    if (nxt) preload([src(clipById(nxt.clip_id).audio)]);
  }

  function renderAxisIntro() {
    const ax = M.axes || {};
    app.innerHTML =
      '<div class="card"><div class="eyebrow">' + partNo("axis") + '</div><h2>방향 듣기</h2>' +
      "<p>같은 사람처럼 들리는 목소리 두 개를 차례로 듣고, 질문에 해당하는 쪽을 골라 주십시오. 두 목소리를 모두 끝까지 들어야 고를 수 있으며, 몇 번이든 다시 들을 수 있습니다.</p>" +
      '<ol class="steps">' + Object.keys(ax).map((k) => "<li>" + esc(ax[k].question) + "</li>").join("") + "</ol>" +
      '<div class="note">차이가 작게 느껴지더라도 조금이라도 더 가깝다고 생각되는 쪽을 골라 주십시오.</div>' +
      '<div class="actions"><button class="btn" id="back" type="button">이전</button><button class="btn primary" id="next" type="button">시작</button></div></div>';
    document.getElementById("back").onclick = () => go(-1);
    document.getElementById("next").onclick = () => go(1);
  }

  function renderAxis(i) {
    const t = st.axis[i], pair = pairById(t.pair_id), ax = (M.axes || {})[pair.axis] || {};
    if (!t.t_shown) { t.t_shown = nowIso(); save(); }
    app.innerHTML =
      '<div class="card"><div class="eyebrow">' + partNo("axis") + " · 방향 듣기 " + (i + 1) + " / " + st.axis.length + "</div>" +
      "<h2>" + esc(ax.question || "어느 쪽입니까?") + "</h2>" +
      '<div class="pair">' + playerHTML("a0", "목소리 1", "", false) + playerHTML("a1", "목소리 2", "", false) + "</div>" +
      '<div class="pick"><button type="button" class="scale-btn" data-c="1">목소리 1</button><button type="button" class="scale-btn" data-c="2">목소리 2</button></div>' +
      '<div class="actions"><span class="hint" id="hint"></span><button class="btn" id="back" type="button">이전</button><button class="btn primary" id="next" type="button">다음</button></div></div>';
    const nx = document.getElementById("next"), hint = document.getElementById("hint");
    const picks = app.querySelectorAll(".pick .scale-btn");
    const statusText = (k) => (t.full_listens[k] ? "끝까지 들었습니다" : "끝까지 들어 주십시오");
    const upd = () => {
      const both = t.full_listens[0] > 0 && t.full_listens[1] > 0;
      picks.forEach((b) => { b.disabled = !both; b.classList.toggle("on", t.choice === Number(b.dataset.c)); });
      nx.disabled = !(both && t.choice);
      hint.textContent = !both ? "두 목소리를 모두 끝까지 들으면 고를 수 있습니다." : (!t.choice ? "한쪽을 골라 주십시오." : "");
      [0, 1].forEach((k) => { document.getElementById("stat-a" + k).textContent = statusText(k); document.getElementById("pl-a" + k).classList.toggle("done", t.full_listens[k] > 0); });
    };
    [0, 1].forEach((k) => {
      const fileIdx = t.presented[k];
      document.getElementById("btn-a" + k).onclick = (e) => playClip(src(pair.audio[fileIdx]), "a" + i + "_" + k, e.currentTarget, document.getElementById("bar-a" + k), () => {
        t.full_listens[k]++; save(); upd();
      }, () => { t.n_plays[k]++; save(); });
    });
    picks.forEach((b) => {
      b.onclick = () => {
        t.choice = Number(b.dataset.c);
        t.chosen_file = t.presented[t.choice - 1];
        t.t_answer = nowIso();
        save(); upd();
      };
    });
    upd();
    document.getElementById("back").onclick = () => go(-1);
    nx.onclick = () => go(1);
    const nxt = st.axis[i + 1];
    if (nxt) { const p = pairById(nxt.pair_id); preload(p.audio.map(src)); }
  }

  function renderComment() {
    app.innerHTML =
      '<div class="card"><div class="eyebrow">마지막 문항</div><h2>의견</h2>' +
      '<label class="field"><span>평가하면서 기준으로 삼은 점이나 눈에 띈 점이 있었다면 적어 주십시오. (선택)</span><textarea id="cm" maxlength="2000">' + esc(st.comment) + "</textarea></label>" +
      '<div class="actions"><button class="btn" id="back" type="button">이전</button><button class="btn primary" id="next" type="button">제출 화면으로</button></div></div>';
    const cm = document.getElementById("cm");
    cm.oninput = () => { st.comment = cm.value; save(); };
    document.getElementById("back").onclick = () => go(-1);
    document.getElementById("next").onclick = () => go(1);
  }

  function payload() {
    const p = JSON.parse(JSON.stringify(st));
    delete p.pages; delete p.page; delete p.submit;
    p.finished_at = p.finished_at || nowIso();
    p.client_version = "rater-survey-1";
    return p;
  }

  function download() {
    const data = payload();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "voicemap_rating_" + (st.rater_id || "rater").replace(/[^A-Za-z0-9_-]/g, "") + "_" + st.submission_id + ".json";
    document.body.appendChild(a); a.click(); a.remove();
  }

  async function send() {
    if (!st.finished_at) { st.finished_at = nowIso(); save(); }
    const body = JSON.stringify(payload());
    try {
      const r = await fetch(CFG.ENDPOINT_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || "저장 실패");
      st.submit = { status: "ok", at: nowIso(), mode: "confirmed" };
    } catch (e) {
      // 응답을 읽지 못하는 환경(교차 출처 제한)에 대비해 한 번 더 보낸다. 서버는 submission_id로 중복을 걸러낸다.
      try {
        await fetch(CFG.ENDPOINT_URL, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" }, body });
        st.submit = { status: "ok", at: nowIso(), mode: "unconfirmed" };
      } catch (e2) {
        st.submit = { status: "error", at: nowIso(), mode: String(e2 && e2.message || e2) };
      }
    }
    save();
    renderSubmit();
  }

  function renderSubmit() {
    const code = st.submission_id.slice(0, 6).toUpperCase();
    const s = st.submit || {};
    const hasEndpoint = !!(CFG.ENDPOINT_URL && CFG.ENDPOINT_URL.trim());
    let body = "";
    if (s.status === "ok") {
      body = '<div class="note ok">응답이 전송되었습니다. 참여해 주셔서 감사합니다.</div>' +
        "<p>완료 코드</p><p><span class=\"code\">" + code + "</span></p>" +
        '<p class="small muted">이 창은 닫으셔도 됩니다. 혹시 진행자가 요청하면 아래 버튼으로 응답 파일을 내려받아 보내 주십시오.</p>' +
        '<div class="actions"><button class="btn" id="dl" type="button">응답 파일 내려받기</button></div>';
    } else if (!hasEndpoint) {
      body = '<div class="note warn">이 설문에는 제출 주소가 설정되어 있지 않습니다. 아래 버튼으로 응답 파일을 내려받아 진행자에게 보내 주십시오.</div>' +
        "<p>완료 코드</p><p><span class=\"code\">" + code + "</span></p>" +
        '<div class="actions"><button class="btn primary" id="dl" type="button">응답 파일 내려받기</button></div>';
    } else {
      body = (s.status === "error" ? '<div class="note err">전송하지 못했습니다(' + esc(s.mode) + '). 인터넷 연결을 확인하고 다시 눌러 주십시오. 계속 실패하면 응답 파일을 내려받아 진행자에게 보내 주십시오.</div>' : "") +
        "<p>모든 문항에 답하셨습니다. 아래 버튼을 눌러 응답을 제출해 주십시오.</p>" +
        '<div class="actions"><button class="btn" id="back" type="button">이전</button><button class="btn" id="dl" type="button">응답 파일 내려받기</button><button class="btn primary" id="send" type="button">제출하기</button></div>';
    }
    app.innerHTML = '<div class="card"><div class="eyebrow">제출</div><h2>' + (s.status === "ok" ? "평가가 끝났습니다" : "응답 제출") + "</h2>" + body + "</div>";
    const dl = document.getElementById("dl"); if (dl) dl.onclick = download;
    const bk = document.getElementById("back"); if (bk) bk.onclick = () => go(-1);
    const sd = document.getElementById("send");
    if (sd) sd.onclick = () => { sd.disabled = true; sd.textContent = "제출하는 중…"; send(); };
  }

  function renderResume(saved) {
    app.innerHTML = '<div class="card"><h2>진행하던 평가가 있습니다</h2><p>평가자 번호 <b>' + esc(saved.rater_id || "(없음)") + "</b>로 진행하던 기록이 이 브라우저에 남아 있습니다.</p>" +
      '<div class="actions"><button class="btn" id="fresh" type="button">처음부터 새로</button><button class="btn primary" id="resume" type="button">이어서 하기</button></div></div>';
    document.getElementById("resume").onclick = () => { st = saved; render(); };
    document.getElementById("fresh").onclick = () => {
      if (!confirm("지금까지의 응답이 이 브라우저에서 지워집니다. 처음부터 다시 하시겠습니까?")) return;
      clearSaved(); st = newState(); save(); render();
    };
  }

  // ---------- 시작 ----------
  async function init() {
    try {
      const r = await fetch(CFG.MANIFEST_URL, { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      M = await r.json();
    } catch (e) {
      app.innerHTML = '<div class="card"><div class="note err">설문 자료를 불러오지 못했습니다(' + esc(e.message) + "). 잠시 뒤 새로고침해 주십시오.</div></div>";
      return;
    }
    if (M.demo) document.getElementById("demo-banner").classList.remove("hidden");
    if (!(M.fit || []).length && !(M.axis || []).length) {
      app.innerHTML = '<div class="card"><div class="note warn">아직 평가할 자료가 없습니다.</div></div>';
      return;
    }
    // 한 PC에서 여러 평가자가 차례로 할 때: 주소에 ?new=1 을 붙이면 이 브라우저의 기록을 지우고 새로 시작한다.
    if (params.get("new") === "1") clearSaved();
    const saved = load();
    if (saved && saved.study_id === CFG.STUDY_ID && saved.manifest_version === M.version && saved.started_at) {
      if (saved.submit && saved.submit.status === "ok") { st = saved; st.page = st.pages.length - 1; render(); return; }
      renderResume(saved);
      return;
    }
    st = newState();
    render();
  }
  init();
})();
