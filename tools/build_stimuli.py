#!/usr/bin/env python3
"""서버의 세션 폴더(app_data/sessions)에서 평가자 설문 자료를 만든다.

만드는 것
  <사이트>/stimuli/manifest.json        공개. 클립 id, 캐릭터, 음성 파일 경로만 있다(조건 정보 없음)
  <사이트>/stimuli/audio/fit/f01.wav…   적합도 평가 클립(참가자 최종 목소리). 번호는 무작위로 섞어 붙인다
  <사이트>/stimuli/audio/axis/a01_1.wav… 방향 듣기 쌍. 두 파일 중 어느 쪽이 축 위쪽인지는 무작위
  <사이트>/stimuli/audio/soundcheck.wav 소리 확인용 예시
  <사이트>_private/key.json            비공개. 클립 → 참가자·도구, 쌍 → 정답 파일. 사이트 폴더 밖에 두어 실수로 올라가지 않게 한다

사용
  python3 tools/build_stimuli.py --sessions <복사해 온 app_data/sessions 폴더>
  (옵션은 --help. 표준 라이브러리만 쓴다)

규칙
  - 적합도: 시험용(test)·제외(excluded) 세션은 뺀다. 과제(kind=brief)의 최종 목소리 미리듣기(finals/<과제>__preview.wav)만 쓴다.
    초기화 전 시도(finals/<과제>__a<n>…)는 쓰지 않는다. 시간 초과로 고른 목소리가 없는 과제는 빠지고 경고를 낸다.
  - 방향 듣기: 기본은 시험용 세션의 펼친 목소리(kind=expanded)에서, 같은 가운데 목소리를 기준으로
    x축(dx=-k, +k, dy=0)과 y축(dx=0, dy=-k, +k) 양 끝 쌍을 고른다. 설명이 서로 다른 기준 목소리를 우선 고른다.
"""
import argparse
import hashlib
import json
import os
import random
import shutil
import sys
from datetime import datetime, timezone

AXES = {
    "x": {"name": "음높이·무게감", "lo": "가볍고 높은", "hi": "묵직하고 낮은",
          "question": "두 목소리 중 어느 쪽이 더 묵직하고 낮습니까?"},
    "y": {"name": "질감", "lo": "부드럽고 매끈한", "hi": "거칠고 허스키한",
          "question": "두 목소리 중 어느 쪽이 더 거칠고 허스키합니까?"},
}


def read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)


def audio_path(sessions_dir, voice):
    """세션 목소리의 audio_url(/audio/s/<sid>/<파일>) → 실제 파일 경로"""
    url = voice.get("audio_url") or ""
    parts = url.strip("/").split("/")
    if len(parts) >= 4 and parts[0] == "audio" and parts[1] == "s":
        return os.path.join(sessions_dir, parts[2], "audio", parts[3])
    return None


def load_sessions(sessions_dir):
    out = []
    for sid in sorted(os.listdir(sessions_dir)):
        d = os.path.join(sessions_dir, sid)
        sj = read_json(os.path.join(d, "session.json"))
        if not os.path.isdir(d) or sj is None:
            continue
        out.append({"sid": sid, "dir": d, "session": sj})
    return out


def collect_fit(sessions, warnings, include_excluded=False):
    clips = []
    for s in sessions:
        sj = s["session"]
        if sj.get("test"):
            continue
        if sj.get("excluded") and not include_excluded:
            continue
        fdir = os.path.join(s["dir"], "finals")
        if not os.path.isdir(fdir):
            continue
        for fn in sorted(os.listdir(fdir)):
            if not fn.endswith(".json") or "__" in fn:
                continue
            rec = read_json(os.path.join(fdir, fn), {}) or {}
            if rec.get("kind") != "brief":
                continue
            pid = rec.get("participant_id") or sj.get("participant_id")
            prev = (rec.get("files") or {}).get("preview")
            wav = os.path.join(s["dir"], prev) if prev else None
            if not wav or not os.path.isfile(wav):
                warnings.append(f"적합도: {pid} {rec.get('task_id')} ({rec.get('condition')}) 최종 목소리 파일 없음 (사유: {rec.get('reason')}, {rec.get('errors')})")
                continue
            voice = rec.get("voice") or {}
            clips.append({
                "src": wav, "participant_id": pid, "session_id": s["sid"], "group": rec.get("group"),
                "condition": rec.get("condition"), "stimulus": rec.get("stimulus"), "task_id": rec.get("task_id"),
                "block": rec.get("block"), "voice_kind": voice.get("kind"), "voice_id": voice.get("id"),
                "reason": rec.get("reason"), "elapsed_s": rec.get("elapsed_s"),
            })
    # 참가자마다 두 도구가 모두 있는지 확인
    byp = {}
    for c in clips:
        byp.setdefault(c["participant_id"], set()).add(c["condition"])
    for p, conds in sorted(byp.items()):
        if conds != {"map", "baseline"}:
            warnings.append(f"적합도: {p}는 한 도구의 클립만 있음({sorted(conds)}). 짝 비교에서 빠진다")
    return clips


def root_description(voices_by_id, vid, depth=0):
    v = voices_by_id.get(vid) or {}
    if v.get("description"):
        return v["description"]
    if depth > 10:
        return ""
    for p in v.get("parents") or []:
        d = root_description(voices_by_id, p, depth + 1)
        if d:
            return d
    if v.get("root") and v.get("root") != vid:
        return root_description(voices_by_id, v["root"], depth + 1)
    return ""


def collect_axis(sessions, sessions_dir, n_seeds, only_sids, warnings, rnd):
    cands = []
    for s in sessions:
        if only_sids:
            if s["sid"] not in only_sids:
                continue
        elif not s["session"].get("test"):
            continue
        voices = read_json(os.path.join(s["dir"], "voices.json"), []) or []
        by_id = {v.get("id"): v for v in voices}
        groups = {}
        for v in voices:
            if v.get("kind") == "expanded" and v.get("source_id") is not None:
                groups.setdefault(v["source_id"], []).append(v)
        for src_id, vs in groups.items():
            def find(dx, dy):
                for v in vs:
                    if int(v.get("dx", 99)) == dx and int(v.get("dy", 99)) == dy:
                        p = audio_path(sessions_dir, v)
                        if p and os.path.isfile(p):
                            return v, p
                return None
            steps = sorted({abs(int(v.get("dx", 0))) for v in vs} | {abs(int(v.get("dy", 0))) for v in vs}, reverse=True)
            for k in steps:
                if k == 0:
                    continue
                xl, xh, yl, yh = find(-k, 0), find(k, 0), find(0, -k), find(0, k)
                if xl and xh and yl and yh:
                    # 두 클립이 같은 문장을 말하는지
                    same = len({xl[0].get("text_key"), xh[0].get("text_key"), yl[0].get("text_key"), yh[0].get("text_key")}) == 1
                    if not same:
                        warnings.append(f"방향: {s['sid']} {src_id} 펼친 목소리들의 문장이 서로 다름. 건너뜀")
                        break
                    center = by_id.get(src_id) or {}
                    cands.append({"session_id": s["sid"], "source_id": src_id, "steps": k,
                                  "description": root_description(by_id, src_id), "center": center,
                                  "center_path": audio_path(sessions_dir, center) if center else None,
                                  "x": (xl, xh), "y": (yl, yh)})
                    break
    if not cands:
        warnings.append("방향: 양 끝이 모두 있는 펼친 목소리 묶음이 없음. 시험용 세션에서 후보를 만들어 자동 펼치기가 끝날 때까지 기다렸는지 확인")
        return [], None
    # 설명이 서로 다른 것을 먼저, 같은 설명은 뒤로
    rnd.shuffle(cands)
    seen, first, rest = set(), [], []
    for c in cands:
        key = (c["description"] or "").strip()
        (rest if key in seen else first).append(c)
        seen.add(key)
    chosen = (first + rest)[:n_seeds]
    if len(chosen) < n_seeds:
        warnings.append(f"방향: 기준 목소리 {n_seeds}개를 원했지만 {len(chosen)}개만 찾음")
    soundcheck = None
    return chosen, soundcheck


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    site_default = os.path.dirname(here)
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sessions", required=True, help="복사해 온 app_data/sessions 폴더")
    ap.add_argument("--study", default=os.path.join(site_default, "..", "app", "study", "study.json"), help="캐릭터 설정을 읽을 study.json")
    ap.add_argument("--site", default=site_default, help="설문 사이트 폴더(기본: 이 스크립트의 상위 폴더)")
    ap.add_argument("--key-out", default=None, help="조건 키 저장 위치(기본: 사이트 폴더 옆 <사이트>_private/key.json)")
    ap.add_argument("--axis-sessions", default="", help="방향 쌍을 고를 세션 id(쉼표로 구분). 비우면 시험용 세션 전부")
    ap.add_argument("--axis-seeds", type=int, default=6, help="방향 듣기 기준 목소리 수(축마다 같은 수의 쌍)")
    ap.add_argument("--parts", default="fit,axis", help="만들 파트: fit, axis 또는 fit,axis")
    ap.add_argument("--include-excluded", action="store_true", help="제외 표시된 세션도 적합도에 넣는다(기본: 뺌)")
    ap.add_argument("--seed", type=int, default=None, help="클립 번호를 섞을 난수 시드(기본: 매번 다름)")
    ap.add_argument("--demo", action="store_true", help="데모 자료로 표시하고 조건 키를 manifest에 넣는다(실제 연구에 쓰지 말 것)")
    a = ap.parse_args()

    parts = {p.strip() for p in a.parts.split(",") if p.strip()}
    rnd = random.Random(a.seed)
    warnings = []
    sessions_dir = os.path.abspath(a.sessions)
    site = os.path.abspath(a.site)
    key_out = a.key_out or os.path.join(os.path.dirname(site), os.path.basename(site) + "_private", "key.json")
    stim = os.path.join(site, "stimuli")
    adir = os.path.join(stim, "audio")

    study = read_json(a.study)
    if not study:
        sys.exit(f"study.json을 읽지 못했습니다: {a.study}")
    sessions = load_sessions(sessions_dir)
    if not sessions:
        sys.exit(f"세션을 찾지 못했습니다: {sessions_dir}")

    fit = collect_fit(sessions, warnings, a.include_excluded) if "fit" in parts else []
    only = {x.strip() for x in a.axis_sessions.split(",") if x.strip()}
    axis_seeds, _ = collect_axis(sessions, sessions_dir, a.axis_seeds, only, warnings, rnd) if "axis" in parts else ([], None)

    # 이전 자료 지우기(이 스크립트가 만든 폴더만)
    for sub in ("fit", "axis"):
        shutil.rmtree(os.path.join(adir, sub), ignore_errors=True)
    os.makedirs(os.path.join(adir, "fit"), exist_ok=True)
    os.makedirs(os.path.join(adir, "axis"), exist_ok=True)

    h = hashlib.sha1()
    key = {"fit": {}, "axis": {}}
    m_fit, m_axis = [], []

    order = list(range(len(fit)))
    rnd.shuffle(order)
    for n, i in enumerate(order, 1):
        c = fit[i]
        cid = f"f{n:02d}"
        rel = f"audio/fit/{cid}.wav"
        shutil.copyfile(c["src"], os.path.join(stim, rel))
        h.update(open(c["src"], "rb").read())
        m_fit.append({"id": cid, "character": c["stimulus"], "audio": rel})
        key["fit"][cid] = {k: c[k] for k in ("participant_id", "session_id", "group", "condition", "stimulus", "task_id", "block", "voice_kind", "voice_id", "reason", "elapsed_s")}
    m_fit.sort(key=lambda x: x["id"])

    pairs = []
    for sd in axis_seeds:
        for ax in ("x", "y"):
            pairs.append((sd, ax))
    rnd.shuffle(pairs)
    for n, (sd, ax) in enumerate(pairs, 1):
        pid = f"a{n:02d}"
        lo, hi = sd[ax]
        hi_idx = rnd.randint(0, 1)
        files = [None, None]
        files[hi_idx], files[1 - hi_idx] = hi, lo
        rels = []
        for j, (v, p) in enumerate(files):
            rel = f"audio/axis/{pid}_{j + 1}.wav"
            shutil.copyfile(p, os.path.join(stim, rel))
            h.update(open(p, "rb").read())
            rels.append(rel)
        m_axis.append({"id": pid, "axis": ax, "audio": rels})
        key["axis"][pid] = {"axis": ax, "hi": hi_idx, "session_id": sd["session_id"], "source_id": sd["source_id"],
                            "description": sd["description"], "steps": sd["steps"],
                            "lo_voice": lo[0].get("id"), "hi_voice": hi[0].get("id")}
    m_axis.sort(key=lambda x: x["id"])

    # 소리 확인: 방향 기준 목소리(가운데) → 없으면 적합도 첫 클립
    sc_src = next((sd["center_path"] for sd in axis_seeds if sd.get("center_path") and os.path.isfile(sd["center_path"])), None)
    if not sc_src and fit:
        sc_src = fit[0]["src"]
    if sc_src:
        shutil.copyfile(sc_src, os.path.join(adir, "soundcheck.wav"))
    else:
        warnings.append("소리 확인용 클립을 만들지 못함")

    used_chars = sorted({c["character"] for c in m_fit})
    briefs = study.get("briefs") or {}
    characters = {}
    for cid in used_chars:
        b = briefs.get(cid) or {}
        characters[cid] = {k: b.get(k) for k in ("name", "age", "occupation", "personality", "line")}
        characters[cid]["gender"] = b.get("gender")

    created = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    version = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M") + "-" + h.hexdigest()[:8]
    manifest = {
        "version": version, "created": created, "demo": bool(a.demo),
        "study_version": study.get("version"),
        "characters": characters, "axes": AXES,
        "soundcheck": "audio/soundcheck.wav",
        "fit": m_fit, "axis": m_axis,
    }
    key["manifest_version"] = version
    key["created"] = created
    key["sessions_dir"] = sessions_dir
    if a.demo:
        manifest["demo_key"] = key
    write_json(os.path.join(stim, "manifest.json"), manifest)
    write_json(key_out, key)

    # 요약
    print(f"자료 버전: {version}{' (데모)' if a.demo else ''}")
    print(f"적합도 클립: {len(m_fit)}개 (참가자 {len({c['participant_id'] for c in fit})}명, 캐릭터 {used_chars})")
    for cond in ("map", "baseline"):
        print(f"  {cond}: {sum(1 for c in fit if c['condition'] == cond)}개")
    print(f"방향 쌍: {len(m_axis)}개 (기준 목소리 {len(axis_seeds)}개 × 축 2)")
    for sd in axis_seeds:
        print(f"  {sd['session_id']} {sd['source_id']} ±{sd['steps']}단계  설명: {sd['description']}")
    print(f"manifest: {os.path.join(stim, 'manifest.json')}")
    print(f"조건 키(비공개, 올리지 말 것): {key_out}")
    if warnings:
        print("\n경고:")
        for w in warnings:
            print("  - " + w)


if __name__ == "__main__":
    main()
