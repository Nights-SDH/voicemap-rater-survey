#!/usr/bin/env python3
"""데모용 가짜 세션 폴더를 만든다(실제 음성이 나오기 전에 사이트와 관리자 화면을 시험하기 위한 것).

app_data/sessions 와 같은 구조로 만든다: 참가자 8명(P01~P08, 집단 G1~G4 두 명씩)의 최종 목소리와,
시험용 세션 하나의 후보 6개와 그 둘레로 펼친 목소리(dx, dy ∈ {-2, 0, 2}).
소리는 합성한 신호음이다. x가 클수록 낮게, y가 클수록 거칠게(잡음과 떨림을 섞어) 만들어 방향 듣기를 시험할 수 있다.

사용
  python3 tools/make_demo_sessions.py --out /tmp/demo_sessions
  python3 tools/build_stimuli.py --sessions /tmp/demo_sessions --demo
표준 라이브러리만 쓴다.
"""
import argparse
import json
import math
import os
import random
import struct
import wave

SR = 16000


def synth(path, x, y, seed, dur=2.2):
    """x(0~1): 클수록 낮고 묵직, y(0~1): 클수록 거칠고 허스키"""
    rnd = random.Random(seed)
    f0 = 185.0 * (2 ** (-1.4 * x))
    noise_amt = 0.02 + 0.30 * y
    jitter = 0.002 + 0.03 * y
    n = int(SR * dur)
    phase = 0.0
    frames = bytearray()
    syl = 3.2 + rnd.random()
    for i in range(n):
        t = i / SR
        env = max(0.0, math.sin(math.pi * syl * t)) ** 0.6 * min(1.0, t / 0.05, (dur - t) / 0.08)
        f = f0 * (1 + 0.03 * math.sin(2 * math.pi * 5.1 * t) + jitter * (rnd.random() - 0.5) * 2)
        phase += 2 * math.pi * f / SR
        s = 0.0
        for h in range(1, 9):
            fh = f * h
            amp = 1.0 / h * (1.0 + 0.8 * math.exp(-((fh - 650) / 250) ** 2) + 0.5 * math.exp(-((fh - 1200) / 300) ** 2))
            s += amp * math.sin(h * phase)
        s = s * 0.18 + noise_amt * (rnd.random() * 2 - 1)
        v = max(-1.0, min(1.0, s * env * 0.9))
        frames += struct.pack("<h", int(v * 32000))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(bytes(frames))


def wj(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)


GROUPS = {
    "G1": [("map", "S1"), ("baseline", "S2")],
    "G2": [("map", "S2"), ("baseline", "S1")],
    "G3": [("baseline", "S1"), ("map", "S2")],
    "G4": [("baseline", "S2"), ("map", "S1")],
}
SETS = {"S1": "B3", "S2": "B2"}
# 데모 캐릭터 "정답" 근처: 강두석(B2) 낮고 거침, 마로(B3) 중간 높이·매끈
TARGET = {"B2": (0.8, 0.7), "B3": (0.4, 0.25)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True)
    ap.add_argument("--seed", type=int, default=7)
    a = ap.parse_args()
    rnd = random.Random(a.seed)
    root = os.path.abspath(a.out)

    # 참가자 세션
    gl = ["G1", "G2", "G3", "G4"] * 2
    for i, g in enumerate(gl, 1):
        pid = f"P{i:02d}"
        sid = f"s_demo{i:012x}"
        d = os.path.join(root, sid)
        wj(os.path.join(d, "session.json"), {"session_id": sid, "participant_id": pid, "group": g, "test": False, "excluded": False})
        for b, (cond, sset) in enumerate(GROUPS[g], 1):
            stim = SETS[sset]
            tid = f"b{b}_brief"
            tx, ty = TARGET[stim]
            err = 0.12 if cond == "map" else 0.22  # 데모일 뿐이다
            x = min(1, max(0, tx + rnd.gauss(0, err)))
            y = min(1, max(0, ty + rnd.gauss(0, err)))
            kind = rnd.choice(["candidate", "expanded", "blend"]) if cond == "map" else "candidate"
            synth(os.path.join(d, "finals", f"{tid}__preview.wav"), x, y, seed=i * 10 + b)
            wj(os.path.join(d, "finals", f"{tid}.json"), {
                "session_id": sid, "participant_id": pid, "group": g, "task_id": tid, "kind": "brief",
                "condition": cond, "block": b, "set": sset, "stimulus": stim, "reason": "confirm",
                "elapsed_s": round(rnd.uniform(120, 240), 1),
                "voice": {"id": "c3" if kind == "candidate" else "e12", "kind": kind, "x": x, "y": y},
                "files": {"preview": f"finals/{tid}__preview.wav", "line": f"finals/{tid}__preview.wav", "line_same_as_preview": True},
                "errors": [],
            })

    # 시험용 세션(방향 듣기용)
    sid = "s_demo0000000000ff"
    d = os.path.join(root, sid)
    wj(os.path.join(d, "session.json"), {"session_id": sid, "participant_id": "TEST-AXIS", "group": "G1", "test": True})
    descs = ["가늘고 높은 20대 남자 목소리", "아주 낮고 거친 60대 남자 목소리", "차분하고 부드러운 40대 남자 목소리",
             "허스키하고 낮은 30대 남자 목소리", "밝고 맑은 10대 후반 남자 목소리", "굵고 탁한 50대 남자 목소리"]
    centers = [(0.2, 0.2), (0.8, 0.8), (0.5, 0.2), (0.6, 0.7), (0.15, 0.1), (0.75, 0.55)]
    voices, n_e = [], 0
    step = 0.25 * 2 * 0.5  # 데모 간격
    for ci, (desc, (cx, cy)) in enumerate(zip(descs, centers), 1):
        cid = f"c{ci}"
        synth(os.path.join(d, "audio", f"{cid}.wav"), cx, cy, seed=1000 + ci)
        voices.append({"id": cid, "kind": "candidate", "gender": "male", "x": cx, "y": cy, "description": desc,
                       "round": ci, "text_key": "demo000000", "audio_url": f"/audio/s/{sid}/{cid}.wav"})
        for dx in (-2, 0, 2):
            for dy in (-2, 0, 2):
                if dx == 0 and dy == 0:
                    continue
                n_e += 1
                eid = f"e{n_e}"
                ex, ey = cx + dx / 2 * step, cy + dy / 2 * step
                synth(os.path.join(d, "audio", f"{eid}.wav"), ex, ey, seed=2000 + n_e)
                voices.append({"id": eid, "kind": "expanded", "gender": "male", "x": ex, "y": ey, "parents": [cid],
                               "source_id": cid, "dx": dx, "dy": dy, "root": cid, "offset": [dx, dy], "spacing_steps": 2,
                               "text_key": "demo000000", "audio_url": f"/audio/s/{sid}/{eid}.wav"})
    wj(os.path.join(d, "voices.json"), voices)
    print(f"데모 세션을 만들었습니다: {root} (참가자 8명 + 시험용 1개, 목소리 {len(voices)}개)")


if __name__ == "__main__":
    main()
