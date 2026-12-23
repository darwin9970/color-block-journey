#!/usr/bin/env python3
"""Procedural tactile material audio generator for Color Block Journey.

Synthesizes warm acoustic plucks, felt/cotton friction brushes, warm pads,
mokugyo woodblocks, and minimal felt piano into 44.1kHz PCM WAV intermediates,
converts them to AAC .m4a via /usr/bin/afconvert, emits Cocos 3.8.x .meta
files with deterministic RFC4122 v4 UUIDs, and removes temporary WAV files.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import random
import shutil
import struct
import subprocess
import uuid
import wave
from pathlib import Path
from typing import Dict, List, Tuple

SAMPLE_RATE = 44100
ROOT_DIR = Path(__file__).resolve().parent.parent
ASSETS_DIR = ROOT_DIR / "assets"
TMP_WAV_DIR = ROOT_DIR / "scripts" / ".tmp_audio_wav"
AFCONVERT_BIN = "/usr/bin/afconvert"


def deterministic_uuid_v4(key: str) -> str:
    digest = bytearray(hashlib.sha256(f"cbj-m3-audio:{key}".encode("utf-8")).digest()[:16])
    digest[6] = (digest[6] & 0x0F) | 0x40
    digest[8] = (digest[8] & 0x3F) | 0x80
    return str(uuid.UUID(bytes=bytes(digest)))


def write_meta(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def ensure_dir_meta(dir_path: Path, bundle_name: str | None = None, create_only_if_missing: bool = False) -> None:
    dir_path.mkdir(parents=True, exist_ok=True)
    meta_path = dir_path.with_name(f"{dir_path.name}.meta")
    if create_only_if_missing and meta_path.exists():
        return
    rel = dir_path.relative_to(ROOT_DIR).as_posix()
    user_data: dict = {}
    if bundle_name is not None:
        user_data = {
            "isBundle": True,
            "bundleName": bundle_name,
            "priority": 1,
            "compressionType": {
                "wechatgame": "subpackage",
                "bytedance-mini-game": "subpackage",
            },
        }
    payload = {
        "ver": "1.0.9",
        "importer": "directory",
        "imported": True,
        "uuid": deterministic_uuid_v4(f"dir:{rel}"),
        "files": [],
        "subMetas": {},
        "userData": user_data,
    }
    write_meta(meta_path, payload)


def ensure_audio_clip_meta(m4a_path: Path) -> None:
    rel = m4a_path.relative_to(ROOT_DIR).as_posix()
    meta_path = m4a_path.with_name(f"{m4a_path.name}.meta")
    payload = {
        "ver": "1.0.6",
        "importer": "audio-clip",
        "imported": True,
        "uuid": deterministic_uuid_v4(f"audio:{rel}"),
        "files": [".m4a"],
        "subMetas": {},
        "userData": {
            "downloadMode": 0,
        },
    }
    write_meta(meta_path, payload)


def db_to_lin(db: float) -> float:
    return 10.0 ** (db / 20.0)


def normalize_peak(samples: List[float], target_db: float) -> List[float]:
    peak = max((abs(s) for s in samples), default=0.0)
    if peak < 1e-9:
        return samples
    scale = db_to_lin(target_db) / peak
    return [max(-0.98, min(0.98, s * scale)) for s in samples]


def rms_db(samples: List[float]) -> float:
    if not samples:
        return -120.0
    mean_sq = sum(s * s for s in samples) / len(samples)
    if mean_sq <= 1e-18:
        return -120.0
    return 10.0 * math.log10(mean_sq)


def peak_db(samples: List[float]) -> float:
    peak = max((abs(s) for s in samples), default=0.0)
    if peak <= 1e-9:
        return -120.0
    return 20.0 * math.log10(peak)


def soft_clip(x: float) -> float:
    return math.tanh(x)


def add_buffer(dest: List[float], src: List[float], offset_samples: int, gain: float = 1.0, wrap_loop: bool = False) -> None:
    n = len(dest)
    if n == 0:
        return
    for i, val in enumerate(src):
        idx = offset_samples + i
        if wrap_loop:
            idx %= n
        elif idx < 0 or idx >= n:
            continue
        dest[idx] += val * gain


def karplus_wood_pluck(
    freq_hz: float,
    duration_sec: float,
    seed: int,
    brightness: float = 0.45,
    damping: float = 0.9965,
    body_mix: float = 0.28,
) -> List[float]:
    rng = random.Random(seed)
    n = max(1, int(duration_sec * SAMPLE_RATE))
    delay_len = max(4, int(round(SAMPLE_RATE / freq_hz)))

    # Smooth raised-cosine + filtered noise excitation (warm nylon/wood attack)
    buf = [0.0] * delay_len
    prev_noise = 0.0
    for i in range(delay_len):
        win = 0.5 * (1.0 - math.cos(2.0 * math.pi * i / delay_len))
        raw = rng.uniform(-1.0, 1.0)
        lp = (1.0 - brightness) * prev_noise + brightness * raw
        prev_noise = lp
        sine_seed = math.sin(2.0 * math.pi * i / delay_len)
        buf[i] = (0.55 * lp + 0.45 * sine_seed) * win

    out = [0.0] * n
    idx = 0
    last = buf[-1]
    body_freq = min(320.0, max(160.0, freq_hz * 0.5))
    fade_len = min(n, int(0.015 * SAMPLE_RATE))
    attack_len = min(n, int(0.004 * SAMPLE_RATE))

    for i in range(n):
        cur = buf[idx]
        nxt = damping * (0.52 * cur + 0.48 * last)
        last = cur
        buf[idx] = nxt
        idx = (idx + 1) % delay_len

        t = i / SAMPLE_RATE
        body = math.sin(2.0 * math.pi * body_freq * t) * math.exp(-t * 14.0)
        env = 1.0
        if i < attack_len:
            env *= i / max(1, attack_len)
        if i >= n - fade_len:
            env *= (n - 1 - i) / max(1, fade_len)
        out[i] = (cur * (1.0 - body_mix) + body * body_mix) * env

    return out


def felt_piano_note(freq_hz: float, duration_sec: float, seed: int) -> List[float]:
    rng = random.Random(seed)
    n = max(1, int(duration_sec * SAMPLE_RATE))
    out = [0.0] * n
    p1 = rng.uniform(0, 2 * math.pi)
    p2 = rng.uniform(0, 2 * math.pi)
    for i in range(n):
        t = i / SAMPLE_RATE
        attack = 1.0 - math.exp(-t / 0.012)
        decay1 = math.exp(-t * 1.45)
        decay2 = math.exp(-t * 2.8)
        decay3 = math.exp(-t * 4.6)
        hammer_thump = math.sin(2.0 * math.pi * 110.0 * t) * math.exp(-t * 55.0) * 0.14
        tone = (
            0.72 * math.sin(2.0 * math.pi * freq_hz * t + p1) * decay1
            + 0.22 * math.sin(2.0 * math.pi * freq_hz * 2.0 * t + p2) * decay2
            + 0.06 * math.sin(2.0 * math.pi * freq_hz * 3.0 * t) * decay3
        )
        tail_fade = 1.0 if i < n - 882 else (n - 1 - i) / 882.0
        out[i] = (tone * attack + hammer_thump) * tail_fade
    return out


def felt_brush_noise(duration_sec: float, center_hz: float, q: float, seed: int, seamless: bool = False) -> List[float]:
    rng = random.Random(seed)
    n = max(1, int(duration_sec * SAMPLE_RATE))
    # Biquad bandpass coefficients
    w0 = 2.0 * math.pi * center_hz / SAMPLE_RATE
    alpha = math.sin(w0) / (2.0 * q)
    b0 = alpha
    b1 = 0.0
    b2 = -alpha
    a0 = 1.0 + alpha
    a1 = -2.0 * math.cos(w0)
    a2 = 1.0 - alpha
    b0 /= a0
    b1 /= a0
    b2 /= a0
    a1 /= a0
    a2 /= a0

    raw_n = n + (int(0.25 * SAMPLE_RATE) if seamless else 0)
    x1 = x2 = y1 = y2 = 0.0
    filtered = [0.0] * raw_n
    for i in range(raw_n):
        x0 = rng.gauss(0.0, 0.5)
        y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1 = x1, x0
        y2, y1 = y1, y0
        filtered[i] = y0

    if seamless:
        overlap = int(0.15 * SAMPLE_RATE)
        out = filtered[:n]
        for i in range(overlap):
            alpha_fade = i / max(1, overlap)
            tail_idx = n + i
            if tail_idx < len(filtered):
                out[i] = out[i] * alpha_fade + filtered[tail_idx] * (1.0 - alpha_fade)
        return out
    return filtered[:n]


def warm_pad_chord(freqs: List[float], duration_sec: float, fade_sec: float = 0.6) -> List[float]:
    n = max(1, int(duration_sec * SAMPLE_RATE))
    out = [0.0] * n
    fade_n = max(1, int(fade_sec * SAMPLE_RATE))
    for i in range(n):
        t = i / SAMPLE_RATE
        env = 1.0
        if i < fade_n:
            env = 0.5 * (1.0 - math.cos(math.pi * i / fade_n))
        elif i >= n - fade_n:
            env = 0.5 * (1.0 - math.cos(math.pi * (n - 1 - i) / fade_n))
        val = 0.0
        for idx, f in enumerate(freqs):
            detune = 1.0 + 0.0018 * math.sin(2.0 * math.pi * 0.23 * t + idx)
            val += 0.78 * math.sin(2.0 * math.pi * f * detune * t)
            val += 0.22 * math.sin(2.0 * math.pi * f * 2.0 * t)
        out[i] = (val / max(1, len(freqs))) * env
    return out


def midi_to_hz(midi: int) -> float:
    return 440.0 * (2.0 ** ((midi - 69) / 12.0))


def synthesize_bgm_morning() -> List[float]:
    """90s seamless loop at 72 BPM: wooden pluck + subtle cloth brush + warm bed."""
    duration = 90.0
    n = int(duration * SAMPLE_RATE)
    buf = [0.0] * n
    beat_sec = 60.0 / 72.0  # 0.833333... s -> 108 beats in 90s (27 bars of 4/4)

    # Warm harmonic progressions across 4-bar phrases (Cmajor7 - Am7 - Fmaj7 - G6)
    chords = [
        [60, 64, 67, 71, 74],  # Cmaj9
        [57, 60, 64, 67, 72],  # Am7
        [53, 57, 60, 64, 69],  # Fmaj9
        [55, 59, 62, 64, 67],  # G6
    ]
    arp_pattern = [0, 2, 3, 4, 2, 3, 1, 2]

    # 108 beats -> 27 bars * 4 beats, subdivide into eighth notes (216 steps)
    eighth_sec = beat_sec / 2.0
    total_eighths = int(round(duration / eighth_sec))  # 216

    for step in range(total_eighths):
        bar = step // 8
        chord = chords[bar % len(chords)]
        note_midi = chord[arp_pattern[step % len(arp_pattern)]]
        # Gentle rhythmic accent
        vel = 0.26 if (step % 4 == 0) else (0.19 if (step % 2 == 0) else 0.14)
        if step % 16 == 15:
            # Breath space before next phrase
            continue
        pluck = karplus_wood_pluck(
            midi_to_hz(note_midi),
            duration_sec=1.35,
            seed=1000 + step,
            brightness=0.36,
            damping=0.9968,
            body_mix=0.32,
        )
        add_buffer(buf, pluck, int(step * eighth_sec * SAMPLE_RATE), gain=vel, wrap_loop=True)

        # Light fabric brush on beats 2 & 4
        if step % 8 in (2, 6):
            brush = felt_brush_noise(0.11, center_hz=1150.0, q=1.4, seed=2000 + step)
            b_len = len(brush)
            for j in range(b_len):
                env = math.sin(math.pi * j / max(1, b_len))
                brush[j] *= env
            add_buffer(buf, brush, int(step * eighth_sec * SAMPLE_RATE), gain=0.055, wrap_loop=True)

    # Soft harmonic pad every 2 bars (5s-ish -> 16/2 = 8 bars? Let's place per 4-beat bar = 3.333s)
    bar_sec = beat_sec * 4.0
    for bar in range(27):
        chord = chords[bar % len(chords)]
        pad = warm_pad_chord([midi_to_hz(chord[0] - 12), midi_to_hz(chord[1])], bar_sec * 1.15, fade_sec=0.8)
        add_buffer(buf, pad, int(bar * bar_sec * SAMPLE_RATE), gain=0.11, wrap_loop=True)

    mixed = [soft_clip(s * 0.9) for s in buf]
    return normalize_peak(mixed, -4.0)


def synthesize_bgm_night() -> List[float]:
    """90s seamless loop at 60 BPM: slower motif + warm low-frequency pad."""
    duration = 90.0
    n = int(duration * SAMPLE_RATE)
    buf = [0.0] * n
    beat_sec = 60.0 / 60.0  # 1.0s per beat -> 90 beats = 22.5? Use 3/4 waltz (30 bars of 3/4!)

    chords = [
        [57, 60, 64, 67],  # Am7
        [53, 57, 60, 64],  # Fmaj7
        [50, 53, 57, 60],  # Dm7
        [52, 55, 59, 62],  # Em7
        [55, 59, 62, 67],  # G6
    ]
    arp = [0, 1, 2, 3, 2, 1]  # 6 eighth notes per 3/4 bar = 3.0s -> 30 bars = 90s exact!
    eighth_sec = beat_sec / 2.0  # 0.5s
    total_eighths = 180

    for step in range(total_eighths):
        bar = step // 6
        chord = chords[bar % len(chords)]
        if step % 6 == 5 and bar % 2 == 1:
            continue
        note_midi = chord[arp[step % 6]]
        pluck = karplus_wood_pluck(
            midi_to_hz(note_midi),
            duration_sec=1.8,
            seed=3000 + step,
            brightness=0.25,
            damping=0.9974,
            body_mix=0.40,
        )
        vel = 0.22 if step % 6 == 0 else 0.15
        add_buffer(buf, pluck, int(step * eighth_sec * SAMPLE_RATE), gain=vel, wrap_loop=True)

    for bar in range(30):
        chord = chords[bar % len(chords)]
        pad = warm_pad_chord(
            [midi_to_hz(chord[0] - 12), midi_to_hz(chord[2] - 12)],
            duration_sec=3.4,
            fade_sec=1.0,
        )
        add_buffer(buf, pad, int(bar * 3.0 * SAMPLE_RATE), gain=0.18, wrap_loop=True)

    mixed = [soft_clip(s * 0.9) for s in buf]
    return normalize_peak(mixed, -4.5)


def synthesize_bgm_gallery() -> List[float]:
    """45s seamless loop: warm room air ambient + minimal single-note felt piano."""
    duration = 45.0
    n = int(duration * SAMPLE_RATE)
    buf = felt_brush_noise(duration, center_hz=320.0, q=0.7, seed=4100, seamless=True)
    buf = [s * 0.04 for s in buf]

    # Gentle sparse felt piano notes across 45s
    events = [
        (0.5, 64), (2.2, 67), (4.5, 71), (7.5, 69),
        (10.0, 64), (12.8, 62), (15.5, 60), (19.0, 67),
        (22.0, 65), (25.2, 64), (28.5, 60), (31.8, 62),
        (34.5, 67), (37.8, 71), (40.5, 69), (42.8, 64),
    ]
    for idx, (t_sec, midi) in enumerate(events):
        note = felt_piano_note(midi_to_hz(midi), duration_sec=3.6, seed=4200 + idx)
        add_buffer(buf, note, int(t_sec * SAMPLE_RATE), gain=0.35, wrap_loop=True)

    # Warm sub-octave pad underneath
    pad = warm_pad_chord([midi_to_hz(48), midi_to_hz(55)], duration_sec=45.0, fade_sec=2.0)
    add_buffer(buf, pad, 0, gain=0.09, wrap_loop=False)

    mixed = [soft_clip(s) for s in buf]
    return normalize_peak(mixed, -5.0)


def synthesize_sfx_pickup() -> List[float]:
    """~0.12s short crisp wooden/felt tap."""
    dur = 0.12
    n = int(dur * SAMPLE_RATE)
    out = [0.0] * n
    brush = felt_brush_noise(dur, center_hz=1250.0, q=1.5, seed=5001)
    for i in range(n):
        t = i / SAMPLE_RATE
        tap = (
            0.70 * math.sin(2.0 * math.pi * 490.0 * t) * math.exp(-t * 58.0)
            + 0.30 * math.sin(2.0 * math.pi * 760.0 * t) * math.exp(-t * 85.0)
        )
        felt = brush[i] * math.exp(-t * 42.0) * 0.45
        env = min(1.0, i / (0.002 * SAMPLE_RATE))
        out[i] = (tap + felt) * env
    return normalize_peak(out, -8.0)


def synthesize_sfx_drag_rustle() -> List[float]:
    """~1.2s seamless cloth/felt friction brush loop."""
    dur = 1.2
    noise_a = felt_brush_noise(dur, center_hz=980.0, q=1.1, seed=5101, seamless=True)
    noise_b = felt_brush_noise(dur, center_hz=1650.0, q=1.4, seed=5102, seamless=True)
    n = len(noise_a)
    out = [0.0] * n
    for i in range(n):
        t = i / SAMPLE_RATE
        lfo = 0.72 + 0.28 * math.sin(2.0 * math.pi * (2.0 / dur) * t)
        out[i] = (0.68 * noise_a[i] + 0.32 * noise_b[i]) * lfo
    return normalize_peak(out, -11.0)


def synthesize_sfx_knot() -> List[float]:
    """~0.20s NEGATIVE: soft muffled creak with mild dissonance (>=6dB quieter than positive SFX)."""
    dur = 0.20
    n = int(dur * SAMPLE_RATE)
    brush = felt_brush_noise(dur, center_hz=820.0, q=1.8, seed=5201)
    out = [0.0] * n
    for i in range(n):
        t = i / SAMPLE_RATE
        env = math.sin(math.pi * min(1.0, t / 0.03)) if t < 0.015 else math.exp(-(t - 0.015) * 18.0)
        # Mild minor-second / beating creak (330 Hz + 352 Hz)
        creak = (
            0.55 * math.sin(2.0 * math.pi * 330.0 * t)
            + 0.45 * math.sin(2.0 * math.pi * 353.0 * t)
        ) * env
        rub = brush[i] * math.exp(-t * 22.0) * 0.35
        out[i] = creak + rub
    # Quiet negative target (-15dB peak, ~-25dB RMS)
    return normalize_peak(out, -15.5)


def synthesize_sfx_untangle() -> List[float]:
    """~0.30s POSITIVE: ascending major-3rd wooden pluck (C5 -> E5)."""
    dur = 0.30
    n = int(dur * SAMPLE_RATE)
    out = [0.0] * n
    p1 = karplus_wood_pluck(midi_to_hz(72), 0.22, seed=5301, brightness=0.45, damping=0.996)
    p2 = karplus_wood_pluck(midi_to_hz(76), 0.24, seed=5302, brightness=0.48, damping=0.9965)
    add_buffer(out, p1, 0, gain=0.85)
    add_buffer(out, p2, int(0.065 * SAMPLE_RATE), gain=1.0)
    return normalize_peak(out, -3.5)


def synthesize_sfx_place() -> List[float]:
    """~0.35s POSITIVE: soft felt poof + warm low-pitched mokugyo woodblock."""
    dur = 0.35
    n = int(dur * SAMPLE_RATE)
    poof = felt_brush_noise(dur, center_hz=420.0, q=0.9, seed=5401)
    out = [0.0] * n
    for i in range(n):
        t = i / SAMPLE_RATE
        attack = min(1.0, t / 0.004)
        # Warm hollow mokugyo modes
        moku = (
            0.70 * math.sin(2.0 * math.pi * 245.0 * t) * math.exp(-t * 14.0)
            + 0.32 * math.sin(2.0 * math.pi * 372.0 * t) * math.exp(-t * 20.0)
            + 0.14 * math.sin(2.0 * math.pi * 125.0 * t) * math.exp(-t * 24.0)
        )
        soft_poof = poof[i] * math.exp(-t * 28.0) * 0.45
        tail_fade = 1.0 if i < n - 441 else (n - 1 - i) / 441.0
        out[i] = (moku + soft_poof) * attack * tail_fade
    return normalize_peak(out, -3.0)


def synthesize_sfx_reject() -> List[float]:
    """~0.15s NEGATIVE: soft muted thud (>=6dB quieter than positive SFX)."""
    dur = 0.15
    n = int(dur * SAMPLE_RATE)
    thump_noise = felt_brush_noise(dur, center_hz=260.0, q=0.8, seed=5501)
    out = [0.0] * n
    for i in range(n):
        t = i / SAMPLE_RATE
        attack = min(1.0, t / 0.005)
        thud = (
            0.75 * math.sin(2.0 * math.pi * 128.0 * t) * math.exp(-t * 26.0)
            + 0.25 * math.sin(2.0 * math.pi * 195.0 * t) * math.exp(-t * 34.0)
        )
        out[i] = (thud + thump_noise[i] * math.exp(-t * 32.0) * 0.3) * attack
    return normalize_peak(out, -15.5)


def synthesize_sfx_win() -> List[float]:
    """~1.60s POSITIVE: 4-note ascending warm pluck + fabric unfurl."""
    dur = 1.60
    n = int(dur * SAMPLE_RATE)
    out = [0.0] * n
    notes = [72, 76, 79, 84]  # C5 E5 G5 C6
    times = [0.0, 0.13, 0.26, 0.40]
    for idx, (midi, t_sec) in enumerate(zip(notes, times)):
        pluck = karplus_wood_pluck(
            midi_to_hz(midi),
            duration_sec=1.1,
            seed=5600 + idx,
            brightness=0.45,
            damping=0.997,
            body_mix=0.25,
        )
        add_buffer(out, pluck, int(t_sec * SAMPLE_RATE), gain=0.85 if idx < 3 else 1.0)

    # Gentle fabric unfurl sweep
    unfurl = felt_brush_noise(0.65, center_hz=1200.0, q=1.0, seed=5610)
    for i in range(len(unfurl)):
        t = i / len(unfurl)
        unfurl[i] *= math.sin(math.pi * t) * 0.28
    add_buffer(out, unfurl, int(0.18 * SAMPLE_RATE), gain=1.0)
    return normalize_peak(out, -2.5)


def synthesize_sfx_star(midi: int, seed: int) -> List[float]:
    """~0.25s POSITIVE: warm wooden chime/pluck for victory stars."""
    dur = 0.25
    pluck = karplus_wood_pluck(
        midi_to_hz(midi),
        duration_sec=dur,
        seed=seed,
        brightness=0.50,
        damping=0.9965,
        body_mix=0.20,
    )
    # Add soft bell-like harmonic
    n = len(pluck)
    freq = midi_to_hz(midi)
    for i in range(n):
        t = i / SAMPLE_RATE
        chime = math.sin(2.0 * math.pi * freq * 2.0 * t) * math.exp(-t * 16.0) * 0.22
        pluck[i] += chime
    return normalize_peak(pluck, -4.0)


def synthesize_sfx_ui_click() -> List[float]:
    """~0.08s ultra-light paper/wood micro-click, quieter than BGM."""
    dur = 0.08
    n = int(dur * SAMPLE_RATE)
    paper = felt_brush_noise(dur, center_hz=1800.0, q=1.6, seed=5801)
    out = [0.0] * n
    for i in range(n):
        t = i / SAMPLE_RATE
        attack = min(1.0, t / 0.0015)
        tap = math.sin(2.0 * math.pi * 680.0 * t) * math.exp(-t * 80.0) * 0.6
        out[i] = (tap + paper[i] * math.exp(-t * 65.0) * 0.4) * attack
    return normalize_peak(out, -16.0)


def write_wav_mono(path: Path, samples: List[float]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = bytearray()
    for s in samples:
        clamped = max(-1.0, min(1.0, s))
        pcm.extend(struct.pack("<h", int(round(clamped * 32767.0))))
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(bytes(pcm))


def encode_m4a(wav_path: Path, m4a_path: Path, bitrate: int) -> None:
    m4a_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        AFCONVERT_BIN,
        "-f",
        "m4af",
        "-d",
        "aac",
        "-b",
        str(bitrate),
        str(wav_path),
        "-o",
        str(m4a_path),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    ensure_audio_clip_meta(m4a_path)


def main() -> None:
    if not Path(AFCONVERT_BIN).exists():
        raise RuntimeError(f"Required encoder not found: {AFCONVERT_BIN}")

    # Directory metas (never overwrite existing assets/boot.meta)
    ensure_dir_meta(ASSETS_DIR / "boot", bundle_name=None, create_only_if_missing=True)
    ensure_dir_meta(ASSETS_DIR / "boot" / "audio")
    ensure_dir_meta(ASSETS_DIR / "chapters", bundle_name="chapters")
    ensure_dir_meta(ASSETS_DIR / "chapters" / "audio")
    ensure_dir_meta(ASSETS_DIR / "gallery", bundle_name="gallery")
    ensure_dir_meta(ASSETS_DIR / "gallery" / "audio")

    specs: List[Tuple[Path, List[float], int]] = [
        # 3 BGMs (32kbps mono for 90s morning BGM keeps boot/audio < 450KB)
        (ASSETS_DIR / "boot" / "audio" / "bgm_morning.m4a", synthesize_bgm_morning(), 32000),
        (ASSETS_DIR / "chapters" / "audio" / "bgm_night.m4a", synthesize_bgm_night(), 48000),
        (ASSETS_DIR / "gallery" / "audio" / "bgm_gallery.m4a", synthesize_bgm_gallery(), 48000),
        # 9 Tactile SFX (+ 3 pitched star variants)
        (ASSETS_DIR / "boot" / "audio" / "sfx_pickup.m4a", synthesize_sfx_pickup(), 48000),
        (ASSETS_DIR / "boot" / "audio" / "sfx_drag_rustle.m4a", synthesize_sfx_drag_rustle(), 48000),
        (ASSETS_DIR / "boot" / "audio" / "sfx_knot.m4a", synthesize_sfx_knot(), 48000),
        (ASSETS_DIR / "boot" / "audio" / "sfx_untangle.m4a", synthesize_sfx_untangle(), 48000),
        (ASSETS_DIR / "boot" / "audio" / "sfx_place.m4a", synthesize_sfx_place(), 48000),
        (ASSETS_DIR / "boot" / "audio" / "sfx_reject.m4a", synthesize_sfx_reject(), 48000),
        (ASSETS_DIR / "boot" / "audio" / "sfx_win.m4a", synthesize_sfx_win(), 48000),
        (ASSETS_DIR / "boot" / "audio" / "sfx_star.m4a", synthesize_sfx_star(79, 5700), 48000),
        (ASSETS_DIR / "boot" / "audio" / "sfx_star_1.m4a", synthesize_sfx_star(79, 5701), 48000),
        (ASSETS_DIR / "boot" / "audio" / "sfx_star_2.m4a", synthesize_sfx_star(81, 5702), 48000),
        (ASSETS_DIR / "boot" / "audio" / "sfx_star_3.m4a", synthesize_sfx_star(84, 5703), 48000),
        (ASSETS_DIR / "boot" / "audio" / "sfx_ui_click.m4a", synthesize_sfx_ui_click(), 48000),
    ]

    metrics: Dict[str, Tuple[float, float, int]] = {}
    try:
        TMP_WAV_DIR.mkdir(parents=True, exist_ok=True)
        for out_m4a, samples, bitrate in specs:
            wav_path = TMP_WAV_DIR / f"{out_m4a.stem}.wav"
            write_wav_mono(wav_path, samples)
            encode_m4a(wav_path, out_m4a, bitrate)
            size = out_m4a.stat().st_size
            metrics[out_m4a.name] = (rms_db(samples), peak_db(samples), size)
    finally:
        shutil.rmtree(TMP_WAV_DIR, ignore_errors=True)

    boot_audio_bytes = sum(
        p.stat().st_size for p in (ASSETS_DIR / "boot" / "audio").glob("*.m4a")
    )
    boot_audio_all = sum(
        p.stat().st_size for p in (ASSETS_DIR / "boot" / "audio").iterdir() if p.is_file()
    )

    print("Generated audio files:")
    for name, (r_db, p_db, sz) in metrics.items():
        print(f"  {name:22s} | RMS={r_db:6.2f} dB | Peak={p_db:6.2f} dB | {sz:7d} bytes")
    print(f"assets/boot/audio/ .m4a total : {boot_audio_bytes} bytes ({boot_audio_bytes/1024:.1f} KB)")
    print(f"assets/boot/audio/ all files  : {boot_audio_all} bytes ({boot_audio_all/1024:.1f} KB)")


if __name__ == "__main__":
    main()
