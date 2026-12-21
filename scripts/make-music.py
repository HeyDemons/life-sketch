#!/usr/bin/env python3
"""Synthesize Life Sketch's original background music.

Every note here is generated from first principles with numpy (additive
synthesis + a synthetic reverb), so the tracks are original and carry no third
party samples or recordings. Output: public/music/<id>.m4a (AAC 128 kbps).

Design rules
- 60-75 s, a whole number of bars, gentle dynamics.
- Loop-friendly: the reverb is a *circular* convolution and every note tail that
  runs past the end is folded back onto the head, so the last sample flows into
  the first. The renderer adds its own fade in/out.
- Loudness targets about -16 LUFS integrated with true peak <= -1.5 dBTP,
  measured with ffmpeg's loudnorm analyser (not guessed from RMS).

Usage: python3 scripts/make-music.py [--only <id>] [--keep-wav DIR]
Requires numpy and ffmpeg/ffprobe on PATH.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
import wave
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

SR = 44100
ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "music"
TARGET_LUFS = -16.0
TRUE_PEAK_LIMIT = -1.5  # dBTP


def midi_hz(note: float) -> float:
    return 440.0 * 2.0 ** ((note - 69) / 12)


NOTE_INDEX = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def n(name: str) -> int:
    """'C4' -> 60, 'F#3' -> 54, 'Bb4' -> 70."""
    m = re.fullmatch(r"([A-G])([#b]?)(-?\d)", name)
    if not m:
        raise ValueError(name)
    base = NOTE_INDEX[m.group(1)] + {"#": 1, "b": -1, "": 0}[m.group(2)]
    return base + 12 * (int(m.group(3)) + 1)


@dataclass
class Track:
    id: str
    bpm: float
    bars: int
    beats_per_bar: int = 4
    buf: np.ndarray = field(init=False)

    def __post_init__(self) -> None:
        self.length = int(round(self.seconds * SR))
        # stereo buffer, wrapped at the end (see add())
        self.buf = np.zeros((2, self.length), dtype=np.float64)

    @property
    def beat(self) -> float:
        return 60.0 / self.bpm

    @property
    def seconds(self) -> float:
        return self.bars * self.beats_per_bar * self.beat

    def add(self, start_s: float, mono: np.ndarray, pan: float = 0.0, gain: float = 1.0) -> None:
        """Mix a mono voice at start_s, equal-power pan in [-1, 1]; tails wrap."""
        left = np.cos((pan + 1) * np.pi / 4) * gain
        right = np.sin((pan + 1) * np.pi / 4) * gain
        start = int(round(start_s * SR)) % self.length
        idx = (start + np.arange(mono.size)) % self.length
        np.add.at(self.buf[0], idx, mono * left)
        np.add.at(self.buf[1], idx, mono * right)


# ----------------------------------------------------------------- voices

def env_adsr(n_samples: int, attack: float, release_at: float, release: float) -> np.ndarray:
    t = np.arange(n_samples) / SR
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    r = np.clip(1 - (t - release_at) / max(release, 1e-4), 0, 1)
    return a * r


def music_box(freq: float, length: float = 2.6) -> np.ndarray:
    """Plucked steel comb: bright partials (incl. inharmonic ones) that decay fast."""
    ns = int(length * SR)
    t = np.arange(ns) / SR
    partials = [(1.0, 1.0, 1.6), (2.0, 0.28, 3.2), (3.01, 0.12, 5.0), (5.43, 0.06, 7.5), (8.12, 0.025, 11)]
    out = np.zeros(ns)
    for ratio, amp, decay in partials:
        f = freq * ratio
        if f > SR * 0.45:
            continue
        out += amp * np.sin(2 * np.pi * f * t) * np.exp(-t * decay)
    attack = np.clip(t / 0.002, 0, 1)
    tail = np.clip((length - t) / 0.25, 0, 1)
    return out * attack * tail


def felt_piano(freq: float, hold: float, velocity: float = 0.8) -> np.ndarray:
    """Soft hammer: few partials, slight stretch, warm low-passed tone."""
    length = hold + 1.6
    ns = int(length * SR)
    t = np.arange(ns) / SR
    out = np.zeros(ns)
    b = 0.00035  # inharmonicity
    for k in range(1, 9):
        f = freq * k * np.sqrt(1 + b * k * k)
        if f > 6000:
            break
        amp = (1.0 / k ** 1.9) * (0.55 + 0.45 * velocity)
        decay = 0.9 + 0.55 * k + freq / 900
        out += amp * np.sin(2 * np.pi * f * t + 0.3 * k) * np.exp(-t * decay)
    # felt thump
    out += 0.06 * np.sin(2 * np.pi * freq * 0.5 * t) * np.exp(-t * 18)
    env = env_adsr(ns, 0.008, hold, 0.9)
    return out * env * velocity


def warm_pluck(freq: float, length: float = 1.4) -> np.ndarray:
    """Rounded triangle-ish pluck for arpeggios."""
    ns = int(length * SR)
    t = np.arange(ns) / SR
    out = np.zeros(ns)
    for k in (1, 3, 5, 7):
        f = freq * k
        if f > 7000:
            break
        out += ((-1) ** ((k - 1) // 2)) / k ** 2 * np.sin(2 * np.pi * f * t) * np.exp(-t * (2.0 + 1.6 * k))
    out += 0.35 * np.sin(2 * np.pi * freq * 2.0 * t) * np.exp(-t * 4.5)
    return out * env_adsr(ns, 0.006, length - 0.3, 0.3)


def pad(freqs: list[float], length: float, rng: np.random.Generator) -> np.ndarray:
    """Slow, detuned sine pad with gentle swell — sits far behind the melody."""
    ns = int(length * SR)
    t = np.arange(ns) / SR
    out = np.zeros(ns)
    for f in freqs:
        for detune in (-0.0035, 0.0, 0.004):
            phase = rng.uniform(0, 2 * np.pi)
            lfo = 1 + 0.0015 * np.sin(2 * np.pi * rng.uniform(0.08, 0.2) * t)
            out += np.sin(2 * np.pi * f * (1 + detune) * lfo * t + phase)
            out += 0.18 * np.sin(4 * np.pi * f * (1 + detune) * t + phase)
    out /= max(1, len(freqs) * 3)
    attack = min(1.2, length * 0.4)
    env = env_adsr(ns, attack, length - attack, attack)
    return out * env


def reverb(buf: np.ndarray, seconds: float, mix: float, rng: np.random.Generator) -> np.ndarray:
    """Circular convolution with decaying, low-passed noise (decorrelated L/R)."""
    length = buf.shape[1]
    ns = int(seconds * SR)
    t = np.arange(ns) / SR
    wet = np.zeros_like(buf)
    for ch in range(2):
        ir = rng.standard_normal(ns) * np.exp(-t * 6.9 / seconds)
        # soften highs with a short moving average
        kernel = np.ones(9) / 9
        ir = np.convolve(ir, kernel, mode="same")
        ir[: int(0.012 * SR)] = 0  # pre-delay
        ir /= np.sqrt(np.sum(ir ** 2))
        padded = np.zeros(length)
        padded[:ns] = ir
        wet[ch] = np.fft.irfft(np.fft.rfft(buf[ch]) * np.fft.rfft(padded), n=length)
    return buf * (1 - mix) + wet * mix


# ----------------------------------------------------------------- tracks

def paper_lantern() -> Track:
    """Music box lullaby in C major, 84 BPM, 24 bars (~68.6 s)."""
    rng = np.random.default_rng(11)
    tr = Track("paper-lantern", bpm=84, bars=24)
    b = tr.beat
    chords = [["C3", "G3", "E4"], ["A2", "E3", "C4"], ["F2", "C3", "A3"], ["G2", "D3", "B3"]]
    phrase_a = ["E5", "G5", "C6", "G5", "A5", "G5", "E5", "D5", "C5", "E5", "G5", "E5", "F5", "E5", "D5", None]
    phrase_b = ["G5", "A5", "G5", "E5", "D5", "E5", "C5", None, "A4", "C5", "D5", "E5", "D5", "C5", "D5", None]
    phrase_c = ["C6", "B5", "G5", "E5", "A5", "G5", "E5", "C5", "D5", "E5", "G5", "A5", "G5", "E5", "D5", "C5"]
    form = [phrase_a, phrase_b, phrase_a, phrase_c, phrase_b, phrase_c]  # 6 x 4 bars
    for p_i, phrase in enumerate(form):
        for i, note in enumerate(phrase):
            if note is None:
                continue
            start = (p_i * 16 + i) * b
            sway = rng.uniform(-0.012, 0.012)
            vel = 0.75 + 0.2 * (i % 4 == 0) + rng.uniform(-0.05, 0.05)
            tr.add(start + sway, music_box(midi_hz(n(note))), pan=rng.uniform(-0.35, 0.35), gain=0.32 * vel)
            if i % 8 == 0:  # octave sparkle
                tr.add(start + sway + 0.004, music_box(midi_hz(n(note) + 12), 1.6), pan=0.4, gain=0.06)
    for bar in range(tr.bars):
        chord = chords[bar % 4]
        start = bar * 4 * b
        tr.add(start, music_box(midi_hz(n(chord[0])) * 2, 3.0), pan=-0.2, gain=0.16)
        tr.add(start + 2 * b, music_box(midi_hz(n(chord[1])) * 2, 2.4), pan=0.2, gain=0.11)
        tr.add(start, pad([midi_hz(n(x)) for x in chord], 4 * b + 0.9, rng), pan=0.0, gain=0.10)
    tr.buf = reverb(tr.buf, 2.6, 0.32, rng)
    return tr


def autumn_walk() -> Track:
    """Felt piano + soft pad in F major, 72 BPM, 20 bars (~66.7 s)."""
    rng = np.random.default_rng(23)
    tr = Track("autumn-walk", bpm=72, bars=20)
    b = tr.beat
    prog = [
        ("F2", ["A3", "C4", "F4"]),
        ("D2", ["A3", "D4", "F4"]),
        ("Bb1", ["Bb3", "D4", "F4"]),
        ("C2", ["G3", "C4", "E4"]),
        ("F2", ["A3", "C4", "F4"]),
        ("A1", ["A3", "C#4", "E4"]),
        ("D2", ["A3", "D4", "F4"]),
        ("C2", ["Bb3", "C4", "E4"]),
    ]
    melody = [
        # (beat offset in bar, note, beats held) per bar, 8-bar phrase
        [(0, "C5", 1.5), (1.5, "A4", 0.5), (2, "F5", 2)],
        [(0, "E5", 1), (1, "D5", 1), (2, "A4", 2)],
        [(0, "Bb4", 1), (1, "D5", 1), (2, "F5", 1.5), (3.5, "E5", 0.5)],
        [(0, "E5", 2), (2, "C5", 2)],
        [(0, "C5", 1.5), (1.5, "F5", 0.5), (2, "A5", 2)],
        [(0, "G5", 1), (1, "E5", 1), (2, "C#5", 2)],
        [(0, "D5", 1), (1, "F5", 1), (2, "A5", 1), (3, "G5", 1)],
        [(0, "E5", 2), (2, "G4", 1), (3, "C5", 1)],
    ]
    for bar in range(tr.bars):
        bass, chord = prog[bar % 8]
        start = bar * 4 * b
        tr.add(start, felt_piano(midi_hz(n(bass)), 3.4 * b, 0.62), pan=-0.1, gain=0.42)
        for k, note in enumerate(chord):  # gentle broken chord
            tr.add(start + (0.5 + k * 0.5) * b + rng.uniform(0, 0.01), felt_piano(midi_hz(n(note)), 2.5 * b, 0.5), pan=-0.25 + 0.25 * k, gain=0.28)
        tr.add(start, pad([midi_hz(n(x)) for x in chord] + [midi_hz(n(bass) + 12)], 4 * b + 1.0, rng), gain=0.13)
        # melody rests every 4th phrase-bar in the last third for breathing room
        if bar >= 16 and bar % 2 == 1:
            continue
        if bar < 4:
            continue  # intro: chords only
        for off, note, hold in melody[bar % 8]:
            vel = 0.72 + rng.uniform(-0.06, 0.06)
            tr.add(start + off * b + rng.uniform(-0.008, 0.008), felt_piano(midi_hz(n(note)), hold * b * 0.95, vel), pan=0.12, gain=0.36)
    tr.buf = reverb(tr.buf, 3.0, 0.3, rng)
    return tr


def morning_light() -> Track:
    """Warm arpeggios in D major, 96 BPM, 28 bars (70 s)."""
    rng = np.random.default_rng(37)
    tr = Track("morning-light", bpm=96, bars=28)
    b = tr.beat
    prog = [
        ("D2", ["D4", "F#4", "A4", "D5"]),
        ("B1", ["B3", "D4", "F#4", "B4"]),
        ("G1", ["G3", "B3", "D4", "G4"]),
        ("A1", ["A3", "C#4", "E4", "A4"]),
    ]
    pattern = [0, 1, 2, 3, 2, 1, 2, 3]  # eighth notes
    lead = ["A5", "F#5", "E5", "D5", "F#5", "E5", "D5", "B4", "D5", "E5", "F#5", "A5", "G5", "F#5", "E5", None]
    for bar in range(tr.bars):
        bass, chord = prog[bar % 4]
        start = bar * 4 * b
        tr.add(start, felt_piano(midi_hz(n(bass)), 3.6 * b, 0.55), gain=0.38)
        tr.add(start, pad([midi_hz(n(x)) for x in chord[:3]], 4 * b + 1.0, rng), gain=0.11)
        for i, idx in enumerate(pattern):
            vel = 0.8 if i % 2 == 0 else 0.62
            tr.add(start + i * 0.5 * b + rng.uniform(-0.006, 0.006), warm_pluck(midi_hz(n(chord[idx]))), pan=(-0.45 if i % 2 else 0.45), gain=0.21 * vel)
        if 8 <= bar < 24:  # a lead line in the middle section
            note = lead[(bar - 8) * 2 % 16]
            note2 = lead[((bar - 8) * 2 + 1) % 16]
            for off, nn in ((0, note), (2, note2)):
                if nn:
                    tr.add(start + off * b, music_box(midi_hz(n(nn)), 2.2), pan=0.05, gain=0.13)
    tr.buf = reverb(tr.buf, 2.4, 0.28, rng)
    return tr


TRACKS = {"paper-lantern": paper_lantern, "autumn-walk": autumn_walk, "morning-light": morning_light}


# ----------------------------------------------------------------- output

def write_wav(path: Path, buf: np.ndarray) -> None:
    pcm = np.clip(buf.T, -1, 1)
    data = (pcm * 32767).astype("<i2").tobytes()
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(data)


def run(cmd: list[str]) -> str:
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"{cmd[0]} failed: {proc.stderr[-2000:]}")
    return proc.stdout + proc.stderr


def loudness(path: Path) -> dict:
    out = run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af", "loudnorm=print_format=json", "-f", "null", "-"])
    blob = out[out.rindex("{"): out.rindex("}") + 1]
    data = json.loads(blob)
    return {"lufs": float(data["input_i"]), "true_peak": float(data["input_tp"])}


def duration(path: Path) -> float:
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(path)])
    return float(json.loads(out)["format"]["duration"])


def build(track_id: str, work: Path) -> dict:
    track = TRACKS[track_id]()
    buf = track.buf - track.buf.mean(axis=1, keepdims=True)
    buf /= np.max(np.abs(buf)) / 0.5  # provisional level for measurement
    probe = work / f"{track_id}-probe.wav"
    write_wav(probe, buf)
    measured = loudness(probe)
    gain_db = TARGET_LUFS - measured["lufs"]
    # never exceed the true-peak ceiling: lower the whole track instead of limiting
    gain_db = min(gain_db, TRUE_PEAK_LIMIT - measured["true_peak"])
    buf *= 10 ** (gain_db / 20)
    wav = work / f"{track_id}.wav"
    write_wav(wav, buf)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    m4a = OUT_DIR / f"{track_id}.m4a"
    run(["ffmpeg", "-y", "-v", "error", "-i", str(wav), "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(m4a)])
    final = loudness(m4a)
    peak = float(np.max(np.abs(buf)))
    rms_db = float(20 * np.log10(np.sqrt(np.mean(buf ** 2)) + 1e-12))
    seam = float(np.max(np.abs(buf[:, 0] - buf[:, -1])))
    report = {
        "id": track_id,
        "file": m4a.name,
        "duration": round(duration(m4a), 2),
        "bpm": track.bpm,
        "bars": track.bars,
        "lufs": final["lufs"],
        "true_peak_dbtp": final["true_peak"],
        "sample_peak": round(peak, 3),
        "rms_dbfs": round(rms_db, 1),
        "loop_seam_jump": round(seam, 4),
        "clipped_samples": int(np.sum(np.abs(buf) >= 0.999)),
        "bytes": m4a.stat().st_size,
    }
    problems = []
    if not 60 <= report["duration"] <= 75:
        problems.append("duration outside 60-75 s")
    if report["clipped_samples"]:
        problems.append("clipping")
    if final["true_peak"] > -0.5:
        problems.append("true peak too hot")
    if not -20 <= final["lufs"] <= -14:
        problems.append("loudness far from -16 LUFS")
    if seam > 0.05:
        problems.append("audible loop seam")
    report["ok"] = not problems
    report["problems"] = problems
    return report


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", choices=sorted(TRACKS))
    parser.add_argument("--keep-wav", type=Path)
    args = parser.parse_args()
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        print("ffmpeg/ffprobe are required", file=sys.stderr)
        return 1
    ids = [args.only] if args.only else list(TRACKS)
    reports = []
    with tempfile.TemporaryDirectory(prefix="life-sketch-music-") as tmp:
        work = Path(tmp)
        for track_id in ids:
            report = build(track_id, work)
            reports.append(report)
            print(json.dumps(report, ensure_ascii=False))
            if args.keep_wav:
                args.keep_wav.mkdir(parents=True, exist_ok=True)
                shutil.copy(work / f"{track_id}.wav", args.keep_wav / f"{track_id}.wav")
    return 0 if all(r["ok"] for r in reports) else 2


if __name__ == "__main__":
    sys.exit(main())
