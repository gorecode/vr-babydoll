#!/usr/bin/env python3
"""
Reproducible builder for the abandoned post-Soviet basement asset.

Run (Blender 4.5 LTS):
    blender -b -P tools/blender/build_basement.py

Optional args after `--`:
    --no-render      skip preview renders
    --no-export      skip GLB export
    --skip-tex       reuse already generated textures in TEX_DIR
    --tex-only       only generate textures and exit

Outputs:
    public/models/basement.glb
    docs/assets/basement_preview.png
    docs/assets/basement_preview2.png

All scene coordinates below are given in glTF/contract space:
    x = right, y = up, z = toward the player (spawn side).
Blender coordinates are produced with (x, y, z)_blender = (x, -z, y)_gltf,
so exported glTF coordinates match docs/CONTRACTS.md exactly.
"""

import bpy
import bmesh
import math
import os
import random
import subprocess
import sys
import tempfile
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MODELS_DIR = os.path.join(ROOT, "public", "models")
DOCS_ASSETS = os.path.join(ROOT, "docs", "assets")
GLB_PATH = os.path.join(MODELS_DIR, "basement.glb")
TEX_DIR = os.environ.get("BASEMENT_TEX_DIR", "/tmp/opencode/basement_tex")

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
NO_RENDER = "--no-render" in ARGS
NO_EXPORT = "--no-export" in ARGS
SKIP_TEX = "--skip-tex" in ARGS
TEX_ONLY = "--tex-only" in ARGS


# ----------------------------------------------------------------------------
# Procedural PBR textures (generated with system python3 + PIL + numpy)
# ----------------------------------------------------------------------------

TEX_SCRIPT = r'''
import sys, os, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_SERIF = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"
FONT_MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
FONT_SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

def font(path, size):
    try:
        return ImageFont.truetype(path, size)
    except Exception:
        return ImageFont.load_default()

def fnoise(h, w, sigma, seed, aniso=(1.0, 1.0)):
    rng = np.random.default_rng(seed)
    white = rng.standard_normal((h, w))
    fy = np.fft.fftfreq(h)[:, None] * aniso[0]
    fx = np.fft.rfftfreq(w)[None, :] * aniso[1]
    filt = np.exp(-2.0 * (np.pi ** 2) * ((fx * sigma) ** 2 + (fy * sigma) ** 2))
    out = np.fft.irfft2(np.fft.rfft2(white) * filt, s=(h, w))
    lo, hi = out.min(), out.max()
    return (out - lo) / (hi - lo + 1e-9)

def fbm(h, w, seed, sigmas=(80, 32, 12, 4), weights=None, aniso=(1.0, 1.0)):
    weights = weights or [1.0] * len(sigmas)
    acc = np.zeros((h, w))
    for i, (s, wt) in enumerate(zip(sigmas, weights)):
        acc += fnoise(h, w, s, seed * 131 + i * 17, aniso) * wt
    acc -= acc.min()
    acc /= (acc.max() + 1e-9)
    return acc

def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0 + 1e-9), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)

def arr_to_pil(arr):
    return Image.fromarray((np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGB')

def pil_to_arr(im):
    return np.asarray(im.convert('RGB')).astype(np.float64) / 255.0

def col255(c):
    return tuple(int(max(0.0, min(1.0, v)) * 255) for v in c)

def save_jpg(arr, name, q=88, size=None):
    a = np.clip(arr, 0, 1)
    if a.ndim == 2:
        a = np.stack([a] * 3, -1)
    q = min(92, q)
    im = Image.fromarray((a * 255 + 0.5).astype(np.uint8), 'RGB')
    if size is not None:
        im = im.resize(size if isinstance(size, tuple) else (size, size), Image.Resampling.LANCZOS)
    im.save(os.path.join(OUT, name), quality=q, subsampling=1)

def normal_from_height(hgt, strength=3.0):
    gx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) * 0.5
    gy = (np.roll(hgt, -1, 0) - np.roll(hgt, 1, 0)) * 0.5
    nx = -gx * strength
    ny = gy * strength
    nz = np.ones_like(hgt)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / l * 0.5 + 0.5, ny / l * 0.5 + 0.5, nz / l * 0.5 + 0.5], -1)

def orm_img(rough, metal=0.0, ao=1.0):
    h, w = rough.shape
    m = np.broadcast_to(metal, (h, w)) if np.isscalar(metal) else metal
    a = np.broadcast_to(ao, (h, w)) if np.isscalar(ao) else ao
    return np.stack([a, rough, m], -1)

def paper_bg(w, h, seed, tint=(0.74, 0.66, 0.50)):
    n = fbm(h, w, seed, (80, 28, 9, 3), (1, 0.6, 0.4, 0.25))
    col = np.ones((h, w, 3)) * np.array(tint)
    col *= (0.82 + 0.34 * n[..., None])
    stain = smoothstep(0.62, 0.86, fbm(h, w, seed + 1, (45, 15, 5), (1, 0.6, 0.35)))
    col = col * (1 - stain[..., None] * 0.35) + np.array([0.40, 0.30, 0.18]) * (stain[..., None] * 0.35)
    yy, xx = np.mgrid[0:h, 0:w]
    edge = np.minimum.reduce([xx, w - 1 - xx, yy, h - 1 - yy]).astype(float)
    ed = smoothstep(0, 40, edge)
    col = col * (0.72 + 0.28 * ed[..., None])
    return col

def age_overlay(col, seed, strength=1.0, creases=True):
    h, w, _ = col.shape
    n = fbm(h, w, seed, (70, 24, 8, 2.5), (1, 0.6, 0.4, 0.25))
    col = col * (0.86 + 0.24 * n[..., None])
    stain = smoothstep(0.62, 0.86, fbm(h, w, seed + 7, (45, 15, 5), (1, 0.6, 0.35)))
    col = col * (1 - stain[..., None] * 0.35 * strength) + np.array([0.35, 0.26, 0.16]) * (stain[..., None] * 0.35 * strength)
    scr = smoothstep(0.992, 0.999, 1 - np.abs(2 * fnoise(h, w, 12, seed + 13) - 1))
    col = col + scr[..., None] * 0.10 * strength
    if creases:
        yy, xx = np.mgrid[0:h, 0:w]
        for cx in [w * 0.33, w * 0.67]:
            line = np.exp(-((xx - cx) / 1.3) ** 2)
            col = col * (1 - line[..., None] * 0.10) + np.array([0.88, 0.82, 0.72]) * (line[..., None] * 0.05)
        for cy in [h * 0.5]:
            line = np.exp(-((yy - cy) / 1.3) ** 2)
            col = col * (1 - line[..., None] * 0.09) + np.array([0.88, 0.82, 0.72]) * (line[..., None] * 0.04)
    return np.clip(col, 0, 1)

def star_points(cx, cy, r_out, r_in, points=5, rot=-math.pi / 2):
    pts = []
    for i in range(points * 2):
        a = rot + i * math.pi / points
        r = r_out if i % 2 == 0 else r_in
        pts.append((cx + math.cos(a) * r, cy + math.sin(a) * r))
    return pts

# ---------------- tileable PBR surfaces ----------------

def gen_concrete_wall():
    N = 1024
    big = fbm(N, N, 101, (120, 50, 18), (1, 0.6, 0.35))
    med = fbm(N, N, 102, (30, 10, 3), (1, 0.7, 0.4))
    fine = fbm(N, N, 103, (3, 1.2), (1, 0.5))
    base = 0.44 + (big - 0.5) * 0.16 + (med - 0.5) * 0.10 + (fine - 0.5) * 0.04
    col = np.stack([base * 1.0, base * 0.985, base * 0.93], -1)
    warm = smoothstep(0.52, 0.75, fbm(N, N, 104, (90, 30), (1, 0.5)))
    col = col * (1 - warm[..., None] * 0.35) + np.array([0.47, 0.39, 0.27]) * (warm[..., None] * 0.35)
    streak = fbm(N, N, 105, (10, 4), (1, 0.5), aniso=(9.0, 0.35))
    streak_mask = smoothstep(0.56, 0.78, streak) * smoothstep(0.3, 0.7, big)
    col = col * (1 - streak_mask[..., None] * 0.65) + np.array([0.26, 0.25, 0.20]) * (streak_mask[..., None] * 0.65)
    rust = smoothstep(0.68, 0.85, fbm(N, N, 106, (12, 4), (1, 0.5), aniso=(7.0, 0.5))) * smoothstep(0.4, 0.7, big)
    col = col * (1 - rust[..., None] * 0.4) + np.array([0.34, 0.22, 0.13]) * (rust[..., None] * 0.4)
    mold = smoothstep(0.60, 0.80, fbm(N, N, 107, (45, 16, 5), (1, 0.6, 0.3)))
    col = col * (1 - mold[..., None] * 0.55) + np.array([0.17, 0.21, 0.15]) * (mold[..., None] * 0.55)
    salt = smoothstep(0.66, 0.84, fbm(N, N, 108, (60, 18, 5), (1, 0.6, 0.3)))
    col = col * (1 - salt[..., None] * 0.25) + np.array([0.62, 0.61, 0.55]) * (salt[..., None] * 0.25)
    cn = fnoise(N, N, 26, 109)
    crack = smoothstep(0.992, 0.9996, 1.0 - np.abs(2 * cn - 1))
    cn2 = fnoise(N, N, 10, 110)
    crack2 = smoothstep(0.996, 0.9998, 1.0 - np.abs(2 * cn2 - 1))
    cracks = np.clip(crack + crack2 * 0.35, 0, 1)
    col = col * (1 - cracks[..., None] * 0.42) + np.array([0.11, 0.105, 0.10]) * (cracks[..., None] * 0.42)
    speck = smoothstep(0.75, 0.9, fnoise(N, N, 1.2, 111))
    col *= (1 - speck[..., None] * 0.15)
    hgt = 0.5 + (fine - 0.5) * 0.5 + (med - 0.5) * 0.25 - cracks * 0.35 + salt * 0.1
    rough = np.clip(0.84 + (med - 0.5) * 0.14 - streak_mask * 0.25 - mold * 0.05, 0.45, 0.98)
    save_jpg(col, 'concrete_wall_albedo.jpg', 86, size=512)
    save_jpg(normal_from_height(hgt, 2.6), 'concrete_wall_normal.jpg', 86, size=512)
    save_jpg(orm_img(rough, 0.0), 'concrete_wall_orm.jpg', 82, size=512)

def gen_concrete_floor():
    N = 1024
    big = fbm(N, N, 111, (110, 45, 16), (1, 0.6, 0.35))
    med = fbm(N, N, 112, (28, 10, 3), (1, 0.7, 0.4))
    fine = fbm(N, N, 113, (3, 1.2), (1, 0.5))
    base = 0.30 + (big - 0.5) * 0.14 + (med - 0.5) * 0.09 + (fine - 0.5) * 0.04
    col = np.stack([base * 1.02, base * 0.97, base * 0.88], -1)
    dirt = smoothstep(0.5, 0.78, fbm(N, N, 114, (70, 25, 8), (1, 0.6, 0.35)))
    col = col * (1 - dirt[..., None] * 0.4) + np.array([0.26, 0.20, 0.13]) * (dirt[..., None] * 0.4)
    wet = smoothstep(0.62, 0.82, fbm(N, N, 115, (60, 20, 7), (1, 0.6, 0.3)))
    col = col * (1 - wet[..., None] * 0.45) + np.array([0.13, 0.14, 0.13]) * (wet[..., None] * 0.45)
    cn = fnoise(N, N, 24, 116)
    crack = smoothstep(0.991, 0.9994, 1 - np.abs(2 * cn - 1))
    cn2 = fnoise(N, N, 10, 117)
    crack2 = smoothstep(0.996, 0.9998, 1 - np.abs(2 * cn2 - 1))
    cracks = np.clip(crack + crack2 * 0.4, 0, 1)
    col = col * (1 - cracks[..., None] * 0.5) + np.array([0.085, 0.08, 0.075]) * (cracks[..., None] * 0.5)
    rust = smoothstep(0.72, 0.88, fbm(N, N, 118, (30, 10), (1, 0.6)))
    col = col * (1 - rust[..., None] * 0.3) + np.array([0.35, 0.22, 0.11]) * (rust[..., None] * 0.3)
    mold = smoothstep(0.7, 0.86, fbm(N, N, 119, (50, 18, 5), (1, 0.6, 0.3)))
    col = col * (1 - mold[..., None] * 0.35) + np.array([0.17, 0.20, 0.15]) * (mold[..., None] * 0.35)
    hgt = 0.5 + (fine - 0.5) * 0.5 + (med - 0.5) * 0.3 - cracks * 0.4
    rough = np.clip(0.74 + (med - 0.5) * 0.15 - wet * 0.35 - cracks * 0.1, 0.25, 0.95)
    save_jpg(col, 'concrete_floor_albedo.jpg', 86, size=512)
    save_jpg(normal_from_height(hgt, 3.2), 'concrete_floor_normal.jpg', 86, size=512)
    save_jpg(orm_img(rough, 0.0), 'concrete_floor_orm.jpg', 82, size=512)

def gen_brick():
    N = 1024
    yy, xx = np.mgrid[0:N, 0:N]
    rows = 8
    row_h = N // rows
    row = yy // row_h
    v = yy % row_h
    off = np.where(row % 2 == 0, 0, 128)
    col_idx = ((xx + off) % N) // 256
    u = (xx + off) % 256
    mortar = (u < 13) | (u > 242) | (v < 11) | (v > 116)
    edge_noise = fnoise(N, N, 6, 201)
    chip = (u < 13 + (edge_noise - 0.5) * 22) | (u > 242 - (edge_noise - 0.5) * 22) | \
           (v < 11 + (edge_noise - 0.5) * 18) | (v > 116 - (edge_noise - 0.5) * 18)
    mortar = mortar | (chip & (edge_noise > 0.58))
    rng = np.random.default_rng(202)
    brick_cols = np.zeros((rows, 4, 3))
    for r in range(rows):
        for c in range(4):
            t = rng.random()
            base = np.array([0.40, 0.20, 0.14]) * (0.75 + 0.5 * t)
            if rng.random() < 0.16:
                base = np.array([0.20, 0.16, 0.14]) * (0.8 + 0.4 * rng.random())
            if rng.random() < 0.12:
                base = np.array([0.48, 0.27, 0.16]) * (0.85 + 0.3 * rng.random())
            brick_cols[r, c] = base
    col = brick_cols[row, col_idx]
    n1 = fbm(N, N, 203, (40, 12, 3), (1, 0.6, 0.35))
    col = col * (0.78 + 0.5 * n1[..., None])
    col += np.array([0.05, 0.03, 0.02]) * (fnoise(N, N, 1.5, 204)[..., None] - 0.5)
    mcol = np.array([0.40, 0.38, 0.34]) * (0.8 + 0.4 * n1[..., None])
    col = np.where(mortar[..., None], mcol, col)
    streak = smoothstep(0.6, 0.85, fbm(N, N, 205, (12, 4), (1, 0.5), aniso=(7.0, 0.4)))
    col = col * (1 - streak[..., None] * 0.45) + np.array([0.17, 0.17, 0.15]) * (streak[..., None] * 0.45)
    mold = smoothstep(0.64, 0.82, fbm(N, N, 206, (35, 10, 3), (1, 0.6, 0.3)))
    col = col * (1 - mold[..., None] * 0.35) + np.array([0.16, 0.20, 0.14]) * (mold[..., None] * 0.35)
    salt = smoothstep(0.7, 0.86, fbm(N, N, 207, (30, 8), (1, 0.6)))
    col = col * (1 - salt[..., None] * 0.35) + np.array([0.62, 0.60, 0.54]) * (salt[..., None] * 0.35)
    hgt = np.where(mortar, 0.18 + 0.12 * n1, 0.78 + 0.16 * n1 + 0.05 * (fnoise(N, N, 2, 208) - 0.5))
    pits = smoothstep(0.8, 0.92, fnoise(N, N, 2.5, 209))
    hgt -= pits * 0.12
    rough = np.where(mortar, 0.94, 0.86 + 0.08 * (n1 - 0.5) - mold * 0.1)
    save_jpg(col, 'brick_albedo.jpg', 86, size=512)
    save_jpg(normal_from_height(hgt, 5.5), 'brick_normal.jpg', 86, size=512)
    save_jpg(orm_img(np.clip(rough, 0.5, 0.99), 0.0), 'brick_orm.jpg', 82, size=512)

def gen_wood():
    N = 1024
    yy, xx = np.mgrid[0:N, 0:N]
    planks = 4
    ph = N // planks
    pidx = yy // ph
    v = yy % ph
    gap = (v < 4) | (v > ph - 5)
    grain = fnoise(N, N, 8, 302, aniso=(0.35, 7.0))
    grain2 = fnoise(N, N, 3, 303, aniso=(0.3, 8.0))
    warpf = fbm(N, N, 304, (60, 20), (1, 0.5), aniso=(0.5, 3.0))
    rings = 0.5 + 0.5 * np.sin((yy * 0.07 + (warpf - 0.5) * 18.0))
    rings = smoothstep(0.35, 0.75, rings)
    base = 0.30 + (grain - 0.5) * 0.16 + (grain2 - 0.5) * 0.08 + (rings - 0.5) * 0.08
    col = np.stack([base * 1.18, base * 0.86, base * 0.58], -1)
    pv = np.array([0.86, 0.98, 1.08, 0.92])
    col *= pv[pidx][..., None]
    col = np.where(gap[..., None], col * 0.22, col)
    scr = smoothstep(0.985, 0.998, 1 - np.abs(2 * fnoise(N, N, 18, 306, aniso=(0.4, 6.0)) - 1))
    col = col + scr[..., None] * 0.10
    gray = smoothstep(0.55, 0.8, fbm(N, N, 307, (70, 25, 8), (1, 0.6, 0.3)))
    col = col * (1 - gray[..., None] * 0.35) + np.array([0.30, 0.27, 0.23]) * (gray[..., None] * 0.35)
    hgt = 0.55 + (grain - 0.5) * 0.35 + (grain2 - 0.5) * 0.2 - gap * 0.45
    rough = np.clip(0.72 + (gray - 0.5) * 0.2 + (grain - 0.5) * 0.12, 0.45, 0.95)
    save_jpg(col, 'wood_dark_albedo.jpg', 86, size=512)
    save_jpg(normal_from_height(hgt, 3.0), 'wood_dark_normal.jpg', 86, size=512)
    save_jpg(orm_img(rough, 0.0), 'wood_dark_orm.jpg', 82, size=512)

def gen_door_paint():
    N = 1024
    grain = fnoise(N, N, 7, 401, aniso=(0.3, 7.0))
    wood = np.stack([(0.34 + (grain - 0.5) * 0.16) * 1.12,
                     (0.34 + (grain - 0.5) * 0.16) * 0.78,
                     (0.34 + (grain - 0.5) * 0.16) * 0.48], -1)
    m = fbm(N, N, 403, (55, 22, 8, 3), (1, 0.7, 0.45, 0.25))
    paint_mask = smoothstep(0.35, 0.45, m)
    crack = fnoise(N, N, 14, 404)
    crackline = smoothstep(0.988, 0.998, 1 - np.abs(2 * crack - 1))
    paint_mask = paint_mask * (1 - crackline * 0.85)
    pn = fbm(N, N, 405, (40, 14, 4), (1, 0.6, 0.35))
    paint = np.stack([0.23 + pn * 0.11, 0.36 + pn * 0.13, 0.33 + pn * 0.11], -1)
    edge = smoothstep(0.33, 0.39, m) * (1 - smoothstep(0.40, 0.46, m))
    col = wood * (1 - paint_mask[..., None]) + paint * paint_mask[..., None]
    col = col + edge[..., None] * 0.10
    stain = smoothstep(0.6, 0.82, fbm(N, N, 406, (30, 10), (1, 0.6), aniso=(3.0, 0.6)))
    col = col * (1 - stain[..., None] * 0.35) + np.array([0.28, 0.18, 0.10]) * (stain[..., None] * 0.35)
    hgt = 0.5 + paint_mask * 0.12 + (grain - 0.5) * 0.25 + crackline * 0.1 - (1 - paint_mask) * 0.1
    rough = np.clip(0.58 + (1 - paint_mask) * 0.22 + (pn - 0.5) * 0.15, 0.35, 0.95)
    save_jpg(col, 'door_paint_albedo.jpg', 86, size=512)
    save_jpg(normal_from_height(hgt, 4.0), 'door_paint_normal.jpg', 86, size=512)
    save_jpg(orm_img(rough, 0.0), 'door_paint_orm.jpg', 82, size=512)

def gen_rust():
    N = 1024
    big = fbm(N, N, 501, (90, 35, 12, 4), (1, 0.7, 0.45, 0.3))
    fine = fbm(N, N, 502, (8, 3, 1.2), (1, 0.6, 0.4))
    mask = smoothstep(0.36, 0.58, big)
    steel = np.stack([0.17 + fine * 0.08] * 3, -1)
    rust1 = np.array([0.42, 0.20, 0.09])
    rust2 = np.array([0.24, 0.11, 0.06])
    rust3 = np.array([0.58, 0.33, 0.14])
    t = fbm(N, N, 503, (25, 8, 2.5), (1, 0.6, 0.4))
    rust = rust1 * (1 - t[..., None]) + rust2 * t[..., None]
    bright = smoothstep(0.68, 0.86, fbm(N, N, 504, (12, 4), (1, 0.5)))
    rust = rust * (1 - bright[..., None] * 0.5) + rust3 * (bright[..., None] * 0.5)
    col = steel * (1 - mask[..., None]) + rust * mask[..., None]
    pit = smoothstep(0.82, 0.94, fnoise(N, N, 2, 505))
    col *= (1 - pit[..., None] * 0.45)
    metal = 0.75 * (1 - mask) + 0.08 * mask
    rough = np.clip(0.42 * (1 - mask) + 0.86 * mask + (fine - 0.5) * 0.12, 0.2, 0.98)
    hgt = 0.5 + (fine - 0.5) * 0.4 - pit * 0.25 + mask * 0.08
    save_jpg(col, 'rust_metal_albedo.jpg', 86, size=512)
    save_jpg(normal_from_height(hgt, 4.5), 'rust_metal_normal.jpg', 86, size=512)
    save_jpg(orm_img(rough, metal), 'rust_metal_orm.jpg', 84, size=512)

def gen_painted_metal():
    N = 512
    base = fbm(N, N, 601, (70, 25, 8), (1, 0.6, 0.35))
    chip = fbm(N, N, 602, (45, 18, 6, 2), (1, 0.7, 0.5, 0.3))
    paint_mask = smoothstep(0.32, 0.42, chip)
    col_paint = np.stack([0.60 + base * 0.12, 0.58 + base * 0.11, 0.50 + base * 0.09], -1)
    col_rust = np.stack([0.34 + base * 0.2, 0.19 + base * 0.1, 0.09 + base * 0.05], -1)
    col = col_paint * paint_mask[..., None] + col_rust * (1 - paint_mask[..., None])
    stain = smoothstep(0.55, 0.8, fbm(N, N, 603, (40, 12), (1, 0.6), aniso=(3.0, 0.6)))
    col = col * (1 - stain[..., None] * 0.35) + np.array([0.30, 0.22, 0.13]) * (stain[..., None] * 0.35)
    hgt = 0.5 + paint_mask * 0.15 + (base - 0.5) * 0.2
    rough = np.clip(0.5 * paint_mask + 0.85 * (1 - paint_mask) + (base - 0.5) * 0.1, 0.3, 0.95)
    metal = 0.15 * paint_mask + 0.6 * (1 - paint_mask)
    save_jpg(col, 'painted_metal_albedo.jpg', 86, size=256)
    save_jpg(normal_from_height(hgt, 3.0), 'painted_metal_normal.jpg', 86, size=256)
    save_jpg(orm_img(rough, metal), 'painted_metal_orm.jpg', 84, size=256)

def gen_fabric():
    N = 512
    yy, xx = np.mgrid[0:N, 0:N]
    weave = 0.5 + 0.5 * np.sin(xx * math.pi / 2) * np.sin(yy * math.pi / 2)
    base = np.array([0.46, 0.38, 0.28])
    col = np.ones((N, N, 3)) * base
    red = np.array([0.42, 0.16, 0.13])
    green = np.array([0.20, 0.26, 0.18])
    cream = np.array([0.62, 0.55, 0.42])
    bx = (xx % 128) < 38
    by = (yy % 128) < 38
    col[bx] = col[bx] * 0.35 + red * 0.65
    col[by] = col[by] * 0.35 + red * 0.65
    bx2 = ((xx + 64) % 128) < 20
    by2 = ((yy + 64) % 128) < 20
    col[bx2] = col[bx2] * 0.5 + green * 0.5
    col[by2] = col[by2] * 0.5 + green * 0.5
    thinx = (xx % 64) < 6
    thiny = (yy % 64) < 6
    col[thinx] = col[thinx] * 0.4 + cream * 0.6
    col[thiny] = col[thiny] * 0.4 + cream * 0.6
    n = fbm(N, N, 702, (60, 20, 6), (1, 0.6, 0.35))
    col = col * (0.75 + 0.5 * n[..., None])
    col = col * (0.9 + 0.2 * weave[..., None])
    dirt = smoothstep(0.6, 0.82, fbm(N, N, 703, (40, 12), (1, 0.6)))
    col = col * (1 - dirt[..., None] * 0.4) + np.array([0.22, 0.19, 0.15]) * (dirt[..., None] * 0.4)
    hgt = 0.5 + 0.25 * weave + 0.2 * (n - 0.5)
    rough = np.clip(0.93 + (n - 0.5) * 0.06, 0.8, 1.0)
    save_jpg(col, 'fabric_albedo.jpg', 86, size=256)
    save_jpg(normal_from_height(hgt, 1.8), 'fabric_normal.jpg', 86, size=256)
    save_jpg(orm_img(rough, 0.0), 'fabric_orm.jpg', 82, size=256)

def gen_burlap():
    N = 256
    yy, xx = np.mgrid[0:N, 0:N]
    weave = 0.5 + 0.5 * np.sin(xx * math.pi / 2) * np.sin(yy * math.pi / 2)
    n = fbm(N, N, 1400, (60, 20, 6), (1, 0.6, 0.35))
    base = np.array([0.42, 0.34, 0.22])
    col = np.ones((N, N, 3)) * base * (0.75 + 0.5 * n[..., None]) * (0.85 + 0.3 * weave[..., None])
    dirt = smoothstep(0.58, 0.82, fbm(N, N, 1401, (40, 12), (1, 0.6)))
    col = col * (1 - dirt[..., None] * 0.4) + np.array([0.2, 0.17, 0.12]) * (dirt[..., None] * 0.4)
    hgt = 0.5 + 0.3 * weave + 0.2 * (n - 0.5)
    save_jpg(col, 'burlap_albedo.jpg', 86, size=256)
    save_jpg(normal_from_height(hgt, 2.2), 'burlap_normal.jpg', 86, size=256)

def gen_linoleum():
    N = 512
    yy, xx = np.mgrid[0:N, 0:N]
    n = fbm(N, N, 801, (80, 28, 9, 3), (1, 0.65, 0.4, 0.25))
    base = np.array([0.21, 0.175, 0.105])
    col = np.ones((N, N, 3)) * base * (0.8 + 0.4 * n[..., None])
    gx = (xx % 64) - 32
    gy = (yy % 64) - 32
    diam = (np.abs(gx) + np.abs(gy)) < 16
    col[diam] = col[diam] * 0.66 + np.array([0.32, 0.26, 0.14]) * 0.34
    dot = ((gx ** 2 + gy ** 2) < 36)
    col[dot] = col[dot] * 0.68 + np.array([0.16, 0.12, 0.08]) * 0.32
    worn = smoothstep(0.58, 0.82, fbm(N, N, 802, (55, 20, 7), (1, 0.6, 0.35)))
    col = col * (1 - worn[..., None] * 0.48) + np.array([0.32, 0.28, 0.21]) * (worn[..., None] * 0.48)
    scr = smoothstep(0.985, 0.998, 1 - np.abs(2 * fnoise(N, N, 10, 803) - 1))
    col = col + scr[..., None] * 0.07
    dirt = smoothstep(0.50, 0.8, fbm(N, N, 804, (45, 15), (1, 0.6)))
    col = col * (1 - dirt[..., None] * 0.52) + np.array([0.11, 0.085, 0.065]) * (dirt[..., None] * 0.52)
    hgt = 0.5 + (n - 0.5) * 0.2 + scr * 0.15 - worn * 0.1
    rough = np.clip(0.68 + worn * 0.2 + (n - 0.5) * 0.15, 0.35, 0.94)
    save_jpg(col, 'linoleum_albedo.jpg', 86, size=256)
    save_jpg(normal_from_height(hgt, 1.8), 'linoleum_normal.jpg', 86, size=256)
    save_jpg(orm_img(rough, 0.0), 'linoleum_orm.jpg', 82, size=256)

def gen_wallpaper():
    N = 512
    yy, xx = np.mgrid[0:N, 0:N]
    base = np.array([0.60, 0.53, 0.40])
    col = np.ones((N, N, 3)) * base
    stripe = ((xx // 32) % 2) == 0
    col[stripe] = col[stripe] * 0.78 + np.array([0.45, 0.37, 0.27]) * 0.22
    line = ((xx % 32) == 0) | ((xx % 32) == 1)
    col[line] = col[line] * 0.55 + np.array([0.36, 0.28, 0.20]) * 0.45
    gx = (xx % 64) - 32
    gy = (yy % 64) - 32
    motif = ((np.abs(gx) / 10 + np.abs(gy) / 16) < 1.0) & ((np.abs(gx) / 10 + np.abs(gy) / 16) > 0.55)
    col[motif] = col[motif] * 0.5 + np.array([0.40, 0.27, 0.20]) * 0.5
    center = (np.abs(gx) + np.abs(gy)) < 5
    col[center] = col[center] * 0.5 + np.array([0.33, 0.24, 0.16]) * 0.5
    n = fbm(N, N, 901, (70, 24, 8, 2.5), (1, 0.6, 0.4, 0.25))
    col = col * (0.82 + 0.36 * n[..., None])
    stain = smoothstep(0.6, 0.84, fbm(N, N, 902, (50, 18, 6), (1, 0.6, 0.35)))
    col = col * (1 - stain[..., None] * 0.5) + np.array([0.34, 0.26, 0.17]) * (stain[..., None] * 0.5)
    mold = smoothstep(0.68, 0.86, fbm(N, N, 903, (35, 12, 4), (1, 0.6, 0.35)))
    col = col * (1 - mold[..., None] * 0.45) + np.array([0.17, 0.20, 0.15]) * (mold[..., None] * 0.45)
    rough = np.clip(0.88 + (n - 0.5) * 0.1, 0.7, 0.98)
    save_jpg(col, 'wallpaper_albedo.jpg', 86, size=256)

def gen_puddle():
    N = 256
    n = fbm(N, N, 1201, (40, 12, 4), (1, 0.6, 0.3))
    col = np.stack([0.13 + n * 0.05, 0.15 + n * 0.05, 0.14 + n * 0.045], -1)
    hgt = fnoise(N, N, 16, 1202)
    save_jpg(col, 'puddle_albedo.jpg', 86, size=128)
    save_jpg(normal_from_height(hgt, 0.9), 'puddle_normal.jpg', 86, size=128)

# ---------------- unique painted textures ----------------

def gen_poster_teplo():
    w, h = 512, 768
    col = paper_bg(w, h, 1000, tint=(0.78, 0.70, 0.52))
    im = arr_to_pil(col)
    d = ImageDraw.Draw(im)
    red = col255((0.62, 0.14, 0.10))
    dark = col255((0.13, 0.10, 0.08))
    cream = col255((0.86, 0.80, 0.64))
    d.rectangle([0, 0, w, 64], fill=col255((0.30, 0.10, 0.08)))
    d.text((w // 2, 32), "ЖЭК № 4  •  ПАМЯТКА ЖИЛЬЦАМ", font=font(FONT_BOLD, 23), fill=cream, anchor='mm')
    d.ellipse([338, 78, 480, 220], fill=red)
    d.text((w // 2, 160), "БЕРЕГИТЕ", font=font(FONT_BOLD, 72), fill=dark, anchor='mm')
    d.text((w // 2, 252), "ТЕПЛО", font=font(FONT_BOLD, 110), fill=red, anchor='mm')
    d.rectangle([70, 328, 442, 336], fill=dark)
    d.text((w // 2, 368), "ЭКОНОМЬТЕ ТЕПЛО В ПОДЪЕЗДАХ", font=font(FONT_BOLD, 19), fill=dark, anchor='mm')
    d.line([(150, 640), (150, 465)], fill=dark, width=10)
    d.line([(362, 640), (362, 465)], fill=dark, width=10)
    for i in range(7):
        x = 176 + i * 26
        d.rounded_rectangle([x, 500, x + 16, 620], radius=7, fill=red, outline=dark, width=2)
    d.line([(162, 520), (362, 520)], fill=dark, width=6)
    d.line([(162, 605), (362, 605)], fill=dark, width=6)
    for k in range(3):
        pts = [(205 + k * 52 + math.sin(t / 18.0) * 8, 472 - t * 0.35) for t in range(0, 90)]
        d.line(pts, fill=col255((0.50, 0.20, 0.12)), width=4)
    d.text((w // 2, 690), "НЕ ОСТАВЛЯЙТЕ ДВЕРИ ПОДЪЕЗДА ОТКРЫТЫМИ", font=font(FONT_BOLD, 15), fill=dark, anchor='mm')
    col = age_overlay(pil_to_arr(im), 1001, 0.9)
    save_jpg(col, 'poster_teplo.jpg', 88, size=(384, 576))

def gen_poster_clean():
    w, h = 512, 768
    col = paper_bg(w, h, 1100, tint=(0.74, 0.71, 0.58))
    im = arr_to_pil(col)
    d = ImageDraw.Draw(im)
    blue = col255((0.16, 0.32, 0.42))
    dark = col255((0.11, 0.15, 0.17))
    green = col255((0.22, 0.38, 0.25))
    cream = col255((0.86, 0.82, 0.68))
    d.rectangle([0, 0, w, 74], fill=blue)
    d.text((w // 2, 37), "САНИТАРНАЯ ПАМЯТКА", font=font(FONT_BOLD, 26), fill=cream, anchor='mm')
    d.text((w // 2, 150), "СОБЛЮДАЙТЕ", font=font(FONT_BOLD, 60), fill=dark, anchor='mm')
    d.text((w // 2, 245), "ЧИСТОТУ", font=font(FONT_BOLD, 94), fill=blue, anchor='mm')
    d.rectangle([100, 300, 412, 306], fill=green)
    d.text((w // 2, 345), "В ПОДВАЛЕ И НА ЛЕСТНИЦАХ", font=font(FONT_BOLD, 23), fill=dark, anchor='mm')
    d.polygon([(200, 500), (312, 500), (298, 650), (214, 650)], fill=green, outline=dark)
    d.rectangle([188, 478, 324, 500], fill=dark)
    d.line([(240, 478), (244, 455), (268, 455), (272, 478)], fill=dark, width=8)
    for x in [228, 256, 284]:
        d.line([(x, 525), (x, 625)], fill=dark, width=5)
    d.rectangle([80, 690, 432, 698], fill=blue)
    d.text((w // 2, 722), "БЕРЕГИТЕ ОБЩЕЕ ИМУЩЕСТВО", font=font(FONT_BOLD, 18), fill=dark, anchor='mm')
    col = age_overlay(pil_to_arr(im), 1101, 0.9)
    save_jpg(col, 'poster_clean.jpg', 88, size=(384, 576))

def gen_poster_trud():
    w, h = 512, 768
    col = paper_bg(w, h, 1200, tint=(0.78, 0.68, 0.49))
    im = arr_to_pil(col)
    d = ImageDraw.Draw(im)
    red = col255((0.66, 0.13, 0.10))
    dark = col255((0.12, 0.10, 0.08))
    gold = col255((0.80, 0.62, 0.25))
    d.ellipse([136, 20, 376, 260], outline=dark, width=6)
    for i in range(12):
        a = i * math.pi / 6
        x1 = 256 + math.cos(a) * 122
        y1 = 140 + math.sin(a) * 122
        x2 = 256 + math.cos(a) * 136
        y2 = 140 + math.sin(a) * 136
        d.line([(x1, y1), (x2, y2)], fill=dark, width=10)
    d.polygon(star_points(256, 140, 84, 35), fill=red, outline=dark)
    d.text((w // 2, 340), "СЛАВА", font=font(FONT_BOLD, 82), fill=dark, anchor='mm')
    d.text((w // 2, 440), "ТРУДУ!", font=font(FONT_BOLD, 96), fill=red, anchor='mm')
    d.rectangle([70, 510, 442, 518], fill=dark)
    d.text((w // 2, 560), "МИР  •  ТРУД  •  МАЙ", font=font(FONT_BOLD, 30), fill=dark, anchor='mm')
    for i in range(5):
        x = 150 + i * 53
        d.line([(x, 640), (x - 18, 700)], fill=gold, width=5)
        d.line([(x, 640), (x + 18, 700)], fill=gold, width=5)
        d.ellipse([x - 7, 625, x + 7, 639], fill=gold)
    col = age_overlay(pil_to_arr(im), 1201, 0.9)
    save_jpg(col, 'poster_trud.jpg', 88, size=(384, 576))

def gen_child_drawing():
    w = h = 512
    col = paper_bg(w, h, 1300, tint=(0.82, 0.77, 0.62))
    im = arr_to_pil(col)
    d = ImageDraw.Draw(im)
    def cline(pts, color, width=5, jitter=1.5, seed=7):
        rng = np.random.default_rng(seed)
        for k in range(2):
            jpts = [(x + rng.normal(0, jitter), y + rng.normal(0, jitter)) for x, y in pts]
            d.line(jpts, fill=color, width=width, joint='curve')
    sun = col255((0.90, 0.68, 0.12))
    orange = col255((0.82, 0.42, 0.10))
    d.ellipse([58, 58, 142, 142], fill=sun, outline=orange, width=4)
    for i in range(9):
        a = i * 2 * math.pi / 9
        cline([(100 + math.cos(a) * 50, 100 + math.sin(a) * 50), (100 + math.cos(a) * 78, 100 + math.sin(a) * 78)], orange, 4, seed=10 + i)
    blue = col255((0.28, 0.46, 0.70))
    for cx, cy, r in [(360, 90, 26), (395, 80, 32), (432, 92, 24)]:
        d.arc([cx - r, cy - r, cx + r, cy + r], 0, 360, fill=blue, width=4)
    green = col255((0.20, 0.50, 0.22))
    cline([(30, 410), (480, 405)], green, 6, seed=21)
    for x in range(45, 480, 38):
        cline([(x, 408), (x - 6, 385)], green, 4, seed=30 + x)
    wall = col255((0.68, 0.46, 0.24))
    roof = col255((0.72, 0.18, 0.14))
    win = col255((0.25, 0.45, 0.72))
    d.rectangle([300, 240, 430, 405], outline=col255((0.35, 0.22, 0.12)), width=5, fill=col255((0.80, 0.66, 0.45)))
    cline([(285, 242), (365, 165), (445, 242), (285, 242)], roof, 6, seed=41)
    d.rectangle([322, 262, 362, 302], fill=col255((0.55, 0.72, 0.85)), outline=win, width=4)
    d.line([(342, 262), (342, 302)], fill=win, width=3)
    d.line([(322, 282), (362, 282)], fill=win, width=3)
    d.rectangle([382, 320, 418, 405], fill=wall, outline=col255((0.35, 0.22, 0.12)), width=4)
    d.ellipse([407, 361, 413, 367], fill=col255((0.2, 0.15, 0.1)))
    for i in range(3):
        d.arc([400 + i * 10, 130 - i * 18, 430 + i * 10, 165 - i * 18], 180, 330, fill=col255((0.5, 0.5, 0.5)), width=3)
    def person(x, scale, dress_color, seed):
        s = scale
        hx, hy = x, 300 - 30 * s
        d.ellipse([hx - 18 * s, hy - 18 * s, hx + 18 * s, hy + 18 * s], fill=col255((0.92, 0.78, 0.62)), outline=col255((0.30, 0.20, 0.12)), width=4)
        d.arc([hx - 19 * s, hy - 22 * s, hx + 19 * s, hy + 8 * s], 190, 350, fill=col255((0.30, 0.20, 0.12)), width=8)
        d.ellipse([hx - 9 * s, hy - 5 * s, hx - 3 * s, hy + 1 * s], fill=col255((0.1, 0.1, 0.1)))
        d.ellipse([hx + 3 * s, hy - 5 * s, hx + 9 * s, hy + 1 * s], fill=col255((0.1, 0.1, 0.1)))
        d.arc([hx - 8 * s, hy + 2 * s, hx + 8 * s, hy + 14 * s], 20, 160, fill=col255((0.5, 0.15, 0.15)), width=3)
        top = hy + 18 * s
        d.polygon([(x - 14 * s, top + 50 * s), (x + 14 * s, top + 50 * s), (x + 24 * s, top + 130 * s), (x - 24 * s, top + 130 * s)], fill=dress_color, outline=col255((0.25, 0.15, 0.1)))
        d.line([(x, top), (x, top + 60 * s)], fill=col255((0.3, 0.2, 0.1)), width=4)
        cline([(x - 8 * s, top + 20 * s), (x - 40 * s, top + 70 * s)], col255((0.3, 0.2, 0.1)), 4, seed=seed)
        cline([(x + 8 * s, top + 20 * s), (x + 40 * s, top + 70 * s)], col255((0.3, 0.2, 0.1)), 4, seed=seed + 1)
        cline([(x - 10 * s, top + 130 * s), (x - 16 * s, top + 190 * s)], col255((0.3, 0.2, 0.1)), 5, seed=seed + 2)
        cline([(x + 10 * s, top + 130 * s), (x + 16 * s, top + 190 * s)], col255((0.3, 0.2, 0.1)), 5, seed=seed + 3)
    person(150, 1.0, col255((0.72, 0.22, 0.24)), 51)
    person(245, 0.72, col255((0.25, 0.42, 0.65)), 61)
    for x in [95, 290, 455]:
        d.line([(x, 405), (x, 375)], fill=green, width=3)
        for k in range(5):
            a = k * 2 * math.pi / 5
            d.ellipse([x + math.cos(a) * 7 - 5, 372 + math.sin(a) * 7 - 5, x + math.cos(a) * 7 + 5, 372 + math.sin(a) * 7 + 5], fill=col255((0.85, 0.55, 0.15)))
        d.ellipse([x - 4, 368, x + 4, 376], fill=col255((0.75, 0.25, 0.15)))
    text = "МАМА ПАПА Я"
    tf = font(FONT_BOLD, 30)
    tx = 120
    rng = np.random.default_rng(1313)
    for ch in text:
        if ch == ' ':
            tx += 18
            continue
        d.text((tx + rng.normal(0, 2), 465 + rng.normal(0, 3)), ch, font=tf, fill=col255((0.20, 0.30, 0.62)))
        tx += 34
    col = pil_to_arr(im)
    yy, xx = np.mgrid[0:h, 0:w]
    for (cx, cy, ang) in [(35, 30, 0.2), (w - 35, 28, -0.15), (30, h - 32, -0.1), (w - 30, h - 30, 0.18)]:
        dx = xx - cx
        dy = yy - cy
        rx = dx * math.cos(ang) + dy * math.sin(ang)
        ry = -dx * math.sin(ang) + dy * math.cos(ang)
        m = (np.abs(rx) < 38) & (np.abs(ry) < 12)
        col[m] = col[m] * 0.55 + np.array([0.82, 0.74, 0.50]) * 0.45
    col = age_overlay(col, 1301, 0.55, creases=False)
    save_jpg(col, 'child_drawing.jpg', 88, size=384)

def gen_sign(name, w, h, bg, border, lines, seed, icon=None):
    col = np.array(bg) * 0.9
    n = fbm(h, w, seed + 5, (40, 14, 5), (1, 0.6, 0.3))
    col = col + (n[..., None] - 0.5) * 0.10
    im = arr_to_pil(np.clip(col, 0, 1))
    d = ImageDraw.Draw(im)
    d.rectangle([8, 8, w - 9, h - 9], outline=border, width=7)
    for text, size, cx, cy, color in lines:
        d.text((cx, cy), text, font=font(FONT_BOLD, size), fill=color, anchor='mm')
    if icon == 'bolt':
        cx, cy = 50, h // 2
        pts = [(cx + 10, cy - 42), (cx - 15, cy + 2), (cx + 3, cy + 2), (cx - 8, cy + 42), (cx + 20, cy - 8), (cx + 2, cy - 8)]
        d.polygon(pts, fill=col255((0.78, 0.15, 0.10)), outline=col255((0.1, 0.08, 0.06)))
    col = pil_to_arr(im)
    hh, ww = col.shape[:2]
    yy, xx = np.mgrid[0:hh, 0:ww]
    edge = np.minimum.reduce([xx, ww - 1 - xx, yy, hh - 1 - yy]).astype(float)
    chip_n = fbm(hh, ww, seed + 9, (28, 9, 3), (1, 0.6, 0.35))
    chip = (edge < 26) & (chip_n > 0.58)
    chip |= (edge < 8) & (chip_n > 0.42)
    rust = np.array([0.30, 0.18, 0.09]) * (0.7 + 0.5 * chip_n[..., None])
    col[chip] = rust[chip]
    dirt = smoothstep(0.6, 0.85, fbm(hh, ww, seed + 11, (35, 12), (1, 0.6)))
    col = col * (1 - dirt[..., None] * 0.2) + np.array([0.28, 0.22, 0.15]) * (dirt[..., None] * 0.2)
    im = arr_to_pil(np.clip(col, 0, 1))
    d = ImageDraw.Draw(im)
    for sx, sy in [(22, 22), (w - 23, 22), (22, h - 23), (w - 23, h - 23)]:
        d.ellipse([sx - 6, sy - 6, sx + 6, sy + 6], fill=col255((0.25, 0.22, 0.18)), outline=col255((0.12, 0.1, 0.08)), width=2)
    col = pil_to_arr(im)
    save_jpg(col, name + '.jpg', 88, size=(384, 144))

def gen_signs():
    gen_sign('sign_panel', 512, 192, (0.76, 0.66, 0.30), col255((0.10, 0.08, 0.06)),
             [("ЭЛЕКТРОЩИТОК", 40, 280, 98, col255((0.10, 0.08, 0.06)))], 1600, icon='bolt')
    gen_sign('sign_novhod', 512, 192, (0.78, 0.76, 0.68), col255((0.55, 0.12, 0.10)),
             [("НЕ ВХОДИТЬ!", 62, 256, 88, col255((0.55, 0.12, 0.10))),
              ("ПОСТОРОННИМ", 20, 256, 146, col255((0.25, 0.22, 0.18)))], 1610)
    gen_sign('sign_basement', 512, 192, (0.18, 0.28, 0.38), col255((0.75, 0.73, 0.64)),
             [("ПОДВАЛ", 66, 256, 82, col255((0.84, 0.82, 0.72))),
              ("ЖИЛОЙ ДОМ № 14", 20, 256, 146, col255((0.72, 0.70, 0.62)))], 1620)

def gen_paper_sheet(name, seed, header, body_lines, stamp_text):
    w = h = 512
    col = paper_bg(w, h, seed, tint=(0.57, 0.51, 0.39))
    im = arr_to_pil(col)
    d = ImageDraw.Draw(im)
    ink = col255((0.18, 0.20, 0.26))
    fh = font(FONT_MONO, 22)
    fb = font(FONT_MONO, 16)
    d.text((w // 2, 54), header, font=fh, fill=ink, anchor='mm')
    d.line([(60, 76), (452, 76)], fill=ink, width=2)
    y = 104
    rng = np.random.default_rng(seed + 3)
    for line in body_lines:
        if line == '':
            y += 10
            continue
        d.text((62 + rng.normal(0, 1.2), y + rng.normal(0, 1.0)), line, font=fb, fill=ink)
        y += 25
    pts = [(70 + i * 4, 440 + math.sin(i * 0.9) * 8 + i * 0.2) for i in range(38)]
    d.line(pts, fill=col255((0.16, 0.18, 0.35)), width=2)
    d.text((380, 448), "подпись", font=font(FONT_SANS, 12), fill=ink)
    sx, sy, r = 410, 390, 42
    d.ellipse([sx - r, sy - r, sx + r, sy + r], outline=col255((0.35, 0.25, 0.55)), width=3)
    d.ellipse([sx - r + 8, sy - r + 8, sx + r - 8, sy + r - 8], outline=col255((0.35, 0.25, 0.55)), width=1)
    d.text((sx, sy - 8), stamp_text, font=font(FONT_BOLD, 13), fill=col255((0.35, 0.25, 0.55)), anchor='mm')
    d.text((sx, sy + 10), "1987", font=font(FONT_BOLD, 12), fill=col255((0.35, 0.25, 0.55)), anchor='mm')
    col = age_overlay(pil_to_arr(im), seed + 1, 0.6, creases=False)
    save_jpg(col, name + '.jpg', 88, size=256)

def gen_cobweb():
    N = 512
    im = Image.new('RGBA', (N, N), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    rng = np.random.default_rng(1500)
    col = (205, 210, 215, 175)
    spokes = 9
    angles = [math.radians(3 + i * (84 / (spokes - 1))) for i in range(spokes)]
    for a in angles:
        L = 500 * (0.85 + 0.25 * rng.random())
        ex, ey = math.cos(a) * L, math.sin(a) * L
        pts = []
        for t in np.linspace(0, 1, 24):
            sag = math.sin(t * math.pi) * rng.normal(0, 2.0)
            pts.append((ex * t + math.sin(a) * sag, ey * t - math.cos(a) * sag))
        d.line(pts, fill=col, width=2)
    for rad in [55, 95, 140, 190, 245, 305, 370, 440]:
        pts = []
        for a in angles:
            L = rad * (0.95 + 0.1 * rng.random())
            pts.append((math.cos(a) * L, math.sin(a) * L))
        for i in range(len(pts) - 1):
            p0, p1 = pts[i], pts[i + 1]
            mid = ((p0[0] + p1[0]) / 2 * 0.94, (p0[1] + p1[1]) / 2 * 0.94)
            d.line([p0, mid, p1], fill=(200, 205, 210, 135), width=2)
    for _ in range(14):
        a = math.radians(rng.uniform(0, 90))
        r0 = rng.uniform(60, 180)
        r1 = r0 + rng.uniform(60, 240)
        d.line([(math.cos(a) * r0, math.sin(a) * r0), (math.cos(a) * r1, math.sin(a) * r1)],
               fill=(200, 205, 210, 80), width=1)
    im = im.filter(ImageFilter.GaussianBlur(0.6))
    im = im.resize((256, 256), Image.Resampling.LANCZOS)
    im.save(os.path.join(OUT, 'cobweb.png'), optimize=True)

def main():
    gen_concrete_wall()
    gen_concrete_floor()
    gen_brick()
    gen_wood()
    gen_door_paint()
    gen_rust()
    gen_painted_metal()
    gen_fabric()
    gen_burlap()
    gen_linoleum()
    gen_wallpaper()
    gen_puddle()
    gen_poster_teplo()
    gen_poster_clean()
    gen_poster_trud()
    gen_child_drawing()
    gen_signs()
    gen_paper_sheet('paper_a', 1700, 'АКТ ОСМОТРА ПОДВАЛА', [
        'Жилой дом № 14, подъезд 2',
        'Дата осмотра: 12.11.1987 г.',
        '',
        'Состояние стен: сырость,',
        'отслоение штукатурки, плесень.',
        'Трубопровод: следы коррозии.',
        'Освещение: лампа неисправна.',
        'Вентиляция: засорена.',
        '',
        'Заключение: требуется ремонт.',
        'Ответственный: Петрова А. И.'
    ], 'ЖЭК №4')
    gen_paper_sheet('paper_b', 1800, 'ПРАВИЛА ПОЛЬЗОВАНИЯ', [
        '1. Подвал закрывать на замок.',
        '2. Ключи хранить у коменданта.',
        '3. Не загромождать проходы.',
        '4. Электрощиток не открывать.',
        '5. Соблюдать чистоту и порядок.',
        '',
        'Нарушители будут привлечены',
        'к административной ответственности.'
    ], 'ЖЭК №4')
    gen_cobweb()
    print('textures generated in', OUT)

if __name__ == '__main__':
    main()
'''


def generate_textures():
    os.makedirs(TEX_DIR, exist_ok=True)
    if SKIP_TEX:
        print("[tex] reusing", TEX_DIR)
        return
    print("[tex] generating procedural textures...")
    res = subprocess.run(["python3", "-c", TEX_SCRIPT, TEX_DIR], capture_output=True, text=True)
    if res.returncode != 0:
        print(res.stdout)
        print(res.stderr)
        raise RuntimeError("texture generation failed (python3 with PIL+numpy is required)")
    print(res.stdout.strip())


# ----------------------------------------------------------------------------
# Blender helpers
# ----------------------------------------------------------------------------

def g2b(p):
    """glTF/contract (x, y, z) -> Blender (x, -z, y)."""
    return (p[0], -p[2], p[1])


MAT_TILES = {}
MATS = {}
ENV_OBJECTS = []
ENV_COLLECTION = None


def load_image(name, srgb=True):
    path = os.path.join(TEX_DIR, name)
    img = bpy.data.images.load(path, check_existing=True)
    try:
        img.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
    except Exception:
        pass
    return img


def make_textured_material(name, prefix, tile, has_normal=True, has_orm=True, double_sided=True, rough_const=0.8):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    out.location = (500, 0)
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.location = (180, 0)
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    alb = nt.nodes.new('ShaderNodeTexImage')
    alb.location = (-520, 220)
    alb.image = load_image(prefix + '_albedo.jpg', srgb=True)
    nt.links.new(alb.outputs['Color'], bsdf.inputs['Base Color'])
    if has_orm and os.path.exists(os.path.join(TEX_DIR, prefix + '_orm.jpg')):
        orm = nt.nodes.new('ShaderNodeTexImage')
        orm.location = (-520, -60)
        orm.image = load_image(prefix + '_orm.jpg', srgb=False)
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        sep.location = (-180, -60)
        nt.links.new(orm.outputs['Color'], sep.inputs['Color'])
        nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
        nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
    else:
        bsdf.inputs['Roughness'].default_value = rough_const
    if has_normal and os.path.exists(os.path.join(TEX_DIR, prefix + '_normal.jpg')):
        ntex = nt.nodes.new('ShaderNodeTexImage')
        ntex.location = (-520, -340)
        ntex.image = load_image(prefix + '_normal.jpg', srgb=False)
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nmap.location = (-180, -340)
        nmap.inputs['Strength'].default_value = 1.0
        nt.links.new(ntex.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    mat.use_backface_culling = not double_sided
    MAT_TILES[name] = tile
    MATS[name] = mat
    return mat


def make_plane_material(name, image_file, double_sided=True, alpha=False, rough=0.9):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = load_image(image_file, srgb=True)
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = 0.0
    if alpha:
        nt.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
        try:
            mat.blend_method = 'BLEND'
        except Exception:
            pass
        try:
            mat.surface_render_method = 'BLENDED'
        except Exception:
            pass
        try:
            mat.shadow_method = 'HASHED'
        except Exception:
            pass
    mat.use_backface_culling = not double_sided
    MAT_TILES[name] = (1.0, 1.0)
    MATS[name] = mat
    return mat


def srgb(c):
    def f(v):
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return tuple(f(v) for v in c)


def make_simple_material(name, color, rough=0.8, metallic=0.0, alpha=1.0, double_sided=True, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*srgb(color), 1.0)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Alpha'].default_value = alpha
    if emission is not None:
        bsdf.inputs['Emission Color'].default_value = (*srgb(emission), 1.0)
        bsdf.inputs['Emission Strength'].default_value = emission_strength
    if alpha < 1.0:
        try:
            mat.blend_method = 'BLEND'
        except Exception:
            pass
        try:
            mat.surface_render_method = 'BLENDED'
        except Exception:
            pass
    mat.use_backface_culling = not double_sided
    MAT_TILES[name] = (1.0, 1.0)
    MATS[name] = mat
    return mat


def build_materials():
    make_textured_material('Concrete_Wall', 'concrete_wall', (2.4, 2.4))
    make_textured_material('Concrete_Floor', 'concrete_floor', (2.2, 2.2))
    make_textured_material('Brick', 'brick', (1.0, 0.616))
    make_textured_material('Wood_Dark', 'wood_dark', (1.2, 1.2))
    make_textured_material('Door_Paint', 'door_paint', (1.1, 1.1))
    make_textured_material('Rust_Metal', 'rust_metal', (1.0, 1.0))
    make_textured_material('Painted_Metal', 'painted_metal', (0.8, 0.8))
    make_textured_material('Fabric', 'fabric', (0.6, 0.6))
    make_textured_material('Burlap', 'burlap', (0.45, 0.45), has_orm=False, rough_const=0.95)
    make_textured_material('Linoleum', 'linoleum', (0.75, 0.75))
    make_textured_material('Wallpaper', 'wallpaper', (0.75, 0.75), has_normal=False, has_orm=False, rough_const=0.88)
    make_textured_material('Puddle', 'puddle', (1.2, 1.2), has_orm=False, rough_const=0.12)

    for name, fname in [
        ('Poster_Teplo', 'poster_teplo.jpg'),
        ('Poster_Clean', 'poster_clean.jpg'),
        ('Poster_Trud', 'poster_trud.jpg'),
        ('Child_Drawing', 'child_drawing.jpg'),
        ('Sign_Panel', 'sign_panel.jpg'),
        ('Sign_Novhod', 'sign_novhod.jpg'),
        ('Sign_Basement', 'sign_basement.jpg'),
        ('Paper_A', 'paper_a.jpg'),
        ('Paper_B', 'paper_b.jpg'),
    ]:
        make_plane_material(name, fname, double_sided=True, rough=0.92)

    make_plane_material('Cobweb', 'cobweb.png', double_sided=True, alpha=True, rough=0.95)

    make_simple_material('Rubber_Dark', (0.12, 0.115, 0.11), rough=0.72)
    make_simple_material('Metal_Dark', (0.34, 0.32, 0.29), rough=0.55, metallic=0.7)
    make_simple_material('Valve_Red', (0.62, 0.20, 0.16), rough=0.55, metallic=0.35)
    make_simple_material('Paper_Plain', (0.66, 0.59, 0.45), rough=0.93)
    make_simple_material('Cardboard', (0.42, 0.31, 0.19), rough=0.93)
    make_simple_material('Linen', (0.68, 0.63, 0.52), rough=0.95)
    make_simple_material('Jar_Glass', (0.42, 0.55, 0.44), rough=0.08, alpha=0.42, double_sided=True)
    make_simple_material('Jar_Amber', (0.60, 0.40, 0.20), rough=0.10, alpha=0.52, double_sided=True)
    make_simple_material('Jar_Content_Green', (0.36, 0.40, 0.22), rough=0.85)
    make_simple_material('Jar_Content_Brown', (0.42, 0.28, 0.16), rough=0.88)
    make_simple_material('Jar_Content_Red', (0.52, 0.20, 0.16), rough=0.85)
    make_simple_material('Lamp_Emissive', (1.0, 0.92, 0.78), rough=0.25,
                         emission=(1.0, 0.74, 0.44), emission_strength=4.5)
    make_simple_material('Shade_Enamel', (0.25, 0.35, 0.28), rough=0.36, metallic=0.15)


# ----------------------------------------------------------------------------
# Mesh builder (contract/glTF coordinates, converted to Blender on add)
# ----------------------------------------------------------------------------

class MB:
    def __init__(self, origin=(0.0, 0.0, 0.0)):
        self.origin = origin
        self.origin_b = g2b(origin)
        self.verts = []
        self.wverts = []
        self.faces = []
        self.uvs = []
        self.mats = []
        self.smooth = []
        self.mat_slots = []

    def _slot(self, mat):
        if mat not in self.mat_slots:
            self.mat_slots.append(mat)
        return self.mat_slots.index(mat)

    def _add_w(self, wp):
        """Add a vertex given in Blender world coordinates."""
        self.wverts.append((wp[0], wp[1], wp[2]))
        self.verts.append((wp[0] - self.origin_b[0], wp[1] - self.origin_b[1], wp[2] - self.origin_b[2]))
        return len(self.verts) - 1

    def _add_g(self, gp):
        """Add a vertex given in contract/glTF world coordinates."""
        return self._add_w(g2b(gp))

    def _face(self, vids, uvs, mat, smooth=False):
        self.faces.append(tuple(vids))
        self.uvs.append(list(uvs))
        self.mats.append(self._slot(mat))
        self.smooth.append(smooth)

    def _uv_vi(self, vi, mat, naxis):
        wx, wy, wz = self.wverts[vi]
        tu, tv = MAT_TILES.get(mat.name, (1.0, 1.0))
        if naxis == 2:
            return (wx / tu, wy / tv)
        if naxis == 0:
            return (wy / tu, wz / tv)
        return (wx / tu, wz / tv)

    def _uv_w(self, wp, mat, naxis):
        tu, tv = MAT_TILES.get(mat.name, (1.0, 1.0))
        if naxis == 2:
            return (wp[0] / tu, wp[1] / tv)
        if naxis == 0:
            return (wp[1] / tu, wp[2] / tv)
        return (wp[0] / tu, wp[2] / tv)

    def box(self, center, size, mat, rot_y=0.0, face_mats=None):
        """Box in contract coordinates. size=(sx, sy_up, sz)."""
        bc = Vector(g2b(center))
        sx, sy, sz = size
        dx, dy, dz = sx, sz, sy
        c, s = math.cos(rot_y), math.sin(rot_y)
        hx, hy, hz = dx / 2.0, dy / 2.0, dz / 2.0
        signs = [(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
                 (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]
        wpts = []
        for ax, ay, az in signs:
            lx, ly, lz = ax * hx, ay * hy, az * hz
            wx = lx * c - ly * s + bc.x
            wy = lx * s + ly * c + bc.y
            wz = lz + bc.z
            wpts.append((wx, wy, wz))
        vids = [self._add_w(p) for p in wpts]
        face_defs = [
            ((0, 3, 2, 1), 2, 'bottom'),
            ((4, 5, 6, 7), 2, 'top'),
            ((0, 1, 5, 4), 1, 'front'),
            ((1, 2, 6, 5), 0, 'right'),
            ((2, 3, 7, 6), 1, 'back'),
            ((3, 0, 4, 7), 0, 'left'),
        ]
        for idxs, naxis, fname in face_defs:
            m = mat
            if face_mats and fname in face_mats:
                m = face_mats[fname]
            uvs = [self._uv_w(wpts[i], m, naxis) for i in idxs]
            self._face([vids[i] for i in idxs], uvs, m, smooth=False)

    def cyl(self, center, radius, height, mat, axis='y', segs=16, r_top=None, smooth=True, caps=True):
        """Cylinder in contract coords. axis: 'y' (vertical), 'x', or 'z'."""
        bc = Vector(g2b(center))
        r_top = radius if r_top is None else r_top
        if axis == 'y':
            ax, u, v = Vector((0, 0, 1)), Vector((1, 0, 0)), Vector((0, 1, 0))
            naxis = 2
        elif axis == 'x':
            ax, u, v = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
            naxis = 0
        else:
            ax, u, v = Vector((0, -1, 0)), Vector((1, 0, 0)), Vector((0, 0, 1))
            naxis = 1
        tu, tv = MAT_TILES.get(mat.name, (1.0, 1.0))
        ring0, ring1 = [], []
        for i in range(segs):
            a = 2.0 * math.pi * i / segs
            off = u * math.cos(a) + v * math.sin(a)
            p0 = bc - ax * (height / 2.0) + off * radius
            p1 = bc + ax * (height / 2.0) + off * r_top
            ring0.append(self._add_w((p0.x, p0.y, p0.z)))
            ring1.append(self._add_w((p1.x, p1.y, p1.z)))
        circ = 2.0 * math.pi * radius
        for i in range(segs):
            j = (i + 1) % segs
            u0 = circ * (i / segs) / tu
            u1 = circ * ((i + 1) / segs) / tu
            uvs = [(u0, -height / 2.0 / tv), (u1, -height / 2.0 / tv),
                   (u1, height / 2.0 / tv), (u0, height / 2.0 / tv)]
            self._face([ring0[i], ring0[j], ring1[j], ring1[i]], uvs, mat, smooth=smooth)
        if caps:
            c0 = bc - ax * (height / 2.0)
            c1 = bc + ax * (height / 2.0)
            i0 = self._add_w((c0.x, c0.y, c0.z))
            i1 = self._add_w((c1.x, c1.y, c1.z))
            for i in range(segs):
                j = (i + 1) % segs
                self._face([i0, ring0[j], ring0[i]],
                           [self._uv_vi(i0, mat, naxis), self._uv_vi(ring0[j], mat, naxis), self._uv_vi(ring0[i], mat, naxis)],
                           mat, smooth=False)
                self._face([i1, ring1[i], ring1[j]],
                           [self._uv_vi(i1, mat, naxis), self._uv_vi(ring1[i], mat, naxis), self._uv_vi(ring1[j], mat, naxis)],
                           mat, smooth=False)

    def sphere(self, center, radius, mat, segs=16, rings=10, scale=(1.0, 1.0, 1.0)):
        """UV sphere. center in contract coords; scale=(sx, sy_up, sz)."""
        bc = Vector(g2b(center))
        sx, sy, sz = scale
        bx_s, by_s, bz_s = sx, sz, sy
        south = self._add_w((bc.x, bc.y, bc.z - radius * bz_s))
        north = self._add_w((bc.x, bc.y, bc.z + radius * bz_s))
        rows = []
        for j in range(1, rings):
            phi = -math.pi / 2.0 + math.pi * j / rings
            cp, sp = math.cos(phi), math.sin(phi)
            row = []
            for i in range(segs):
                th = 2.0 * math.pi * i / segs
                wp = (bc.x + cp * math.cos(th) * radius * bx_s,
                      bc.y + cp * math.sin(th) * radius * by_s,
                      bc.z + sp * radius * bz_s)
                row.append(self._add_w(wp))
            rows.append(row)
        tu, tv = MAT_TILES.get(mat.name, (1.0, 1.0))
        circ = 2.0 * math.pi * radius
        vstep = math.pi * radius / rings / tv
        uvs_mid = [[(circ * (i / segs) / tu, circ * (i / segs) / tu) for i in range(segs)]]
        # south fan
        row0 = rows[0]
        for i in range(segs):
            i2 = (i + 1) % segs
            u0 = circ * (i / segs) / tu
            u1 = circ * ((i + 1) / segs) / tu
            self._face([south, row0[i2], row0[i]],
                       [((u0 + u1) / 2.0, 0.0), (u1, vstep), (u0, vstep)], mat, smooth=True)
        # middle bands
        for j in range(len(rows) - 1):
            r0, r1 = rows[j], rows[j + 1]
            v0 = vstep * (j + 1)
            v1 = vstep * (j + 2)
            for i in range(segs):
                i2 = (i + 1) % segs
                u0 = circ * (i / segs) / tu
                u1 = circ * ((i + 1) / segs) / tu
                self._face([r0[i], r0[i2], r1[i2], r1[i]],
                           [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], mat, smooth=True)
        # north fan
        rowL = rows[-1]
        vL = vstep * (rings - 1)
        for i in range(segs):
            i2 = (i + 1) % segs
            u0 = circ * (i / segs) / tu
            u1 = circ * ((i + 1) / segs) / tu
            self._face([north, rowL[i], rowL[i2]],
                       [((u0 + u1) / 2.0, vstep * rings), (u0, vL), (u1, vL)], mat, smooth=True)

    def tube(self, points, radius, mat, segs=8, caps=True, smooth=True):
        pts = [Vector(g2b(p)) for p in points]
        n = len(pts)
        if n < 2:
            return
        tangents = []
        for i in range(n):
            if i == 0:
                t = pts[1] - pts[0]
            elif i == n - 1:
                t = pts[-1] - pts[-2]
            else:
                t = pts[i + 1] - pts[i - 1]
            if t.length < 1e-8:
                t = Vector((0, 0, 1))
            tangents.append(t.normalized())
        t0 = tangents[0]
        ref = Vector((0, 0, 1)) if abs(t0.z) < 0.9 else Vector((1, 0, 0))
        nrm = (ref - t0 * ref.dot(t0)).normalized()
        frames = []
        for i, t in enumerate(tangents):
            if i > 0:
                nrm = nrm - t * nrm.dot(t)
                if nrm.length < 1e-6:
                    ref = Vector((1, 0, 0)) if abs(t.x) < 0.9 else Vector((0, 1, 0))
                    nrm = ref - t * ref.dot(t)
                nrm.normalize()
            b = t.cross(nrm).normalized()
            frames.append((nrm.copy(), b.copy()))
        rows = []
        for p, (u, v) in zip(pts, frames):
            row = []
            for k in range(segs):
                a = 2.0 * math.pi * k / segs
                wp = p + (u * math.cos(a) + v * math.sin(a)) * radius
                row.append(self._add_w((wp.x, wp.y, wp.z)))
            rows.append(row)
        tu, tv = MAT_TILES.get(mat.name, (1.0, 1.0))
        circ = 2.0 * math.pi * radius
        cum = [0.0]
        for i in range(1, n):
            cum.append(cum[-1] + (pts[i] - pts[i - 1]).length)
        for i in range(n - 1):
            for k in range(segs):
                k2 = (k + 1) % segs
                a, b, c, d = rows[i][k], rows[i][k2], rows[i + 1][k2], rows[i + 1][k]
                u0 = circ * (k / segs) / tu
                u1 = circ * ((k + 1) / segs) / tu
                v0 = cum[i] / tv
                v1 = cum[i + 1] / tv
                self._face([a, b, c, d], [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], mat, smooth=smooth)
        if caps:
            for end_idx, flip in [(0, False), (n - 1, True)]:
                center = pts[end_idx]
                cv = self._add_w((center.x, center.y, center.z))
                row = rows[end_idx]
                for k in range(segs):
                    k2 = (k + 1) % segs
                    tri = [cv, row[k2], row[k]] if not flip else [cv, row[k], row[k2]]
                    self._face(tri, [self._uv_vi(v, mat, 2) for v in tri], mat, smooth=False)

    def lathe(self, axis_xz, profile, mat, segs=24, smooth=True, caps=False):
        """Surface of revolution around a vertical axis at contract (x, z) = axis_xz.
        profile = [(r, y_contract), ...] ordered top-to-bottom for outward normals."""
        ax, az = axis_xz
        rows = []
        for r, y in profile:
            row = []
            for k in range(segs):
                a = 2.0 * math.pi * k / segs
                gx = ax + r * math.cos(a)
                gz = az + r * math.sin(a)
                row.append(self._add_w((gx, -gz, y)))
            rows.append(row)
        tu, tv = MAT_TILES.get(mat.name, (1.0, 1.0))
        cum = [0.0]
        for i in range(1, len(profile)):
            dr = profile[i][0] - profile[i - 1][0]
            dy = profile[i][1] - profile[i - 1][1]
            cum.append(cum[-1] + math.hypot(dr, dy))
        for i in range(len(profile) - 1):
            r_avg = (profile[i][0] + profile[i + 1][0]) * 0.5
            circ = 2.0 * math.pi * r_avg
            for k in range(segs):
                k2 = (k + 1) % segs
                a, b, c, d = rows[i][k], rows[i][k2], rows[i + 1][k2], rows[i + 1][k]
                u0 = circ * (k / segs) / tu
                u1 = circ * ((k + 1) / segs) / tu
                v0 = cum[i] / tv
                v1 = cum[i + 1] / tv
                self._face([a, b, c, d], [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], mat, smooth=smooth)
        if caps:
            for idx in [0, len(profile) - 1]:
                r, y = profile[idx]
                if r < 1e-5:
                    continue
                center = self._add_w((ax, -az, y))
                row = rows[idx]
                for k in range(segs):
                    k2 = (k + 1) % segs
                    self._face([center, row[k], row[k2]],
                               [self._uv_vi(center, mat, 2), self._uv_vi(row[k], mat, 2), self._uv_vi(row[k2], mat, 2)],
                               mat, smooth=False)

    def plane_grid(self, center, width, height, facing, mat, uv=(0.0, 0.0, 1.0, 1.0),
                   rot=0.0, grid=(4, 5), bend=0.0, jitter_edge=0.0, seed=0):
        c = Vector(center)
        dirs = {
            '+Z': (Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))),
            '-Z': (Vector((-1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, -1))),
            '+X': (Vector((0, 0, -1)), Vector((0, 1, 0)), Vector((1, 0, 0))),
            '-X': (Vector((0, 0, 1)), Vector((0, 1, 0)), Vector((-1, 0, 0))),
            '+Y': (Vector((1, 0, 0)), Vector((0, 0, -1)), Vector((0, 1, 0))),
            '-Y': (Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, -1, 0))),
        }
        r, u, n = dirs[facing]
        cr, sr = math.cos(rot), math.sin(rot)
        r2 = r * cr + u * sr
        u2 = -r * sr + u * cr
        nx, ny = grid
        rng = random.Random(seed)
        vids = {}
        for j in range(ny + 1):
            for i in range(nx + 1):
                s = i / nx
                t = j / ny
                if jitter_edge > 0.0 and (i == 0 or i == nx or j == 0 or j == ny):
                    if i == 0:
                        s += rng.random() * jitter_edge / width
                    if i == nx:
                        s -= rng.random() * jitter_edge / width
                    if j == 0:
                        t += rng.random() * jitter_edge / height
                    if j == ny:
                        t -= rng.random() * jitter_edge / height
                a = (s - 0.5) * width
                b = (t - 0.5) * height
                pos = c + r2 * a + u2 * b
                if bend != 0.0:
                    pos = pos + n * (bend * math.sin(s * math.pi) * math.sin(t * math.pi) +
                                     bend * 0.4 * math.sin(s * math.pi * 2.0 + t * 3.0))
                vids[(i, j)] = self._add_g((pos.x, pos.y, pos.z))
        u0, v0, u1, v1 = uv
        for j in range(ny):
            for i in range(nx):
                a = vids[(i, j)]
                b = vids[(i + 1, j)]
                c2 = vids[(i + 1, j + 1)]
                d = vids[(i, j + 1)]
                s0, s1 = i / nx, (i + 1) / nx
                t0, t1 = j / ny, (j + 1) / ny
                uvs = [
                    (u0 + (u1 - u0) * s0, v0 + (v1 - v0) * t0),
                    (u0 + (u1 - u0) * s1, v0 + (v1 - v0) * t0),
                    (u0 + (u1 - u0) * s1, v0 + (v1 - v0) * t1),
                    (u0 + (u1 - u0) * s0, v0 + (v1 - v0) * t1),
                ]
                self._face([a, b, c2, d], uvs, mat, smooth=False)

    def blob(self, center_xz, rx, rz, mat, y=0.004, seed=0, segs=28):
        cx, cz = center_xz
        rng = random.Random(seed)
        phases = [rng.random() * math.tau for _ in range(3)]
        ring = []
        for i in range(segs):
            a = math.tau * i / segs
            rad = 1.0 + 0.18 * math.sin(a * 2 + phases[0]) + 0.10 * math.sin(a * 3 + phases[1]) + 0.06 * math.sin(a * 5 + phases[2])
            gx = cx + math.cos(a) * rx * rad
            gz = cz + math.sin(a) * rz * rad
            ring.append(self._add_w((gx, -gz, y)))
        cidx = self._add_w((cx, -cz, y))
        for i in range(segs):
            j = (i + 1) % segs
            self._face([cidx, ring[j], ring[i]],
                       [self._uv_vi(cidx, mat, 2), self._uv_vi(ring[j], mat, 2), self._uv_vi(ring[i], mat, 2)],
                       mat, smooth=False)

    def curved_rocker(self, x0, x1, z_center, width_z, y_base, curve_h, thickness, mat, segs=12):
        """Curved plank along X (cradle rocker)."""
        rows = []
        for i in range(segs + 1):
            t = i / segs
            x = x0 + (x1 - x0) * t
            u = (x - (x0 + x1) / 2.0) / ((x1 - x0) / 2.0)
            yb = y_base + curve_h * (u * u)
            z0, z1 = z_center - width_z / 2.0, z_center + width_z / 2.0
            # 4 corners in contract -> blender
            p_bl0 = g2b((x, yb, z0))
            p_br0 = g2b((x, yb, z1))
            p_tr0 = g2b((x, yb + thickness, z1))
            p_tl0 = g2b((x, yb + thickness, z0))
            rows.append([self._add_w(p_bl0), self._add_w(p_br0), self._add_w(p_tr0), self._add_w(p_tl0)])
        for i in range(segs):
            a, b = rows[i], rows[i + 1]
            # bottom, top, side +z, side -z
            self._face([a[0], b[0], b[1], a[1]], [self._uv_vi(v, mat, 2) for v in [a[0], b[0], b[1], a[1]]], mat)
            self._face([a[3], a[2], b[2], b[3]], [self._uv_vi(v, mat, 2) for v in [a[3], a[2], b[2], b[3]]], mat)
            self._face([a[1], b[1], b[2], a[2]], [self._uv_vi(v, mat, 0) for v in [a[1], b[1], b[2], a[2]]], mat)
            self._face([a[0], a[3], b[3], b[0]], [self._uv_vi(v, mat, 0) for v in [a[0], a[3], b[3], b[0]]], mat)
        # end caps
        self._face(rows[0], [self._uv_vi(v, mat, 0) for v in rows[0]], mat)
        self._face(list(reversed(rows[-1])), [self._uv_vi(v, mat, 0) for v in reversed(rows[-1])], mat)


KEEP_NODES = {
    'Floor', 'Ceiling', 'Wall_Back', 'Wall_Front', 'Wall_Left', 'Wall_Right',
    'Table_Top', 'Cradle', 'Door', 'Lamp_Bulb', 'Lamp_Cord', 'Papers',
}


def merge_static_props():
    """Join all static props outside the contract nodes into one node at origin."""
    global ENV_OBJECTS
    keep = [o for o in ENV_OBJECTS if o.name in KEEP_NODES]
    merge = [o for o in ENV_OBJECTS if o.name not in KEEP_NODES]
    if not merge:
        return
    bpy.ops.object.select_all(action='DESELECT')
    for o in merge:
        o.select_set(True)
    bpy.context.view_layer.objects.active = merge[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    merged = bpy.context.view_layer.objects.active
    merged.name = 'Static_Props'
    merged.data.name = 'Static_Props_mesh'
    merged.location = (0.0, 0.0, 0.0)
    ENV_OBJECTS = keep + [merged]
    bpy.ops.object.select_all(action='DESELECT')


def finish(mb, name, bevel=0.0, recalc=True, bevel_segments=2):
    mesh = bpy.data.meshes.new(name + "_mesh")
    mesh.from_pydata(mb.verts, [], mb.faces)
    mesh.update()
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for i, poly in enumerate(mesh.polygons):
        poly.material_index = mb.mats[i]
        poly.use_smooth = mb.smooth[i]
        for li, uv in zip(poly.loop_indices, mb.uvs[i]):
            uv_layer.data[li].uv = uv
    for m in mb.mat_slots:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = g2b(mb.origin)
    ENV_COLLECTION.objects.link(obj)
    if recalc:
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
    if bevel > 0.0:
        mod = obj.modifiers.new("Bevel", 'BEVEL')
        mod.width = bevel
        mod.segments = bevel_segments
        mod.limit_method = 'ANGLE'
        mod.angle_limit = math.radians(40)
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        obj.select_set(False)
    ENV_OBJECTS.append(obj)
    return obj


def rot_pt(center, pivot, ang):
    """Rotate contract (x,z) around pivot in horizontal plane."""
    dx = center[0] - pivot[0]
    dz = center[2] - pivot[2]
    c, s = math.cos(ang), math.sin(ang)
    return (pivot[0] + dx * c + dz * s, center[1], pivot[2] - dx * s + dz * c)


# ----------------------------------------------------------------------------
# Scene pieces
# ----------------------------------------------------------------------------

def build_shell():
    m_con = MATS['Concrete_Wall']
    m_floor = MATS['Concrete_Floor']
    m_brick = MATS['Brick']
    m_dark = MATS['Metal_Dark']

    # Floor
    mb = MB((0, 0, 0))
    mb.box((0, -0.125, 0), (9.0, 0.25, 7.6), m_floor)
    finish(mb, 'Floor')

    # Ceiling
    mb = MB((0, 2.8, 0))
    mb.box((0, 2.9, 0), (9.0, 0.2, 7.6), m_con)
    finish(mb, 'Ceiling')

    # Back wall with door opening (opening x 2.03..2.98, height 2.05)
    mb = MB((0, 0, -3.8))
    zc = -3.95
    # lower brick band (0..1.02)
    mb.box((-1.235, 0.51, zc), (6.53, 1.02, 0.30), m_brick)
    mb.box((3.74, 0.51, zc), (1.52, 1.02, 0.30), m_brick)
    # upper concrete (1.02..2.8)
    mb.box((-1.235, 1.91, zc), (6.53, 1.78, 0.30), m_con)
    mb.box((3.74, 1.91, zc), (1.52, 1.78, 0.30), m_con)
    # lintel above opening (2.05..2.8)
    mb.box((2.505, 2.425, zc), (0.95, 0.75, 0.30), m_con)
    finish(mb, 'Wall_Back')

    # Left wall
    mb = MB((-4.5, 0, 0))
    mb.box((-4.625, 1.4, 0), (0.25, 2.8, 8.2), m_con)
    finish(mb, 'Wall_Left')

    # Right wall
    mb = MB((4.5, 0, 0))
    mb.box((4.625, 1.4, 0), (0.25, 2.8, 8.2), m_con)
    finish(mb, 'Wall_Right')

    # Front wall
    mb = MB((0, 0, 3.8))
    mb.box((0, 1.4, 3.95), (9.0, 2.8, 0.30), m_con)
    finish(mb, 'Wall_Front')

    # Dark corridor behind the door
    mb = MB((2.5, 0, -4.1))
    mb.box((2.5, -0.05, -4.75), (1.8, 0.10, 1.4), m_con)
    mb.box((2.5, 2.50, -4.75), (1.8, 0.10, 1.4), m_con)
    mb.box((1.70, 1.225, -4.75), (0.10, 2.45, 1.4), m_brick)
    mb.box((3.30, 1.225, -4.75), (0.10, 2.45, 1.4), m_brick)
    mb.box((2.5, 1.225, -5.45), (1.8, 2.45, 0.10), m_con)
    # old doorway step
    mb.box((2.5, 0.02, -4.2), (0.95, 0.04, 0.30), m_dark)
    finish(mb, 'Corridor')

    # Static door frame + casing + threshold
    mb = MB((2.5, 0, -3.8))
    m_paint = MATS['Door_Paint']
    # inner jambs
    mb.box((2.05, 1.025, -3.94), (0.04, 2.05, 0.30), m_paint)
    mb.box((2.96, 1.025, -3.94), (0.04, 2.05, 0.30), m_paint)
    mb.box((2.505, 2.03, -3.94), (0.95, 0.04, 0.30), m_paint)
    # room-side casing
    mb.box((2.015, 1.07, -3.777), (0.11, 2.14, 0.045), m_paint)
    mb.box((2.995, 1.07, -3.777), (0.11, 2.14, 0.045), m_paint)
    mb.box((2.505, 2.105, -3.777), (1.09, 0.11, 0.045), m_paint)
    # threshold
    mb.box((2.505, 0.007, -3.80), (0.95, 0.014, 0.09), MATS['Rust_Metal'])
    finish(mb, 'Door_Frame', bevel=0.006, bevel_segments=2)

    # Door leaf with origin on hinge (2.08, 0, -3.78)
    mb = MB((2.08, 0, -3.78))
    leaf_w = 0.85
    leaf_h = 2.0
    leaf_cx = 2.08 + leaf_w / 2.0
    leaf_z = -3.80
    mb.box((leaf_cx, leaf_h / 2.0, leaf_z), (leaf_w, leaf_h, 0.045), m_paint)
    # raised stiles and rails on room side
    fz = -3.771
    fd = 0.012
    mb.box((2.08 + 0.055, 1.0, fz), (0.09, leaf_h, fd), m_paint)
    mb.box((2.08 + leaf_w - 0.055, 1.0, fz), (0.09, leaf_h, fd), m_paint)
    mb.box((leaf_cx, 1.94, fz), (leaf_w, 0.12, fd), m_paint)
    mb.box((leaf_cx, 0.95, fz), (leaf_w, 0.14, fd), m_paint)
    mb.box((leaf_cx, 0.10, fz), (leaf_w, 0.20, fd), m_paint)
    # sign on the upper panel (part of Door so it rotates with it)
    mb.plane_grid((leaf_cx, 1.48, -3.765), 0.40, 0.15, '+Z', MATS['Sign_Novhod'], grid=(1, 1))
    # hinges
    for hy in (0.35, 1.65):
        mb.cyl((2.08, hy, -3.78), 0.018, 0.11, MATS['Rust_Metal'], axis='y', segs=16)
    # knob + rose + keyhole plate
    mb.cyl((2.08 + leaf_w - 0.07, 1.02, -3.762), 0.030, 0.012, MATS['Rust_Metal'], axis='z', segs=20)
    mb.sphere((2.08 + leaf_w - 0.07, 1.02, -3.735), 0.033, MATS['Metal_Dark'], segs=20, rings=12)
    mb.box((2.08 + leaf_w - 0.07, 0.93, -3.768), (0.035, 0.06, 0.008), MATS['Metal_Dark'])
    finish(mb, 'Door', bevel=0.005, bevel_segments=2)


def build_table():
    m_wood = MATS['Wood_Dark']
    m_lino = MATS['Linoleum']
    # Table top: top surface y = 0.84, center (0, -, -0.35), 0.95 x 1.55
    mb = MB((0, 0.84, -0.35))
    mb.box((0, 0.8075, -0.35), (0.95, 0.055, 1.55), m_wood)
    mb.box((0, 0.8375, -0.35), (0.94, 0.005, 1.54), m_lino)
    finish(mb, 'Table_Top', bevel=0.006, bevel_segments=2)

    # Frame, legs, apron, stretcher
    mb = MB((0, 0, -0.35))
    for sx in (-0.39, 0.39):
        for sz in (-1.01, 0.31):
            mb.box((sx, 0.39, sz), (0.075, 0.78, 0.075), m_wood)
    for sx in (-0.39, 0.39):
        mb.box((sx, 0.74, -0.35), (0.04, 0.08, 1.32), m_wood)
    for sz in (-1.01, 0.31):
        mb.box((0, 0.74, sz), (0.78, 0.08, 0.04), m_wood)
    mb.box((0, 0.16, -0.35), (0.05, 0.05, 1.25), m_wood)
    # cardboard box under the table, toward the back
    mb.box((-0.18, 0.17, -0.92), (0.30, 0.34, 0.28), MATS['Cardboard'], rot_y=0.22)
    finish(mb, 'Table_Frame', bevel=0.008, bevel_segments=2)


def build_cradle():
    m_wood = MATS['Wood_Dark']
    m_fab = MATS['Fabric']
    m_linen = MATS['Linen']
    cx, cz = -2.9, -2.4
    mb = MB((cx, 0, cz))
    # rockers along X at z = +-0.24
    for dz in (-0.24, 0.24):
        mb.curved_rocker(cx - 0.46, cx + 0.46, cz + dz, 0.05, 0.015, 0.10, 0.055, m_wood, segs=18)
    # legs
    for dx in (-0.32, 0.32):
        for dz in (-0.24, 0.24):
            u = dx / 0.46
            y0 = 0.015 + 0.10 * (u * u) + 0.05
            leg_h = 0.365 - y0
            mb.box((cx + dx, y0 + leg_h / 2.0, cz + dz), (0.05, leg_h, 0.05), m_wood)
    # box body: outer 0.86 x 0.60, from y=0.36 to 0.74
    wall_t = 0.035
    mb.box((cx, 0.375, cz), (0.86, 0.03, 0.60), m_wood)
    mb.box((cx, 0.55, cz - 0.30 + wall_t / 2.0), (0.86, 0.38, wall_t), m_wood)
    mb.box((cx, 0.55, cz + 0.30 - wall_t / 2.0), (0.86, 0.38, wall_t), m_wood)
    mb.box((cx - 0.43 + wall_t / 2.0, 0.55, cz), (wall_t, 0.38, 0.60 - 2 * wall_t), m_wood)
    mb.box((cx + 0.43 - wall_t / 2.0, 0.55, cz), (wall_t, 0.38, 0.60 - 2 * wall_t), m_wood)
    # top rim caps
    for dz in (-0.30 + wall_t / 2.0, 0.30 - wall_t / 2.0):
        mb.box((cx, 0.748, cz + dz), (0.90, 0.028, 0.055), m_wood)
    for dx in (-0.43 + wall_t / 2.0, 0.43 - wall_t / 2.0):
        mb.box((cx + dx, 0.748, cz), (0.055, 0.028, 0.55), m_wood)
    # mattress (top y = 0.62)
    mb.box((cx, 0.54, cz), (0.78, 0.16, 0.53), m_fab)
    # pillow near head end
    mb.box((cx - 0.24, 0.665, cz), (0.24, 0.09, 0.34), m_linen)
    # blanket: grid over foot part + hanging over +z side (toward room)
    nx, nz = 10, 16
    grid = {}
    for j in range(nz + 1):
        t = j / nz
        for i in range(nx + 1):
            s = i / nx
            gx = cx - 0.07 + s * 0.43
            if t < 0.70:
                q = t / 0.70
                gz = cz - 0.26 + q * 0.52
                gy = 0.635 + 0.010 * math.sin(s * 9.0 + q * 8.0)
            else:
                q = (t - 0.70) / 0.30
                gz = cz + 0.26 + 0.03 * q + 0.012 * math.sin(s * 14.0)
                gy = 0.635 - 0.20 * q + 0.018 * math.sin(s * 15.0 + q * 2.0)
            grid[(i, j)] = mb._add_g((gx, gy, gz))
    tu, tv = MAT_TILES.get('Fabric', (0.6, 0.6))
    for j in range(nz):
        for i in range(nx):
            a = grid[(i, j)]
            b = grid[(i + 1, j)]
            c = grid[(i + 1, j + 1)]
            d = grid[(i, j + 1)]
            def uv_vi(vi):
                wx, wy, wz = mb.wverts[vi]
                return (wx / tu, wy / tv)
            mb._face([a, b, c, d], [uv_vi(a), uv_vi(b), uv_vi(c), uv_vi(d)], m_fab, smooth=True)
    # folded edge of the blanket
    mb.cyl((cx - 0.06, 0.642, cz + 0.005), 0.017, 0.53, m_fab, axis='z', segs=18)
    finish(mb, 'Cradle', bevel=0.008, bevel_segments=2)


def add_jar(mb, x, y_bottom, z, r, h, glass_mat, content_mat, lid_mat, label=True, segs=16):
    yc = y_bottom + h / 2.0
    # content
    mb.cyl((x, y_bottom + h * 0.46, z), r * 0.78, h * 0.80, content_mat, axis='y', segs=segs)
    # glass body
    mb.cyl((x, yc, z), r, h, glass_mat, axis='y', segs=segs)
    # shoulder/neck
    mb.cyl((x, y_bottom + h + 0.012, z), r * 0.62, 0.03, glass_mat, axis='y', segs=segs)
    # lid
    mb.cyl((x, y_bottom + h + 0.034, z), r * 0.66, 0.024, lid_mat, axis='y', segs=segs)
    if label:
        mb.cyl((x, y_bottom + h * 0.45, z), r * 1.015, h * 0.38, MATS['Paper_Plain'], axis='y', segs=segs, caps=False, smooth=True)


def add_can(mb, x, y_bottom, z, r=0.043, h=0.12, mat=None, segs=12):
    mat = mat or MATS['Rust_Metal']
    mb.cyl((x, y_bottom + h / 2.0, z), r, h, mat, axis='y', segs=segs)
    mb.cyl((x, y_bottom + h / 2.0, z), r * 1.04, h * 0.55, MATS['Paper_Plain'], axis='y', segs=segs, caps=False, smooth=True)


def add_crate(mb, center_bottom, size, mat, rot_y=0.0):
    """Wooden crate with battens; center_bottom contract, size=(sx, height, sz)."""
    cx, cy, cz = center_bottom
    sx, h, sz = size
    pivot = (cx, 0, cz)
    def rbox(local_x, local_y, local_z, lsize, m):
        c = rot_pt((cx + local_x, cy + local_y, cz + local_z), pivot, rot_y)
        mb.box(c, lsize, m, rot_y=rot_y)
    # body slightly inset
    rbox(0, h / 2.0, 0, (sx - 0.02, h - 0.02, sz - 0.02), mat)
    # corner posts
    for dx in (-1, 1):
        for dz in (-1, 1):
            rbox(dx * (sx / 2.0 - 0.025), h / 2.0, dz * (sz / 2.0 - 0.025), (0.05, h, 0.05), mat)
    # horizontal battens on four sides
    for sy in (0.22 * h, 0.78 * h):
        rbox(0, sy, sz / 2.0 - 0.012, (sx, 0.045, 0.024), mat)
        rbox(0, sy, -sz / 2.0 + 0.012, (sx, 0.045, 0.024), mat)
        rbox(sx / 2.0 - 0.012, sy, 0, (0.024, 0.045, sz), mat)
        rbox(-sx / 2.0 + 0.012, sy, 0, (0.024, 0.045, sz), mat)
    # top planks (3 along x) with small gaps, flat top at cy+h
    plank_w = (sz - 0.03) / 3.0
    for k in range(3):
        lz = -sz / 2.0 + 0.015 + plank_w * (k + 0.5)
        rbox(0, h - 0.014, lz, (sx + 0.02, 0.028, plank_w - 0.012), mat)


def build_shelf():
    m_wood = MATS['Wood_Dark']
    m_paper = MATS['Paper_Plain']
    m_card = MATS['Cardboard']
    origin = (-4.5, 0, -1.9)
    mb = MB(origin)
    # posts
    for px in (-4.465, -4.185):
        for pz in (-2.925, -0.875):
            mb.box((px, 0.975, pz), (0.05, 1.95, 0.05), m_wood)
    shelf_tops = [0.44, 0.78, 1.12, 1.46, 1.80]
    for top in shelf_tops:
        mb.box((-4.325, top - 0.0175, -1.9), (0.35, 0.035, 2.10), m_wood)
    # back braces
    for pz in (-2.4, -1.4):
        mb.box((-4.49, 1.1, pz), (0.02, 1.8, 0.05), m_wood)
    finish(mb, 'Shelf', bevel=0.006, bevel_segments=2)

    # items (origin same area)
    mb = MB((-4.3, 0, -1.9))
    glass_g = MATS['Jar_Glass']
    glass_a = MATS['Jar_Amber']
    c_g = MATS['Jar_Content_Green']
    c_b = MATS['Jar_Content_Brown']
    c_r = MATS['Jar_Content_Red']
    lid = MATS['Rust_Metal']
    # shelf 0.44
    mb.box((-4.32, 0.44 + 0.11, -2.65), (0.26, 0.22, 0.30), m_card, rot_y=0.08)
    add_can(mb, -4.34, 0.44, -2.32, mat=MATS['Painted_Metal'])
    add_can(mb, -4.34, 0.56, -2.32, mat=MATS['Rust_Metal'])
    add_can(mb, -4.24, 0.44, -2.16, mat=MATS['Painted_Metal'])
    for k in range(3):
        mb.box((-4.32, 0.44 + 0.015 + k * 0.03, -1.25), (0.24, 0.03, 0.30), m_paper, rot_y=0.04 * (k - 1))
    add_jar(mb, -4.33, 0.44, -1.02, 0.06, 0.18, glass_g, c_b, lid)
    add_jar(mb, -4.33, 0.44, -1.62, 0.052, 0.17, glass_a, c_b, lid)
    # shelf 0.78
    add_jar(mb, -4.33, 0.78, -2.75, 0.062, 0.20, glass_g, c_g, lid)
    add_jar(mb, -4.32, 0.78, -2.55, 0.052, 0.17, glass_a, c_b, lid)
    add_jar(mb, -4.33, 0.78, -2.22, 0.068, 0.22, glass_a, c_r, lid)
    add_jar(mb, -4.33, 0.78, -1.96, 0.055, 0.17, glass_g, c_b, lid)
    add_can(mb, -4.34, 0.78, -1.72, mat=MATS['Painted_Metal'])
    add_jar(mb, -4.33, 0.78, -1.48, 0.06, 0.19, glass_g, c_g, lid)
    add_jar(mb, -4.33, 0.78, -1.22, 0.065, 0.21, glass_a, c_b, lid)
    mb.box((-4.32, 0.78 + 0.09, -0.99), (0.25, 0.18, 0.22), m_card, rot_y=-0.06)
    # shelf 1.12 (CLEAR z -2.18..-1.62 for note1)
    add_jar(mb, -4.33, 1.12, -2.82, 0.06, 0.18, glass_g, c_b, lid)
    add_jar(mb, -4.33, 1.12, -2.60, 0.052, 0.16, glass_a, c_r, lid)
    add_jar(mb, -4.33, 1.12, -2.36, 0.064, 0.20, glass_g, c_g, lid)
    add_jar(mb, -4.33, 1.12, -1.42, 0.06, 0.18, glass_g, c_b, lid)
    add_jar(mb, -4.33, 1.12, -1.18, 0.068, 0.21, glass_a, c_b, lid)
    add_can(mb, -4.34, 1.12, -0.98, mat=MATS['Painted_Metal'])
    # shelf 1.46
    add_jar(mb, -4.33, 1.46, -2.72, 0.06, 0.18, glass_a, c_g, lid)
    add_can(mb, -4.34, 1.46, -2.47, mat=MATS['Rust_Metal'])
    mb.box((-4.32, 1.46 + 0.10, -2.12), (0.25, 0.20, 0.26), m_card, rot_y=0.05)
    add_jar(mb, -4.33, 1.46, -1.62, 0.064, 0.20, glass_g, c_r, lid)
    add_jar(mb, -4.33, 1.46, -1.30, 0.058, 0.18, glass_a, c_b, lid)
    add_can(mb, -4.34, 1.46, -1.04, mat=MATS['Painted_Metal'])
    # shelf 1.80
    add_jar(mb, -4.33, 1.80, -2.66, 0.075, 0.24, glass_g, c_b, lid, segs=16)
    add_can(mb, -4.34, 1.80, -2.35, mat=MATS['Painted_Metal'])
    add_can(mb, -4.34, 1.92, -2.35, mat=MATS['Rust_Metal'])
    mb.box((-4.32, 1.80 + 0.13, -1.72), (0.28, 0.26, 0.32), m_card, rot_y=-0.08)
    add_jar(mb, -4.33, 1.80, -1.12, 0.068, 0.22, glass_a, c_g, lid)
    add_jar(mb, -4.33, 1.80, -1.38, 0.042, 0.20, glass_g, c_b, lid)
    add_jar(mb, -4.33, 1.46, -0.96, 0.045, 0.19, glass_g, c_g, lid)
    add_jar(mb, -4.33, 0.78, -0.96, 0.048, 0.18, glass_g, c_b, lid)
    finish(mb, 'Shelf_Items', bevel=0.004, bevel_segments=2)


def build_radiator():
    m_pm = MATS['Painted_Metal']
    m_rust = MATS['Rust_Metal']
    mb = MB((4.4, 0, 0.4))
    # cast iron sections
    for i in range(7):
        z = -0.02 + i * 0.14
        mb.cyl((4.40, 0.52, z), 0.06, 0.60, m_pm, axis='y', segs=14)
        mb.sphere((4.40, 0.82, z), 0.055, m_pm, segs=10, rings=6, scale=(0.9, 0.6, 0.9))
        mb.sphere((4.40, 0.22, z), 0.055, m_pm, segs=10, rings=6, scale=(0.9, 0.6, 0.9))
    # headers
    mb.cyl((4.40, 0.80, 0.40), 0.034, 0.90, m_pm, axis='z', segs=12)
    mb.cyl((4.40, 0.24, 0.40), 0.034, 0.90, m_pm, axis='z', segs=12)
    # wall brackets
    for z in (0.06, 0.74):
        mb.box((4.46, 0.60, z), (0.08, 0.04, 0.05), m_rust)
        mb.box((4.47, 0.35, z), (0.06, 0.04, 0.05), m_rust)
    finish(mb, 'Radiator', bevel=0.0)

    # Sill (top y = 0.95), clear around z=0.4 for note2
    mb = MB((4.31, 0.95, 0.42))
    mb.box((4.31, 0.93, 0.42), (0.38, 0.04, 0.84), MATS['Wood_Dark'])
    finish(mb, 'Sill', bevel=0.008, bevel_segments=2)

    # Bricked-up window above sill
    mb = MB((4.48, 1.4, 0.42))
    mb.box((4.487, 1.40, 0.42), (0.026, 0.80, 0.68), MATS['Brick'])
    # concrete frame
    mb.box((4.46, 1.42, 0.03), (0.08, 0.86, 0.06), MATS['Concrete_Wall'])
    mb.box((4.46, 1.42, 0.81), (0.08, 0.86, 0.06), MATS['Concrete_Wall'])
    mb.box((4.46, 1.85, 0.42), (0.08, 0.08, 0.84), MATS['Concrete_Wall'])
    finish(mb, 'Bricked_Window', bevel=0.005, bevel_segments=2)


def build_panel():
    m_pm = MATS['Painted_Metal']
    m_rust = MATS['Rust_Metal']
    mb = MB((-0.75, 1.62, -3.8))
    mb.box((-0.75, 1.62, -3.70), (0.62, 0.60, 0.16), m_pm)
    mb.box((-0.75, 1.62, -3.615), (0.56, 0.54, 0.02), m_pm)
    # hinges/handle
    mb.box((-0.49, 1.62, -3.60), (0.02, 0.10, 0.02), m_rust)
    mb.box((-1.03, 1.50, -3.60), (0.03, 0.10, 0.03), m_rust)
    # sign
    mb.plane_grid((-0.75, 1.68, -3.602), 0.42, 0.155, '+Z', MATS['Sign_Panel'], grid=(1, 1))
    # conduit to ceiling
    for cx in (-0.97, -0.53):
        mb.cyl((cx, 2.36, -3.72), 0.018, 0.88, m_rust, axis='y', segs=16)
    mb.box((-0.75, 2.78, -3.72), (0.50, 0.06, 0.08), m_rust)
    finish(mb, 'Electrical_Panel', bevel=0.006, bevel_segments=2)


def build_pipes():
    m_rust = MATS['Rust_Metal']
    m_pm = MATS['Painted_Metal']
    m_valve = MATS['Valve_Red']
    mb = MB((0, 0, 0))
    # main pipe along back wall
    mb.cyl((-0.01, 2.40, -3.64), 0.055, 8.62, m_rust, axis='x', segs=14)
    for fx in (-3.2, -1.9, -0.6, 0.7, 2.0, 3.3):
        mb.cyl((fx, 2.40, -3.64), 0.078, 0.035, m_rust, axis='x', segs=14)
        mb.box((fx, 2.40, -3.725), (0.035, 0.035, 0.17), m_rust)
    # left wall pipe
    mb.cyl((-4.36, 2.40, 0.03), 0.048, 7.34, m_rust, axis='z', segs=12)
    mb.sphere((-4.36, 2.40, -3.64), 0.068, m_rust, segs=10, rings=6)
    for fz in (-2.2, -0.6, 1.0, 2.6):
        mb.cyl((-4.36, 2.40, fz), 0.066, 0.03, m_rust, axis='z', segs=12)
    # corner vertical drop + floor flange
    mb.cyl((-4.36, 1.21, -3.64), 0.055, 2.38, m_rust, axis='y', segs=12)
    mb.cyl((-4.36, 0.02, -3.64), 0.095, 0.04, m_rust, axis='y', segs=14)
    # sewer stack in corner
    mb.cyl((-4.30, 1.41, -3.48), 0.075, 2.78, m_rust, axis='y', segs=14)
    for cy in (0.8, 1.9, 2.62):
        mb.cyl((-4.30, cy, -3.48), 0.092, 0.045, m_rust, axis='y', segs=14)
        mb.box((-4.41, cy, -3.48), (0.14, 0.035, 0.05), m_rust)
    # right wall pipe
    mb.cyl((4.38, 2.36, 0.03), 0.042, 7.34, m_rust, axis='z', segs=12)
    mb.sphere((4.38, 2.36, -3.64), 0.062, m_rust, segs=10, rings=6)
    for fz in (-2.4, -0.9, 0.6, 2.1, 3.4):
        mb.cyl((4.38, 2.36, fz), 0.060, 0.03, m_rust, axis='z', segs=12)
        mb.box((4.44, 2.36, fz), (0.12, 0.035, 0.035), m_rust)
    # drop to radiator top
    mb.sphere((4.38, 2.36, 0.88), 0.055, m_rust, segs=10, rings=6)
    mb.cyl((4.38, 1.59, 0.88), 0.032, 1.54, m_rust, axis='y', segs=12)
    mb.cyl((4.40, 0.83, 0.88), 0.032, 0.10, m_rust, axis='z', segs=16)
    # valve wheel
    pts = []
    for i in range(21):
        a = 2.0 * math.pi * i / 20.0
        pts.append((4.30, 1.66 + 0.075 * math.cos(a), 0.88 + 0.075 * math.sin(a)))
    mb.tube(pts, 0.012, m_valve, segs=8, caps=False)
    mb.cyl((4.36, 1.66, 0.88), 0.024, 0.14, m_rust, axis='x', segs=12)
    for i in range(3):
        a = i * math.pi * 2 / 3
        p1 = (4.32, 1.66, 0.88)
        p2 = (4.32, 1.66 + 0.07 * math.cos(a), 0.88 + 0.07 * math.sin(a))
        mb.tube([p1, p2], 0.008, m_valve, segs=6)
    # radiator bottom return
    mb.cyl((4.42, 0.13, -0.08), 0.028, 0.22, m_rust, axis='y', segs=16)
    mb.cyl((4.42, 0.022, -0.08), 0.06, 0.035, m_rust, axis='y', segs=16)
    mb.sphere((4.40, 0.24, -0.08), 0.045, m_rust, segs=10, rings=6)
    # ceiling bracket for lamp cord (small hook plate)
    mb.box((0, 2.79, -0.35), (0.08, 0.02, 0.08), MATS['Metal_Dark'])
    finish(mb, 'Pipes', bevel=0.0)


def build_beams():
    mb = MB((0, 2.62, 0))
    for z in (-3.0, -1.8, -0.6, 0.6, 1.8, 3.0):
        mb.box((0, 2.71, z), (9.0, 0.18, 0.16), MATS['Wood_Dark'])
    finish(mb, 'Ceiling_Beams', bevel=0.012, bevel_segments=2)


def build_wires():
    m_rub = MATS['Rubber_Dark']
    mb = MB((0, 0, 0))
    # panel to lamp
    mb.tube([(-0.97, 1.94, -3.70), (-0.97, 2.45, -3.70), (-0.97, 2.78, -3.68),
             (-0.55, 2.76, -2.75), (-0.22, 2.72, -1.75), (0.0, 2.77, -0.35)], 0.010, m_rub, segs=8)
    # second cable panel to lamp
    mb.tube([(-0.53, 1.94, -3.70), (-0.53, 2.50, -3.70), (-0.53, 2.78, -3.66),
             (-0.15, 2.74, -2.6), (0.12, 2.70, -1.55), (0.02, 2.77, -0.35)], 0.008, m_rub, segs=8)
    # dangling broken cable from ceiling
    mb.tube([(1.25, 2.79, -1.75), (1.42, 2.72, -1.70), (1.48, 2.48, -1.68),
             (1.40, 2.26, -1.66), (1.44, 2.12, -1.64)], 0.008, m_rub, segs=8)
    mb.cyl((1.44, 2.10, -1.64), 0.014, 0.05, MATS['Metal_Dark'], axis='y', segs=10)
    # cable along ceiling to front-left shelf area
    mb.tube([(-0.97, 2.78, -3.68), (-2.3, 2.77, -3.35), (-3.7, 2.77, -2.9),
             (-4.28, 2.74, -2.1), (-4.3, 2.25, -1.9), (-4.3, 2.02, -1.9)], 0.008, m_rub, segs=8)
    # small switch box right of door
    mb.box((1.75, 1.38, -3.765), (0.09, 0.12, 0.045), MATS['Painted_Metal'])
    mb.box((1.75, 1.38, -3.735), (0.025, 0.045, 0.02), MATS['Metal_Dark'])
    mb.cyl((1.75, 2.10, -3.74), 0.014, 1.30, MATS['Rust_Metal'], axis='y', segs=10)
    finish(mb, 'Wires', bevel=0.0)


def build_lamp():
    # Lamp_Bulb: separate node/material centered at (0, 2.15, -0.35)
    mb = MB((0, 2.15, -0.35))
    mb.sphere((0, 2.15, -0.35), 0.042, MATS['Lamp_Emissive'], segs=20, rings=12, scale=(1.0, 1.25, 1.0))
    finish(mb, 'Lamp_Bulb', recalc=True)

    # Lamp_Cord: origin at ceiling attachment (0, 2.8, -0.35)
    mb = MB((0, 2.8, -0.35))
    m_rub = MATS['Rubber_Dark']
    m_rust = MATS['Rust_Metal']
    m_pm = MATS['Painted_Metal']
    mb.tube([(0, 2.8, -0.35), (0.018, 2.62, -0.35), (0.01, 2.46, -0.35), (0.0, 2.34, -0.35)], 0.007, m_rub, segs=10)
    # socket
    mb.cyl((0, 2.285, -0.35), 0.028, 0.095, m_rust, axis='y', segs=12)
    mb.cyl((0, 2.325, -0.35), 0.036, 0.025, m_pm, axis='y', segs=12)
    # enamel shade (closed thin shell)
    profile = [
        (0.030, 2.335), (0.070, 2.325), (0.125, 2.292), (0.185, 2.245), (0.235, 2.195),
        (0.229, 2.188), (0.180, 2.238), (0.122, 2.284), (0.068, 2.316), (0.030, 2.326),
    ]
    mb.lathe((0, -0.35), profile, MATS['Shade_Enamel'], segs=24, smooth=True, caps=False)
    finish(mb, 'Lamp_Cord', recalc=True)


def build_clutter():
    m_wood = MATS['Wood_Dark']
    m_card = MATS['Cardboard']
    m_burlap = MATS['Burlap']

    # Crates (note3 crate at (-2.6, 0, 1.7), top y=0.72, clear top)
    mb = MB((0, 0, 0))
    add_crate(mb, (-2.6, 0, 1.7), (0.58, 0.72, 0.46), m_wood, rot_y=0.0)
    add_crate(mb, (3.80, 0, -3.48), (0.62, 0.48, 0.50), m_wood, rot_y=0.12)
    add_crate(mb, (3.80, 0.48, -3.48), (0.54, 0.42, 0.44), m_wood, rot_y=-0.08)
    add_crate(mb, (-3.75, 0, 2.75), (0.62, 0.55, 0.50), m_wood, rot_y=0.22)
    finish(mb, 'Crates', bevel=0.006, bevel_segments=2)

    # Pallet flat near front-right corner
    mb = MB((3.45, 0, 2.75))
    ang = 0.08
    pivot = (3.45, 0, 2.75)
    def pbox(lx, ly, lz, size):
        c = rot_pt((3.45 + lx, ly, 2.75 + lz), pivot, ang)
        mb.box(c, size, m_wood, rot_y=ang)
    # bottom boards along x
    for lz in (-0.42, 0.0, 0.42):
        pbox(0, 0.022, lz, (1.20, 0.044, 0.10))
    # stringers along z
    for lx in (-0.48, 0.0, 0.48):
        pbox(lx, 0.085, 0, (0.09, 0.082, 0.94))
    # top boards along x
    for lz in (-0.40, -0.20, 0.0, 0.20, 0.40):
        pbox(0, 0.148, lz, (1.20, 0.026, 0.13))
    finish(mb, 'Pallet', bevel=0.005, bevel_segments=2)

    # Stool
    mb = MB((1.35, 0, 1.0))
    ang = 0.3
    pivot = (1.35, 0, 1.0)
    def sbox(lx, ly, lz, size):
        c = rot_pt((1.35 + lx, ly, 1.0 + lz), pivot, ang)
        mb.box(c, size, m_wood, rot_y=ang)
    sbox(0, 0.44, 0, (0.36, 0.045, 0.36))
    for lx in (-0.13, 0.13):
        for lz in (-0.13, 0.13):
            sbox(lx, 0.21, lz, (0.045, 0.42, 0.045))
    for lz in (-0.13, 0.13):
        sbox(0, 0.15, lz, (0.28, 0.035, 0.035))
    for lx in (-0.13, 0.13):
        sbox(lx, 0.15, 0, (0.035, 0.035, 0.28))
    finish(mb, 'Stool', bevel=0.006, bevel_segments=2)

    # Bucket + broom
    mb = MB((4.06, 0, -1.05))
    prof = [(0.155, 0.30), (0.145, 0.22), (0.125, 0.10), (0.11, 0.01), (0.10, 0.01), (0.115, 0.10), (0.135, 0.22), (0.145, 0.29)]
    mb.lathe((4.06, -1.05), prof, MATS['Painted_Metal'], segs=20, smooth=True, caps=False)
    # rim
    pts = []
    for i in range(21):
        a = 2.0 * math.pi * i / 20.0
        pts.append((4.06 + 0.153 * math.cos(a), 0.30, -1.05 + 0.153 * math.sin(a)))
    mb.tube(pts, 0.008, MATS['Rust_Metal'], segs=8, caps=False)
    # handle arc
    pts = [(4.06 + 0.15 * math.cos(a), 0.30 + 0.17 * math.sin(a), -1.05) for a in [math.pi * i / 16 for i in range(17)]]
    mb.tube(pts, 0.007, MATS['Rust_Metal'], segs=8)
    finish(mb, 'Bucket', bevel=0.0)

    mb = MB((1.62, 0, -3.6))
    mb.tube([(1.55, 0.02, -3.52), (1.62, 0.75, -3.64), (1.72, 1.48, -3.74)], 0.018, m_wood, segs=12)
    mb.cyl((1.53, 0.09, -3.50), 0.055, 0.18, MATS['Burlap'], axis='y', segs=16, r_top=0.022)
    finish(mb, 'Broom', bevel=0.0)

    # Sacks (slumped burlap bags)
    mb = MB((0, 0, 0))
    mb.sphere((-3.25, 0.20, 3.02), 0.26, m_burlap, segs=16, rings=10, scale=(1.35, 0.78, 1.0))
    mb.cyl((-3.05, 0.42, 2.92), 0.055, 0.10, m_burlap, axis='y', segs=16, r_top=0.02)
    mb.sphere((2.72, 0.18, 3.18), 0.24, m_burlap, segs=16, rings=10, scale=(1.25, 0.75, 1.0))
    mb.cyl((2.90, 0.37, 3.10), 0.05, 0.09, m_burlap, axis='y', segs=16, r_top=0.02)
    # small box near crates
    mb.box((4.02, 0.10, 0.90), (0.24, 0.20, 0.20), m_wood, rot_y=0.25)
    finish(mb, 'Sacks', bevel=0.004, bevel_segments=2)

    # Wooden barrel against the left wall, between shelf and entrance
    bx, bz = -4.06, 0.55
    mb = MB((bx, 0, bz))
    bprof = [(0.185, 0.62), (0.232, 0.46), (0.25, 0.31), (0.232, 0.16), (0.185, 0.0)]
    mb.lathe((bx, bz), bprof, m_wood, segs=20, smooth=True, caps=True)
    for (hy, hr) in [(0.11, 0.214), (0.31, 0.256), (0.51, 0.214)]:
        pts = []
        for i in range(33):
            a = 2.0 * math.pi * i / 32.0
            pts.append((bx + hr * math.cos(a), hy, bz + hr * math.sin(a)))
        mb.tube(pts, 0.013, MATS['Rust_Metal'], segs=8, caps=False)
    # top lid inset
    mb.cyl((bx, 0.60, bz), 0.175, 0.03, m_wood, axis='y', segs=20)
    finish(mb, 'Barrel', bevel=0.0)

    # Debris chunks
    mb = MB((0, 0, 0))
    chunks = [
        (-2.0, -3.55, 0.11, 0.06, 0.09, 0.5, 'Brick'),
        (-1.78, -3.62, 0.08, 0.05, 0.07, -0.3, 'Brick'),
        (-0.15, -3.6, 0.10, 0.06, 0.08, 1.1, 'Concrete_Wall'),
        (3.28, -2.45, 0.09, 0.05, 0.08, 0.8, 'Concrete_Wall'),
        (-4.15, 0.55, 0.12, 0.07, 0.10, 0.2, 'Concrete_Wall'),
        (-3.92, 0.80, 0.07, 0.04, 0.06, 0.9, 'Brick'),
        (3.98, 0.98, 0.10, 0.06, 0.08, 0.3, 'Brick'),
        (3.72, 0.82, 0.07, 0.05, 0.06, -0.5, 'Concrete_Wall'),
        (-1.65, 2.95, 0.10, 0.06, 0.08, 0.6, 'Concrete_Wall'),
        (1.95, 3.25, 0.08, 0.05, 0.07, -0.9, 'Brick'),
        (3.15, -1.35, 0.07, 0.04, 0.06, 0.1, 'Concrete_Wall'),
        (-3.05, -3.62, 0.12, 0.07, 0.10, 0.4, 'Brick'),
        (-2.78, -3.55, 0.08, 0.05, 0.07, -0.6, 'Brick'),
        (-0.55, -3.66, 0.11, 0.06, 0.09, 0.2, 'Brick'),
        (1.05, -3.64, 0.09, 0.05, 0.08, 1.3, 'Concrete_Wall'),
        (4.18, -0.42, 0.10, 0.06, 0.08, 0.7, 'Concrete_Wall'),
        (3.55, 1.15, 0.09, 0.05, 0.08, -0.4, 'Brick'),
        (-4.05, -0.35, 0.11, 0.06, 0.09, 0.1, 'Concrete_Wall'),
        (-2.25, 0.55, 0.07, 0.04, 0.06, 0.8, 'Brick'),
        (0.55, 3.45, 0.09, 0.05, 0.08, 0.3, 'Concrete_Wall'),
        (-2.95, 3.45, 0.10, 0.06, 0.08, -0.2, 'Brick'),
    ]
    for (x, z, w, h, d, rot, matname) in chunks:
        mb.box((x, h / 2.0 + 0.002, z), (w, h, d), MATS[matname], rot_y=rot)
    finish(mb, 'Debris', bevel=0.004, bevel_segments=2)


def build_floor_details():
    # Puddles
    mb = MB((0, 0, 0))
    for (x, z, rx, rz, seed) in [
        (-3.55, -1.05, 0.62, 0.36, 1),
        (-2.15, -3.05, 0.48, 0.30, 2),
        (1.25, -2.25, 0.50, 0.33, 3),
        (3.85, 1.35, 0.44, 0.30, 4),
    ]:
        mb.blob((x, z), rx, rz, MATS['Puddle'], y=0.003, seed=seed, segs=40)
    finish(mb, 'Puddles', recalc=False)

    # Floor drain inside the back-left puddle
    mb = MB((-3.55, 0, -1.05))
    mb.cyl((-3.55, 0.008, -1.05), 0.16, 0.012, MATS['Metal_Dark'], axis='y', segs=32)
    pts = []
    for i in range(33):
        a = 2.0 * math.pi * i / 32.0
        pts.append((-3.55 + 0.165 * math.cos(a), 0.016, -1.05 + 0.165 * math.sin(a)))
    mb.tube(pts, 0.011, MATS['Rust_Metal'], segs=8, caps=False)
    for k in range(-2, 3):
        mb.box((-3.55, 0.018, -1.05 + k * 0.045), (0.28, 0.012, 0.014), MATS['Rust_Metal'])
    finish(mb, 'Drain', bevel=0.0)

    # Papers scattered on the floor
    mb = MB((0, 0, 0))
    papers = [
        (0.85, -1.05, 0.4, 'Paper_A'), (0.65, -0.72, -0.3, 'Paper_Plain'),
        (-0.58, 0.58, 1.1, 'Paper_B'), (-3.55, -1.42, 0.7, 'Paper_A'),
        (-3.22, -0.98, -0.5, 'Paper_Plain'), (1.28, -2.48, 0.9, 'Paper_B'),
        (1.66, -2.18, -0.2, 'Paper_A'), (3.72, 0.12, 0.3, 'Paper_Plain'),
        (3.42, 0.56, 1.4, 'Paper_B'), (-2.15, 1.22, 0.5, 'Paper_A'),
        (2.25, 2.15, -0.7, 'Paper_B'), (-1.75, 2.55, 0.2, 'Paper_Plain'),
        (2.55, -1.05, 1.2, 'Paper_Plain'), (-3.0, 1.25, -0.4, 'Paper_B'),
        (3.25, -1.85, 0.2, 'Paper_A'), (-0.25, 1.05, -0.8, 'Paper_Plain'),
        (1.95, 1.45, 1.0, 'Paper_B'),
    ]
    for idx, (x, z, rot, matname) in enumerate(papers):
        mb.plane_grid((x, 0.004 + 0.0004 * idx, z), 0.21, 0.29, '+Y', MATS[matname],
                      rot=rot, grid=(3, 4), bend=0.006)
    finish(mb, 'Papers', recalc=False)


def build_wall_details():
    m_wp = MATS['Wallpaper']
    # Wallpaper remnants
    mb = MB((0, 0, 0))
    wu, wv = 0.75, 0.75
    # front wall (left side)
    w, h = 1.9, 1.3
    mb.plane_grid((-3.30, 1.55, 3.788), w, h, '-Z', m_wp,
                  uv=(0.0, 0.0, w / wu, h / wv), grid=(10, 8), bend=0.003,
                  jitter_edge=0.13, seed=21)
    # right wall (front part)
    w, h = 1.45, 1.25
    mb.plane_grid((4.487, 1.52, 2.92), w, h, '-X', m_wp,
                  uv=(0.0, 0.0, w / wu, h / wv), grid=(8, 8), bend=0.003,
                  jitter_edge=0.11, seed=22)
    # left wall above shelf / toward front
    w, h = 1.8, 1.2
    mb.plane_grid((-4.487, 1.62, 0.15), w, h, '+X', m_wp,
                  uv=(0.0, 0.0, w / wu, h / wv), grid=(10, 8), bend=0.003,
                  jitter_edge=0.12, seed=23)
    finish(mb, 'Wallpaper_Patches', recalc=False)

    # Posters + child drawing
    mb = MB((0, 0, 0))
    mb.plane_grid((-2.30, 1.74, -3.788), 0.72, 1.08, '+Z', MATS['Poster_Teplo'],
                  rot=-0.015, grid=(4, 6), bend=0.006)
    mb.plane_grid((3.72, 1.68, -3.788), 0.66, 0.99, '+Z', MATS['Poster_Trud'],
                  rot=0.02, grid=(4, 6), bend=0.006)
    mb.plane_grid((4.488, 1.66, 1.66), 0.68, 0.98, '-X', MATS['Poster_Clean'],
                  rot=0.015, grid=(4, 6), bend=0.006)
    mb.plane_grid((-3.55, 1.72, -3.786), 0.62, 0.62, '+Z', MATS['Child_Drawing'],
                  rot=0.045, grid=(4, 4), bend=0.004)
    finish(mb, 'Posters', recalc=False)

    # Static signs
    mb = MB((0, 0, 0))
    mb.plane_grid((2.50, 2.34, -3.786), 0.55, 0.20, '+Z', MATS['Sign_Basement'], grid=(1, 1))
    finish(mb, 'Signs', recalc=False)

    # Cobwebs
    mb = MB((0, 0, 0))
    # back-left ceiling corner on back wall
    mb.plane_grid((-4.11, 2.44, -3.784), 0.78, 0.72, '+Z', MATS['Cobweb'], grid=(1, 1))
    # left wall near back-left ceiling corner
    mb.plane_grid((-4.484, 2.44, -3.45), 0.70, 0.72, '+X', MATS['Cobweb'], uv=(1, 0, 0, 1), grid=(1, 1))
    # back-right ceiling corner on back wall
    mb.plane_grid((4.13, 2.45, -3.784), 0.74, 0.70, '+Z', MATS['Cobweb'], uv=(1, 0, 0, 1), grid=(1, 1))
    # right wall near back-right ceiling corner
    mb.plane_grid((4.484, 2.45, -3.42), 0.74, 0.70, '-X', MATS['Cobweb'], uv=(0, 0, 1, 1), grid=(1, 1))
    # above shelf near left wall
    mb.plane_grid((-4.484, 2.08, -2.72), 0.46, 0.42, '+X', MATS['Cobweb'], uv=(1, 0, 0, 1), grid=(1, 1))
    # front-left corner on front wall
    mb.plane_grid((-4.10, 2.42, 3.784), 0.80, 0.74, '-Z', MATS['Cobweb'], uv=(1, 0, 0, 1), grid=(1, 1))
    finish(mb, 'Cobwebs', recalc=False)

    # Old wall vent grille on the front wall
    mb = MB((-1.55, 1.95, 3.8))
    mb.box((-1.55, 1.95, 3.775), (0.50, 0.34, 0.05), MATS['Metal_Dark'])
    for k in range(5):
        mb.box((-1.55, 1.95 - 0.11 + k * 0.055, 3.742), (0.42, 0.022, 0.024), MATS['Rust_Metal'])
    mb.box((-1.55, 2.16, 3.775), (0.58, 0.04, 0.075), MATS['Concrete_Wall'])
    finish(mb, 'Wall_Vent', bevel=0.004, bevel_segments=2)


# ----------------------------------------------------------------------------
# Render rig (preview only, never exported)
# ----------------------------------------------------------------------------

def look_at(obj, target_bl):
    direction = Vector(target_bl) - obj.location
    obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()


def build_render_rig():
    rig = bpy.data.collections.new("RenderRig")
    bpy.context.scene.collection.children.link(rig)

    def add_light(name, kind, pos_g, energy, color, size=0.1, target_g=None):
        data = bpy.data.lights.new(name, kind)
        data.energy = energy
        data.color = color
        if kind == 'AREA':
            data.size = size
        else:
            data.shadow_soft_size = size
        obj = bpy.data.objects.new(name, data)
        obj.location = g2b(pos_g)
        rig.objects.link(obj)
        if target_g is not None:
            look_at(obj, g2b(target_g))
        return obj

    # warm key just below the bulb / shade rim
    add_light('Key_Bulb', 'POINT', (0, 2.06, -0.35), 58.0, (1.0, 0.68, 0.38), size=0.06)
    # soft warm bounce (very weak)
    add_light('Lamp_Bounce', 'POINT', (0.0, 1.45, -0.35), 7.0, (1.0, 0.70, 0.42), size=0.35)
    # cold fill from front-right
    add_light('Cold_Fill', 'AREA', (2.7, 2.15, 3.35), 46.0, (0.48, 0.62, 1.0), size=2.2, target_g=(0, 1.0, -0.6))
    # cold rim on cradle/shelf from front-left
    add_light('Cold_Rim', 'AREA', (-2.2, 2.15, 0.9), 60.0, (0.50, 0.66, 1.0), size=1.9, target_g=(-2.8, 0.75, -2.4))
    # cold accent for the radiator / right wall
    add_light('Cold_Right', 'AREA', (3.0, 2.0, 0.2), 16.0, (0.50, 0.64, 1.0), size=1.2, target_g=(4.2, 0.8, 0.5))
    # faint cold leak from corridor under the door
    add_light('Corridor_Leak', 'POINT', (2.5, 0.10, -4.35), 9.0, (0.48, 0.62, 1.0), size=0.08)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    rig.objects.link(cam)
    bpy.context.scene.camera = cam
    return cam


def setup_render():
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 96
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception:
        pass
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 4
    scene.cycles.transparent_max_bounces = 8
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.film_transparent = False
    scene.render.threads_mode = 'AUTO'
    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        pass
    scene.view_settings.exposure = 0.65

    # world: very dark cold ambient
    world = bpy.data.worlds.new("BasementWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.008, 0.011, 0.018, 1.0)
    bg.inputs['Strength'].default_value = 1.0
    scene.world = world

    # subtle bloom via compositor
    scene.use_nodes = True
    nt = scene.node_tree
    nt.nodes.clear()
    rl = nt.nodes.new('CompositorNodeRLayers')
    glare = nt.nodes.new('CompositorNodeGlare')
    try:
        glare.glare_type = 'FOG_GLOW'
        glare.quality = 'MEDIUM'
    except Exception:
        pass
    try:
        glare.threshold = 1.2
        glare.size = 7
    except Exception:
        pass
    comp = nt.nodes.new('CompositorNodeComposite')
    nt.links.new(rl.outputs['Image'], glare.inputs['Image'])
    nt.links.new(glare.outputs['Image'], comp.inputs['Image'])


def render_previews(cam):
    os.makedirs(DOCS_ASSETS, exist_ok=True)
    scene = bpy.context.scene
    shots = [
        ('basement_preview.png', (0.95, 1.56, 3.15), (-0.55, 1.00, -1.15), 18.5),
        ('basement_preview2.png', (-1.0, 1.45, 1.55), (-0.15, 0.95, -2.95), 16.0),
    ]
    for fname, pos, target, lens in shots:
        cam.location = g2b(pos)
        look_at(cam, g2b(target))
        cam.data.lens = lens
        scene.render.filepath = os.path.join(DOCS_ASSETS, fname)
        print(f"[render] {fname} ...")
        bpy.ops.render.render(write_still=True)
    if os.environ.get('BASEMENT_DEBUG'):
        dbg_dir = '/tmp/opencode/basement_debug'
        os.makedirs(dbg_dir, exist_ok=True)
        scene.cycles.samples = 48
        debug_shots = [
            ('left.png', (-0.2, 1.5, 0.4), (-2.9, 0.7, -2.4), 20.0),
            ('right.png', (1.6, 1.4, 1.5), (4.2, 0.9, 0.4), 22.0),
            ('door.png', (1.0, 1.4, 0.2), (2.5, 1.0, -3.8), 24.0),
            ('note1.png', (-2.6, 1.45, -1.2), (-4.25, 1.18, -1.9), 35.0),
            ('note2.png', (2.9, 1.35, 0.4), (4.25, 0.97, 0.4), 35.0),
            ('note3.png', (-1.8, 1.35, 0.8), (-2.6, 0.74, 1.7), 35.0),
            ('preview2_alt.png', (-0.95, 1.45, 1.25), (-0.15, 0.82, -3.0), 15.5),
        ]
        for fname, pos, target, lens in debug_shots:
            cam.location = g2b(pos)
            look_at(cam, g2b(target))
            cam.data.lens = lens
            scene.render.filepath = os.path.join(dbg_dir, fname)
            print(f"[render debug] {fname} ...")
            bpy.ops.render.render(write_still=True)


# ----------------------------------------------------------------------------
# Main
# ----------------------------------------------------------------------------

def main():
    global ENV_COLLECTION
    generate_textures()
    if TEX_ONLY:
        return

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 1.0

    ENV_COLLECTION = bpy.data.collections.new("Basement")
    scene.collection.children.link(ENV_COLLECTION)

    build_materials()
    build_shell()
    build_table()
    build_cradle()
    build_shelf()
    build_radiator()
    build_panel()
    build_pipes()
    build_beams()
    build_wires()
    build_lamp()
    build_clutter()
    build_floor_details()
    build_wall_details()
    merge_static_props()

    # Stats
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total_tris = 0
    for obj in ENV_OBJECTS:
        me = obj.evaluated_get(depsgraph).to_mesh()
        me.calc_loop_triangles()
        total_tris += len(me.loop_triangles)
        obj.evaluated_get(depsgraph).to_mesh_clear()
    print(f"[scene] objects={len(ENV_OBJECTS)} triangles={total_tris}")

    if not NO_EXPORT:
        os.makedirs(MODELS_DIR, exist_ok=True)
        bpy.ops.object.select_all(action='DESELECT')
        for obj in ENV_OBJECTS:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = ENV_OBJECTS[0]
        bpy.ops.export_scene.gltf(
            filepath=GLB_PATH,
            export_format='GLB',
            use_selection=True,
            export_apply=True,
            export_yup=True,
            export_texcoords=True,
            export_normals=True,
            export_tangents=False,
            export_materials='EXPORT',
            export_image_format='AUTO',
            export_jpeg_quality=85,
            export_cameras=False,
            export_lights=False,
            export_extras=False,
            export_animations=False,
            export_skins=False,
            export_morph=False,
        )
        print(f"[export] {GLB_PATH} ({os.path.getsize(GLB_PATH) / 1048576:.2f} MB)")

    if not NO_RENDER:
        setup_render()
        cam = build_render_rig()
        render_previews(cam)


if __name__ == '__main__':
    main()
