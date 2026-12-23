#!/usr/bin/env python3
"""Procedural PNG texture & 5 chapter tapestry generator for Color Block Journey.

Uses pure Python 3.13 stdlib (zlib, struct, math, random, json, hashlib, uuid)
to render warm paper/felt textures, a 12-frame ant sprite sheet (384x288),
pointer finger icon, 3 particle sprites, and 5 woven-art chapter tapestries,
along with Cocos Creator 3.8.x image .meta files.
"""

from __future__ import annotations

import hashlib
import json
import math
import random
import struct
import uuid
import zlib
from pathlib import Path
from typing import Callable, List, Tuple

ROOT_DIR = Path(__file__).resolve().parent.parent
ASSETS_DIR = ROOT_DIR / "assets"

RGBA = Tuple[int, int, int, int]
RGB = Tuple[int, int, int]


def hex_rgb(h: str) -> RGB:
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


C_PAPER = hex_rgb("#F7F2EA")
C_PAPER_ALT = hex_rgb("#FBF6EE")
C_CARD = hex_rgb("#FFFCF7")
C_INK = hex_rgb("#2B2724")
C_INK2 = hex_rgb("#5B524A")
C_INK3 = hex_rgb("#8C8279")
C_LINE = hex_rgb("#E4DACE")
C_LINE_STRONG = hex_rgb("#D8CBBA")
C_PINK = hex_rgb("#E59AA9")
C_PINK_DARK = hex_rgb("#A85463")
C_PINK_LIGHT = hex_rgb("#FBE6EA")
C_ANCHOR = hex_rgb("#D98289")
C_MINT = hex_rgb("#8FC7B1")
C_MINT_DARK = hex_rgb("#437A66")
C_BUTTER = hex_rgb("#EFC873")
C_BUTTER_DARK = hex_rgb("#8C6A1E")
C_LAV = hex_rgb("#B4A6DE")
C_LAV_DARK = hex_rgb("#6B5CA5")
C_SKY = hex_rgb("#93B9DF")
C_SKY_DARK = hex_rgb("#456E96")
C_CREAM = hex_rgb("#F5EBDC")


def deterministic_uuid_v4(key: str) -> str:
    digest = bytearray(hashlib.sha256(f"cbj-m3-tex:{key}".encode("utf-8")).digest()[:16])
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


def write_image_meta(png_path: Path, width: int, height: int) -> None:
    rel = png_path.relative_to(ROOT_DIR).as_posix()
    base_uuid = deterministic_uuid_v4(f"img:{rel}")
    tex_uuid = f"{base_uuid}@6c48a"
    sf_uuid = f"{base_uuid}@f9941"
    payload = {
        "ver": "1.0.35",
        "importer": "image",
        "imported": True,
        "uuid": base_uuid,
        "files": [".png"],
        "subMetas": {
            "6c48a": {
                "importer": "texture",
                "uuid": tex_uuid,
                "name": "texture",
                "displayName": "texture",
                "id": "6c48a",
                "ver": "1.0.29",
                "imported": True,
                "files": [],
                "subMetas": {},
                "userData": {
                    "wrapModeS": "clamp-to-edge",
                    "wrapModeT": "clamp-to-edge",
                    "minfilter": "linear",
                    "magfilter": "linear",
                    "mipfilter": "none",
                    "anisotropy": 0,
                    "imageUuidOrDatabaseUri": base_uuid,
                },
            },
            "f9941": {
                "importer": "sprite-frame",
                "uuid": sf_uuid,
                "name": "spriteFrame",
                "displayName": "spriteFrame",
                "id": "f9941",
                "ver": "1.0.15",
                "imported": True,
                "files": [],
                "subMetas": {},
                "userData": {
                    "trimType": "auto",
                    "trimThreshold": 1,
                    "rotated": False,
                    "offsetX": 0,
                    "offsetY": 0,
                    "trimX": 0,
                    "trimY": 0,
                    "width": width,
                    "height": height,
                    "rawWidth": width,
                    "rawHeight": height,
                    "borderTop": 0,
                    "borderBottom": 0,
                    "borderLeft": 0,
                    "borderRight": 0,
                    "packable": True,
                    "pixelsToUnit": 100,
                    "pivotX": 0.5,
                    "pivotY": 0.5,
                    "meshType": 0,
                    "imageUuidOrDatabaseUri": tex_uuid,
                },
            },
        },
        "userData": {
            "type": "sprite-frame",
            "hasAlpha": True,
            "visible": True,
            "redirect": sf_uuid,
        },
    }
    write_meta(png_path.with_name(f"{png_path.name}.meta"), payload)


def png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def write_rgba_png(path: Path, width: int, height: int, pixels: bytearray) -> None:
    """Write RGBA PNG using Paeth filter when helpful + zlib level 9 compression."""
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = bytearray()
    stride = width * 4
    # Sub filter (type 1) significantly improves compression of smooth/woven art
    for y in range(height):
        raw.append(1)
        row_start = y * stride
        for x in range(stride):
            left = pixels[row_start + x - 4] if x >= 4 else 0
            raw.append((pixels[row_start + x] - left) & 0xFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=9)
    png_bytes = (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", ihdr)
        + png_chunk(b"IDAT", idat)
        + png_chunk(b"IEND", b"")
    )
    path.write_bytes(png_bytes)
    write_image_meta(path, width, height)


class Canvas:
    def __init__(self, width: int, height: int, fill: RGBA = (0, 0, 0, 0)) -> None:
        self.w = width
        self.h = height
        self.buf = bytearray(width * height * 4)
        if fill != (0, 0, 0, 0):
            r, g, b, a = fill
            row = bytes([r, g, b, a]) * width
            for y in range(height):
                self.buf[y * width * 4 : (y + 1) * width * 4] = row

    def blend_px(self, x: int, y: int, r: int, g: int, b: int, a: float) -> None:
        if x < 0 or x >= self.w or y < 0 or y >= self.h or a <= 0.0:
            return
        idx = (y * self.w + x) * 4
        if a >= 0.999 and self.buf[idx + 3] == 255:
            self.buf[idx] = r
            self.buf[idx + 1] = g
            self.buf[idx + 2] = b
            self.buf[idx + 3] = 255
            return
        sa = min(1.0, max(0.0, a))
        da = self.buf[idx + 3] / 255.0
        out_a = sa + da * (1.0 - sa)
        if out_a <= 1e-6:
            return
        self.buf[idx] = int(round((r * sa + self.buf[idx] * da * (1.0 - sa)) / out_a))
        self.buf[idx + 1] = int(round((g * sa + self.buf[idx + 1] * da * (1.0 - sa)) / out_a))
        self.buf[idx + 2] = int(round((b * sa + self.buf[idx + 2] * da * (1.0 - sa)) / out_a))
        self.buf[idx + 3] = int(round(out_a * 255.0))

    def fill_circle(self, cx: float, cy: float, radius: float, rgb: RGB, alpha: float = 1.0) -> None:
        x0 = max(0, int(math.floor(cx - radius - 1.5)))
        x1 = min(self.w - 1, int(math.ceil(cx + radius + 1.5)))
        y0 = max(0, int(math.floor(cy - radius - 1.5)))
        y1 = min(self.h - 1, int(math.ceil(cy + radius + 1.5)))
        r, g, b = rgb
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
                cov = min(1.0, max(0.0, radius + 0.5 - d))
                if cov > 0:
                    self.blend_px(x, y, r, g, b, cov * alpha)

    def fill_ellipse(self, cx: float, cy: float, rx: float, ry: float, angle: float, rgb: RGB, alpha: float = 1.0) -> None:
        max_r = max(rx, ry) + 2.0
        x0 = max(0, int(math.floor(cx - max_r)))
        x1 = min(self.w - 1, int(math.ceil(cx + max_r)))
        y0 = max(0, int(math.floor(cy - max_r)))
        y1 = min(self.h - 1, int(math.ceil(cy + max_r)))
        ca = math.cos(-angle)
        sa = math.sin(-angle)
        r, g, b = rgb
        for y in range(y0, y1 + 1):
            dy = y + 0.5 - cy
            for x in range(x0, x1 + 1):
                dx = x + 0.5 - cx
                lx = dx * ca - dy * sa
                ly = dx * sa + dy * ca
                norm = math.hypot(lx / max(0.5, rx), ly / max(0.5, ry))
                # Approximate pixel AA width
                edge = 1.0 / max(1.0, min(rx, ry))
                cov = min(1.0, max(0.0, (1.0 + edge * 0.6 - norm) / max(0.01, edge * 1.2)))
                if cov > 0:
                    self.blend_px(x, y, r, g, b, cov * alpha)

    def draw_capsule(self, x1: float, y1: float, x2: float, y2: float, radius: float, rgb: RGB, alpha: float = 1.0) -> None:
        min_x = max(0, int(math.floor(min(x1, x2) - radius - 1.5)))
        max_x = min(self.w - 1, int(math.ceil(max(x1, x2) + radius + 1.5)))
        min_y = max(0, int(math.floor(min(y1, y2) - radius - 1.5)))
        max_y = min(self.h - 1, int(math.ceil(max(y1, y2) + radius + 1.5)))
        vx = x2 - x1
        vy = y2 - y1
        seg_len2 = vx * vx + vy * vy
        r, g, b = rgb
        for y in range(min_y, max_y + 1):
            py = y + 0.5 - y1
            for x in range(min_x, max_x + 1):
                px = x + 0.5 - x1
                t = 0.0 if seg_len2 < 1e-6 else max(0.0, min(1.0, (px * vx + py * vy) / seg_len2))
                cx = x1 + t * vx
                cy = y1 + t * vy
                d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
                cov = min(1.0, max(0.0, radius + 0.5 - d))
                if cov > 0:
                    self.blend_px(x, y, r, g, b, cov * alpha)

    def draw_polyline(self, pts: List[Tuple[float, float]], width: float, rgb: RGB, alpha: float = 1.0) -> None:
        rad = width * 0.5
        for i in range(len(pts) - 1):
            self.draw_capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], rad, rgb, alpha)

    def draw_bezier_yarn(
        self,
        p0: Tuple[float, float],
        p1: Tuple[float, float],
        p2: Tuple[float, float],
        width: float,
        rgb: RGB,
        highlight_alpha: float = 0.28,
        steps: int = 26,
    ) -> None:
        pts: List[Tuple[float, float]] = []
        for s in range(steps + 1):
            t = s / steps
            u = 1.0 - t
            x = u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0]
            y = u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]
            pts.append((x, y))
        self.draw_polyline(pts, width, rgb, 1.0)
        if highlight_alpha > 0:
            hi_pts = [(x - 1.0, y - 1.0) for (x, y) in pts]
            self.draw_polyline(hi_pts, max(1.2, width * 0.36), (255, 255, 255), highlight_alpha)


def tile_noise(x: int, y: int, period: int, seed: int) -> float:
    """Periodic bilinear value noise for seamless tileable textures."""
    def hash2(ix: int, iy: int) -> float:
        hx = ix % period
        hy = iy % period
        v = ((hx * 374761393 + hy * 668265263 + seed * 1442695041) ^ 0x5BF03635) & 0xFFFFFFFF
        v = ((v ^ (v >> 13)) * 1274126177) & 0xFFFFFFFF
        return ((v ^ (v >> 16)) & 0xFFFF) / 65535.0

    fx = x / 8.0
    fy = y / 8.0
    ix = int(math.floor(fx))
    iy = int(math.floor(fy))
    tx = fx - ix
    ty = fy - iy
    u = tx * tx * (3.0 - 2.0 * tx)
    v = ty * ty * (3.0 - 2.0 * ty)
    p = max(1, period // 8)
    n00 = hash2(ix % p, iy % p)
    n10 = hash2((ix + 1) % p, iy % p)
    n01 = hash2(ix % p, (iy + 1) % p)
    n11 = hash2((ix + 1) % p, (iy + 1) % p)
    nx0 = n00 * (1.0 - u) + n10 * u
    nx1 = n01 * (1.0 - u) + n11 * u
    return nx0 * (1.0 - v) + nx1 * v


def gen_paper_grain() -> Canvas:
    w = h = 256
    c = Canvas(w, h)
    rng = random.Random(101)
    # Precompute subtle cotton fiber speckles
    specks = [(rng.randrange(w), rng.randrange(h), rng.uniform(-5, 5)) for _ in range(900)]
    for y in range(h):
        for x in range(w):
            n = tile_noise(x, y, w, 17) - 0.5
            weave = 0.5 * math.sin(2.0 * math.pi * x / 4.0) + 0.5 * math.cos(2.0 * math.pi * y / 4.0)
            delta = int(round(n * 8.0 + weave * 1.5))
            r = max(0, min(255, C_PAPER[0] + delta))
            g = max(0, min(255, C_PAPER[1] + delta))
            b = max(0, min(255, C_PAPER[2] + delta - 1))
            c.blend_px(x, y, r, g, b, 1.0)
    for sx, sy, sd in specks:
        val = int(sd)
        c.blend_px(sx, sy, max(0, min(255, C_PAPER[0] + val)), max(0, min(255, C_PAPER[1] + val)), max(0, min(255, C_PAPER[2] + val)), 0.45)
    return c


def gen_felt_tile() -> Canvas:
    w = h = 128
    c = Canvas(w, h)
    for y in range(h):
        for x in range(w):
            n1 = tile_noise(x, y, w, 31) - 0.5
            n2 = tile_noise(x * 2, y * 2, w, 59) - 0.5
            cross = math.sin(2.0 * math.pi * (x + y) / 8.0) * 1.4
            delta = int(round(n1 * 12.0 + n2 * 7.0 + cross))
            r = max(0, min(255, C_CARD[0] + delta))
            g = max(0, min(255, C_CARD[1] + delta))
            b = max(0, min(255, C_CARD[2] + delta))
            c.blend_px(x, y, r, g, b, 1.0)
    return c


def draw_ant_frame(sheet: Canvas, ox: int, oy: int, mode: str, frame_idx: int) -> None:
    """Draw 1 crisp 96x96 ant frame facing UP (for directional rotation at runtime)."""
    cx = ox + 48.0
    cy = oy + 48.0

    if mode == "walk":
        phase = (frame_idx / 6.0) * 2.0 * math.pi
        sway_x = 0.85 * math.sin(phase)
        bob_y = -0.8 * math.cos(phase * 2.0) + 0.35 * math.sin(phase)
        tilt = 0.08 * math.sin(phase)
        abdomen_tilt = -0.09 * math.cos(phase)
        abdomen_rx, abdomen_ry = 10.5, 13.5
    elif mode == "carry":
        phase = (frame_idx / 4.0) * 2.0 * math.pi
        sway_x = 0.75 * math.sin(phase)
        bob_y = -1.6 + 1.15 * math.cos(phase)
        tilt = 0.05 * math.sin(phase)
        abdomen_tilt = 0.07 * math.cos(phase)
        abdomen_rx, abdomen_ry = 10.5, 13.5
    else:
        # idle: 2 distinct breathing & antennae-twitch frames (distinct from walk[0])
        phase = 0.0 if frame_idx == 0 else math.pi
        sway_x = -0.4 if frame_idx == 0 else 0.4
        bob_y = 0.6 if frame_idx == 0 else 1.8
        tilt = -0.035 if frame_idx == 0 else 0.035
        abdomen_tilt = 0.03 if frame_idx == 0 else -0.03
        abdomen_rx = 10.3 if frame_idx == 0 else 11.1
        abdomen_ry = 13.2 if frame_idx == 0 else 14.1

    bx_center = cx + sway_x

    # Soft ground shadow (single layer, subtle)
    sheet.fill_ellipse(bx_center + 2.0, cy + 4.0 + bob_y * 0.4, 14.0, 22.0, 0.0, (90, 70, 50), 0.14)

    # 6 alternating biological tripod legs: Tripod A (FL=0, MR=3, RL=4), Tripod B (FR=1, ML=2, RR=5)
    leg_bases = [(-7, -9), (7, -9), (-8, 1), (8, 1), (-7, 12), (7, 12)]
    for idx, (bx, by) in enumerate(leg_bases):
        side = -1 if bx < 0 else 1
        tripod_a = idx in (0, 3, 4)
        leg_phase = phase + (0.0 if tripod_a else math.pi)
        if mode == "carry" and idx < 2:
            # Front legs brace upward against the carried block with cyclic push strain
            brace_reach = 1.6 * math.cos(phase)
            brace_spread = 1.4 * math.sin(phase)
            knee = (bx_center + bx + side * (8.0 + brace_spread * 0.5), cy + by - 10.0 + bob_y - brace_reach * 0.6)
            foot = (bx_center + bx + side * (6.0 + brace_spread), cy + by - 20.0 + bob_y - brace_reach)
        elif mode == "idle":
            # Relaxed resting stance with subtle weight shift between frames 10 & 11
            idle_shift = (-0.9 if frame_idx == 0 else 0.9) * (1 if tripod_a else -1)
            knee = (bx_center + bx + side * 8.2, cy + by + idle_shift * 0.5 + bob_y)
            foot = (bx_center + bx + side * 12.6, cy + by + idle_shift + (2.6 if idx >= 4 else -0.8) + bob_y)
        else:
            amp_y = 3.8 if mode == "walk" else 3.2
            amp_x = 2.1 if mode == "walk" else 1.7
            stride_y = math.cos(leg_phase) * amp_y
            lift_x = math.sin(leg_phase) * amp_x
            knee = (bx_center + bx + side * (9.0 + lift_x * 0.5), cy + by + stride_y * 0.55 + bob_y)
            foot = (bx_center + bx + side * (14.0 + lift_x), cy + by + stride_y + (3.0 if idx >= 4 else -1.5) + bob_y)
        sheet.draw_polyline([(bx_center + bx, cy + by + bob_y), knee, foot], 3.0, C_INK, 1.0)

    # Abdomen (bottom), Thorax (middle), Head (top)
    sheet.fill_ellipse(bx_center, cy + 16.0 + bob_y, abdomen_rx, abdomen_ry, abdomen_tilt, C_INK2, 1.0)
    sheet.fill_ellipse(bx_center - 2.0, cy + 13.0 + bob_y, 5.0, 6.0, 0.0, (130, 114, 102), 0.35)
    sheet.fill_ellipse(bx_center, cy + 1.0 + bob_y, 7.0, 8.5, tilt, C_INK, 1.0)
    sheet.fill_ellipse(bx_center, cy - 13.0 + bob_y, 8.5, 8.0, -tilt, C_INK2, 1.0)

    # Eyes (gentle cream dots for friendly readability)
    sheet.fill_circle(bx_center - 3.6, cy - 15.0 + bob_y, 1.7, C_CARD, 0.95)
    sheet.fill_circle(bx_center + 3.6, cy - 15.0 + bob_y, 1.7, C_CARD, 0.95)

    # Antennae
    for side in (-1, 1):
        if mode == "idle":
            twitch = (-2.2 if frame_idx == 0 else 2.2) * (1.0 if side < 0 else -0.75)
            spread = 1.1 if frame_idx == 0 else -1.1
        elif mode == "carry":
            twitch = side * (1.6 * math.cos(phase) + 1.0 * math.sin(phase))
            spread = 0.8 * math.sin(phase)
        else:
            twitch = side * (1.6 * math.sin(phase) + 0.9 * math.cos(phase))
            spread = 0.6 * math.cos(phase)
        p0 = (bx_center + side * 3.0, cy - 19.0 + bob_y)
        p1 = (bx_center + side * 7.0 + twitch * 0.45, cy - 27.0 + bob_y + spread * 0.4)
        p2 = (bx_center + side * 11.0 + twitch, cy - 31.0 + bob_y + spread)
        sheet.draw_polyline([p0, p1, p2], 2.2, C_INK, 1.0)
        sheet.fill_circle(p2[0], p2[1], 1.6, C_INK, 1.0)


def gen_ant_spritesheet() -> Canvas:
    """384x288 (4 cols x 3 rows of 96x96 frames): 0-5 walk, 6-9 carry, 10-11 idle."""
    sheet = Canvas(384, 288)
    modes = [
        ("walk", 0), ("walk", 1), ("walk", 2), ("walk", 3),
        ("walk", 4), ("walk", 5), ("carry", 0), ("carry", 1),
        ("carry", 2), ("carry", 3), ("idle", 0), ("idle", 1),
    ]
    for idx, (mode, sub_idx) in enumerate(modes):
        col = idx % 4
        row = idx // 4
        draw_ant_frame(sheet, col * 96, row * 96, mode, sub_idx)
    return sheet


def gen_finger_hint() -> Canvas:
    c = Canvas(96, 96)
    # Soft single shadow
    c.draw_capsule(44, 22, 44, 58, 10, (90, 70, 50), 0.14)
    c.fill_circle(48, 59, 19, (90, 70, 50), 0.14)

    # Dark ink outline pass
    c.draw_capsule(42, 20, 42, 56, 10.5, C_INK2, 1.0)
    c.fill_circle(46, 56, 19.5, C_INK2, 1.0)
    c.draw_capsule(55, 42, 55, 58, 7.0, C_INK2, 1.0)
    c.draw_capsule(65, 47, 65, 60, 6.2, C_INK2, 1.0)

    # Warm card-white fill pass
    c.draw_capsule(42, 20, 42, 56, 7.8, C_CARD, 1.0)
    c.fill_circle(46, 56, 16.5, C_CARD, 1.0)
    c.draw_capsule(55, 42, 55, 58, 4.5, C_CARD, 1.0)
    c.draw_capsule(65, 47, 65, 60, 3.8, C_CARD, 1.0)

    # Subtle fingertip nail highlight
    c.fill_ellipse(42, 19, 4.5, 5.2, 0.0, C_PINK_LIGHT, 0.9)
    return c


def gen_particle_thread() -> Canvas:
    c = Canvas(64, 64)
    c.draw_bezier_yarn((12, 46), (30, 14), (52, 24), 7.0, C_CARD, highlight_alpha=0.35, steps=24)
    return c


def gen_particle_star() -> Canvas:
    c = Canvas(64, 64)
    cx = cy = 32.0
    for y in range(64):
        for x in range(64):
            dx = abs(x + 0.5 - cx)
            dy = abs(y + 0.5 - cy)
            # Soft 4-point star distance
            d_core = math.hypot(dx, dy)
            spike = min(dx * 0.28 + dy, dy * 0.28 + dx)
            glow = max(0.0, 1.0 - d_core / 24.0) * 0.35
            star = max(0.0, min(1.0, (12.0 - spike) / 4.0))
            alpha = min(1.0, star + glow)
            if alpha > 0.01:
                c.blend_px(x, y, 255, 252, 247, alpha)
    return c


def gen_particle_dust() -> Canvas:
    c = Canvas(64, 64)
    cx = cy = 32.0
    for y in range(64):
        for x in range(64):
            d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
            alpha = max(0.0, 1.0 - d / 26.0) ** 1.8
            if alpha > 0.01:
                c.blend_px(x, y, 255, 252, 247, alpha * 0.9)
    return c


def apply_woven_linen_ground(w: int, h: int, base_rgb: RGB, seed: int) -> Canvas:
    c = Canvas(w, h)
    for y in range(h):
        for x in range(w):
            # Warm woven linen cross-hatch + 45-deg soft illumination
            n = tile_noise(x, y, 128, seed) - 0.5
            warp = math.sin(2.0 * math.pi * x / 6.0) * 2.5
            weft = math.cos(2.0 * math.pi * y / 6.0) * 2.5
            light = (1.0 - (x + y) / float(w + h)) * 8.0 - 4.0
            delta = int(round(n * 8.0 + warp + weft + light))
            r = max(0, min(255, base_rgb[0] + delta))
            g = max(0, min(255, base_rgb[1] + delta))
            b = max(0, min(255, base_rgb[2] + delta))
            c.blend_px(x, y, r, g, b, 1.0)
    return c


def draw_tapestry_border(c: Canvas, accent: RGB) -> None:
    w, h = c.w, c.h
    pad = 22
    # Stitched inner frame
    for x in range(pad, w - pad, 16):
        c.draw_capsule(x, pad, min(w - pad, x + 9), pad, 2.2, accent, 0.85)
        c.draw_capsule(x, h - pad, min(w - pad, x + 9), h - pad, 2.2, accent, 0.85)
    for y in range(pad, h - pad, 16):
        c.draw_capsule(pad, y, pad, min(h - pad, y + 9), 2.2, accent, 0.85)
        c.draw_capsule(w - pad, y, w - pad, min(h - pad, y + 9), 2.2, accent, 0.85)


def gen_tapestry_daisy() -> Canvas:
    """Ch1: 小雏菊 — radiating cream petals, butter tufted center, mint stems/leaves, pink buds."""
    c = apply_woven_linen_ground(512, 512, C_PAPER, 11)
    # Soft circular felt medallion behind motif
    c.fill_circle(256, 238, 175, C_PAPER_ALT, 0.85)
    # Stems & leaves (mint)
    c.draw_bezier_yarn((256, 250), (242, 355), (252, 448), 11.0, C_MINT_DARK, 0.2)
    c.draw_bezier_yarn((256, 250), (244, 355), (252, 448), 8.0, C_MINT, 0.25)
    c.fill_ellipse(196, 360, 44, 18, -0.55, C_MINT, 1.0)
    c.fill_ellipse(314, 344, 44, 18, 0.5, C_MINT, 1.0)
    c.draw_bezier_yarn((162, 378), (196, 360), (235, 342), 3.0, C_MINT_DARK, 0.15)
    c.draw_bezier_yarn((274, 326), (314, 344), (350, 362), 3.0, C_MINT_DARK, 0.15)

    # Small pink side buds
    for bx, by, sx in [(146, 286, 245), (364, 276, 258)]:
        c.draw_bezier_yarn((sx, 330), ((bx + sx) * 0.5, 295), (bx, by), 5.5, C_MINT, 0.2)
        c.fill_circle(bx, by, 14.0, C_PINK, 1.0)
        c.fill_circle(bx - 3, by - 3, 6.0, C_PINK_LIGHT, 0.7)

    # 12 radiating cream/white daisy petals
    cx, cy = 256.0, 212.0
    for i in range(12):
        ang = (i / 12.0) * 2.0 * math.pi
        px = cx + math.cos(ang) * 76.0
        py = cy + math.sin(ang) * 76.0
        c.fill_ellipse(px, py, 44.0, 20.0, ang, C_LINE_STRONG, 0.55)
        c.fill_ellipse(px - 1.5, py - 1.5, 42.0, 18.0, ang, C_CREAM if i % 2 == 0 else C_CARD, 1.0)
        c.draw_capsule(
            cx + math.cos(ang) * 38, cy + math.sin(ang) * 38,
            cx + math.cos(ang) * 95, cy + math.sin(ang) * 95,
            1.6, C_BUTTER, 0.35,
        )

    # Tufted butter center
    c.fill_circle(cx + 2, cy + 3, 42.0, C_BUTTER_DARK, 0.25)
    c.fill_circle(cx, cy, 40.0, C_BUTTER, 1.0)
    rng = random.Random(101)
    for _ in range(42):
        ang = rng.uniform(0, 2 * math.pi)
        rad = rng.uniform(0, 32)
        c.fill_circle(cx + math.cos(ang) * rad, cy + math.sin(ang) * rad, 3.2, C_CARD if rng.random() > 0.5 else C_BUTTER_DARK, 0.45)

    draw_tapestry_border(c, C_MINT)
    return c


def gen_tapestry_strawberry() -> Canvas:
    """Ch2: 小草莓 — felt pink/coral berries, butter seeds, mint leaves, cream blossoms."""
    c = apply_woven_linen_ground(512, 512, C_PAPER, 22)
    c.fill_circle(256, 256, 180, C_PINK_LIGHT, 0.42)

    # Trailing vines
    c.draw_bezier_yarn((95, 165), (256, 110), (415, 178), 7.5, C_MINT, 0.25)
    c.draw_bezier_yarn((195, 138), (225, 195), (238, 228), 6.0, C_MINT_DARK, 0.2)
    c.draw_bezier_yarn((325, 146), (345, 225), (342, 265), 6.0, C_MINT_DARK, 0.2)

    def draw_berry(bx: float, by: float, scale: float, tilt: float) -> None:
        c.fill_ellipse(bx + 4, by + 6, 62 * scale, 74 * scale, tilt, (90, 70, 50), 0.12)
        c.fill_ellipse(bx, by, 60 * scale, 72 * scale, tilt, C_PINK, 1.0)
        c.fill_ellipse(bx - 12 * scale, by - 14 * scale, 30 * scale, 42 * scale, tilt, C_ANCHOR, 0.55)
        c.fill_ellipse(bx - 16 * scale, by - 22 * scale, 14 * scale, 22 * scale, tilt, C_PINK_LIGHT, 0.65)
        # Butter seed stitches
        for row in (-28, -8, 12, 32):
            cols = (-24, 0, 24) if row < 20 else (-12, 12)
            for col in cols:
                sx = bx + col * scale
                sy = by + row * scale
                c.draw_capsule(sx, sy - 3 * scale, sx, sy + 3 * scale, 2.2 * scale, C_BUTTER, 0.95)
        # Mint leaf crown
        for ang in (-0.8, -0.3, 0.2, 0.7):
            lx = bx + math.sin(ang) * 28 * scale
            ly = by - 66 * scale + abs(ang) * 10 * scale
            c.fill_ellipse(lx, ly, 24 * scale, 10 * scale, ang, C_MINT, 1.0)

    draw_berry(225, 295, 1.15, -0.14)
    draw_berry(342, 322, 0.78, 0.18)

    # Cream blossoms
    for fx, fy in [(142, 226), (366, 198)]:
        for i in range(5):
            ang = i * (2 * math.pi / 5)
            c.fill_circle(fx + math.cos(ang) * 16, fy + math.sin(ang) * 16, 11, C_CARD, 1.0)
        c.fill_circle(fx, fy, 8, C_BUTTER, 1.0)

    draw_tapestry_border(c, C_PINK)
    return c


def gen_tapestry_butterfly() -> Canvas:
    """Ch3: 蝴蝶 — symmetrical lav/sky/pink woven wings, butter/cream veins, ink body."""
    c = apply_woven_linen_ground(512, 512, C_PAPER, 33)
    cx, cy = 256.0, 258.0

    # Symmetrical upper & lower wings
    for side in (-1, 1):
        # Upper wing (lavender + pink patch)
        c.fill_ellipse(cx + side * 88, cy - 48, 86, 62, side * -0.35, C_LAV, 1.0)
        c.fill_ellipse(cx + side * 102, cy - 58, 52, 34, side * -0.35, C_PINK, 0.82)
        c.fill_circle(cx + side * 116, cy - 64, 18, C_BUTTER, 0.95)
        c.fill_circle(cx + side * 116, cy - 64, 9, C_CARD, 0.95)
        # Lower wing (sky + lavender trim)
        c.fill_ellipse(cx + side * 72, cy + 56, 64, 52, side * 0.45, C_SKY, 1.0)
        c.fill_ellipse(cx + side * 78, cy + 68, 36, 26, side * 0.45, C_LAV_DARK, 0.45)
        c.fill_circle(cx + side * 78, cy + 68, 12, C_CREAM, 0.95)

        # Embroidered cream wing veins
        c.draw_bezier_yarn((cx + side * 12, cy - 12), (cx + side * 72, cy - 66), (cx + side * 145, cy - 72), 4.2, C_CREAM, 0.25)
        c.draw_bezier_yarn((cx + side * 12, cy + 12), (cx + side * 56, cy + 48), (cx + side * 110, cy + 88), 3.8, C_CREAM, 0.25)

        # Antennae
        c.draw_bezier_yarn((cx + side * 4, cy - 52), (cx + side * 18, cy - 110), (cx + side * 48, cy - 134), 4.0, C_INK2, 0.15)
        c.fill_circle(cx + side * 48, cy - 134, 5.5, C_BUTTER, 1.0)

    # Ink-brown woven body
    c.fill_ellipse(cx, cy + 12, 13, 62, 0.0, C_INK2, 1.0)
    c.fill_circle(cx, cy - 48, 13, C_INK, 1.0)
    for rib in (-20, -4, 12, 28, 44):
        c.draw_capsule(cx - 8, cy + rib, cx + 8, cy + rib, 2.0, C_CREAM, 0.65)

    draw_tapestry_border(c, C_LAV)
    return c


def gen_tapestry_starry() -> Canvas:
    """Ch4: 星空 — slate/sky/lav woven night swirls, butter stitched stars, cream crescent, mint hills."""
    c = apply_woven_linen_ground(512, 512, C_SKY_DARK, 44)

    # Woven night sky swirls
    for i, (sy, col) in enumerate([(135, C_SKY), (185, C_LAV), (245, C_SKY)]):
        c.draw_bezier_yarn((40, sy + 20), (185, sy - 55), (315, sy + 22), 14.0, col, 0.22)
        c.draw_bezier_yarn((315, sy + 22), (400, sy + 62), (475, sy - 10), 14.0, col, 0.22)

    # Cream crescent moon
    mx, my = 348.0, 146.0
    c.fill_circle(mx, my, 46.0, C_CREAM, 1.0)
    c.fill_circle(mx + 18, my - 10, 38.0, C_SKY_DARK, 1.0)

    # Stitched butter stars
    stars = [(118, 122, 18), (195, 92, 12), (242, 168, 22), (144, 212, 14), (406, 232, 15)]
    for sx, sy, sr in stars:
        c.draw_capsule(sx - sr, sy, sx + sr, sy, 3.0, C_BUTTER, 1.0)
        c.draw_capsule(sx, sy - sr, sx, sy + sr, 3.0, C_BUTTER, 1.0)
        c.draw_capsule(sx - sr * 0.55, sy - sr * 0.55, sx + sr * 0.55, sy + sr * 0.55, 2.0, C_CREAM, 0.8)
        c.draw_capsule(sx - sr * 0.55, sy + sr * 0.55, sx + sr * 0.55, sy - sr * 0.55, 2.0, C_CREAM, 0.8)
        c.fill_circle(sx, sy, 5.0, C_CARD, 1.0)

    # Rolling mint hills at bottom
    for y in range(320, 490):
        hill1 = 360 + 28 * math.sin(y * 0.01)
        for x in range(24, 488):
            h_y = 355 - 32 * math.sin(x / 110.0)
            h2_y = 395 + 24 * math.cos(x / 95.0)
            if y >= h2_y:
                c.blend_px(x, y, C_MINT_DARK[0], C_MINT_DARK[1], C_MINT_DARK[2], 0.95)
            elif y >= h_y:
                c.blend_px(x, y, C_MINT[0], C_MINT[1], C_MINT[2], 0.95)

    draw_tapestry_border(c, C_BUTTER)
    return c


def gen_tapestry_forest_nest() -> Canvas:
    """Ch5: 林间小窝 — mint canopy, cream/ink woven nest cottage, butter lantern, pink blossoms."""
    c = apply_woven_linen_ground(512, 512, C_PAPER, 55)
    # Soft sky arch backdrop
    c.fill_circle(256, 250, 178, C_SKY, 0.35)

    # Mint forest canopy clusters
    for cx, cy, r, col in [
        (152, 168, 72, C_MINT),
        (256, 132, 86, C_MINT_DARK),
        (360, 172, 70, C_MINT),
        (206, 186, 64, C_MINT),
        (312, 188, 64, C_MINT),
    ]:
        c.fill_circle(cx, cy, r, col, 0.92)

    # Tree trunks & cozy woven nest cottage
    c.draw_capsule(182, 220, 182, 412, 14, C_INK2, 1.0)
    c.draw_capsule(330, 220, 330, 412, 14, C_INK2, 1.0)

    # Woven cottage / nest body
    c.fill_ellipse(256, 332, 86, 66, 0.0, C_CREAM, 1.0)
    for row in range(-40, 48, 16):
        c.draw_bezier_yarn((182, 332 + row), (256, 344 + row), (330, 332 + row), 4.5, C_LINE_STRONG, 0.25)

    # Cozy thatched/yarn roof
    c.draw_bezier_yarn((148, 304), (256, 210), (364, 304), 22.0, C_INK2, 0.15)
    c.draw_bezier_yarn((156, 304), (256, 220), (356, 304), 14.0, C_CREAM, 0.2)

    # Warm glowing butter lantern doorway
    c.fill_circle(256, 346, 32, C_BUTTER, 0.35)
    c.fill_ellipse(256, 348, 22, 28, 0.0, C_BUTTER, 1.0)
    c.fill_ellipse(256, 346, 12, 16, 0.0, C_CARD, 0.85)

    # Pink woodland blossoms
    for bx, by in [(164, 164), (242, 118), (344, 152), (144, 392), (368, 390)]:
        c.fill_circle(bx, by, 12, C_PINK, 1.0)
        c.fill_circle(bx, by, 5, C_BUTTER, 1.0)

    draw_tapestry_border(c, C_MINT_DARK)
    return c


def main() -> None:
    ensure_dir_meta(ASSETS_DIR / "boot", bundle_name=None, create_only_if_missing=True)
    ensure_dir_meta(ASSETS_DIR / "boot" / "textures")
    ensure_dir_meta(ASSETS_DIR / "gallery", bundle_name="gallery")
    ensure_dir_meta(ASSETS_DIR / "gallery" / "tapestries")

    boot_textures = [
        (ASSETS_DIR / "boot" / "textures" / "paper_grain.png", gen_paper_grain()),
        (ASSETS_DIR / "boot" / "textures" / "felt_tile.png", gen_felt_tile()),
        (ASSETS_DIR / "boot" / "textures" / "ant_spritesheet.png", gen_ant_spritesheet()),
        (ASSETS_DIR / "boot" / "textures" / "finger_hint.png", gen_finger_hint()),
        (ASSETS_DIR / "boot" / "textures" / "particle_thread.png", gen_particle_thread()),
        (ASSETS_DIR / "boot" / "textures" / "particle_star.png", gen_particle_star()),
        (ASSETS_DIR / "boot" / "textures" / "particle_dust.png", gen_particle_dust()),
    ]

    tapestries = [
        (ASSETS_DIR / "gallery" / "tapestries" / "tapestry_ch1_daisy.png", gen_tapestry_daisy()),
        (ASSETS_DIR / "gallery" / "tapestries" / "tapestry_ch2_strawberry.png", gen_tapestry_strawberry()),
        (ASSETS_DIR / "gallery" / "tapestries" / "tapestry_ch3_butterfly.png", gen_tapestry_butterfly()),
        (ASSETS_DIR / "gallery" / "tapestries" / "tapestry_ch4_starry.png", gen_tapestry_starry()),
        (ASSETS_DIR / "gallery" / "tapestries" / "tapestry_ch5_forest_nest.png", gen_tapestry_forest_nest()),
    ]

    print("Generated boot textures:")
    boot_bytes = 0
    for path, canvas in boot_textures:
        write_rgba_png(path, canvas.w, canvas.h, canvas.buf)
        sz = path.stat().st_size
        boot_bytes += sz
        print(f"  {path.name:24s} | {canvas.w}x{canvas.h} | {sz:7d} bytes")
    print(f"assets/boot/textures/ total: {boot_bytes} bytes ({boot_bytes/1024:.1f} KB)")

    print("Generated gallery tapestries:")
    for path, canvas in tapestries:
        write_rgba_png(path, canvas.w, canvas.h, canvas.buf)
        sz = path.stat().st_size
        print(f"  {path.name:30s} | {canvas.w}x{canvas.h} | {sz:7d} bytes")


if __name__ == "__main__":
    main()
