#!/usr/bin/env python3
"""
Procedural rigged first-person hands asset for «ПУПС» (public/models/hands.glb).

Run headless:
    blender -b -P tools/blender/build_hands.py

Outputs:
    public/models/hands.glb
    docs/assets/hands_preview.png
    docs/assets/hands_closeup.png

Asset convention (glTF / Three.js, matches src/game/Hands.ts):
    wrist at origin, fingers extend along +Z, back of the hand faces +Y,
    thumb on +X for the right hand (anatomical mirror for the left).
    Each hand has its own armature:
      Hand_R_Rig / Hand_L_Rig
        forearm_R -> hand_R
        thumb_01_R -> thumb_02_R -> thumb_03_R
        index_01_R -> index_02_R -> index_03_R
        middle_01_R -> ...
        ring_01_R -> ...
        pinky_01_R -> ...
    and a skinned multi-material mesh Hand_R_Mesh / Hand_L_Mesh
    (skin, nails, jacket sleeve, ribbed cuff).

Blender coordinates are produced from contract space with
    (x, y, z)_blender = (x, -z, y)_gltf
so exported glTF coordinates match the runtime contract exactly.
"""

import bpy
import bmesh
import math
import os
import random
import subprocess
import sys
import time
from mathutils import Euler, Matrix, Quaternion, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
GLB_PATH = os.path.join(ROOT, "public", "models", "hands.glb")
PREVIEW_PATH = os.path.join(ROOT, "docs", "assets", "hands_preview.png")
CLOSEUP_PATH = os.path.join(ROOT, "docs", "assets", "hands_closeup.png")
TEX_DIR = os.environ.get("HANDS_TEX_DIR", "/tmp/opencode/hands_tex")
QUICK = os.environ.get("HANDS_QUICK", "0") == "1"

os.makedirs(os.path.dirname(GLB_PATH), exist_ok=True)
os.makedirs(os.path.dirname(PREVIEW_PATH), exist_ok=True)
os.makedirs(TEX_DIR, exist_ok=True)

T0 = time.time()
random.seed(19)


def log(*a):
    print("[hands %6.1fs]" % (time.time() - T0), *a, flush=True)


def C(x, y, z):
    """Contract/glTF hand space -> Blender space."""
    return Vector((x, -z, y))


def cvec(v):
    """Vector in contract space -> Blender space (no translation)."""
    return Vector((v[0], -v[2], v[1]))


# ----------------------------------------------------------------------------
# procedural PBR textures (system python3 + PIL + numpy)
# ----------------------------------------------------------------------------
TEX_SCRIPT = r'''
import os, sys, math
import numpy as np
from PIL import Image, ImageFilter

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)

def fnoise(h, w, sigma, seed, aniso=(1.0, 1.0)):
    rng = np.random.default_rng(seed)
    white = rng.standard_normal((h, w))
    fy = np.fft.fftfreq(h)[:, None] * aniso[0]
    fx = np.fft.rfftfreq(w)[None, :] * aniso[1]
    filt = np.exp(-2.0 * (np.pi ** 2) * ((fx * sigma) ** 2 + (fy * sigma) ** 2))
    out = np.fft.irfft2(np.fft.rfft2(white) * filt, s=(h, w))
    lo, hi = out.min(), out.max()
    return (out - lo) / (hi - lo + 1e-9)

def fbm(h, w, seed, sigmas=(48, 16, 5, 1.6), weights=(0.42, 0.28, 0.18, 0.12)):
    out = np.zeros((h, w), np.float32)
    tot = 0.0
    for i, (s, wt) in enumerate(zip(sigmas, weights)):
        out += fnoise(h, w, s, seed + i * 31) * wt
        tot += wt
    return out / tot

def save_png(arr, name):
    arr = np.clip(arr, 0.0, 1.0)
    im = Image.fromarray((arr * 255.0 + 0.5).astype(np.uint8))
    im.save(os.path.join(OUT, name))

def normal_from_height(height, strength=1.0):
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5
    nx = -dx * strength
    ny = -dy * strength
    nz = np.ones_like(height)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / ln * 0.5 + 0.5, ny / ln * 0.5 + 0.5, nz / ln * 0.5 + 0.5], axis=-1)

# ---- skin ----
S = 1024
yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
mott = fbm(S, S, 101, (90, 34, 12, 4), (0.35, 0.28, 0.22, 0.15))
fine = fbm(S, S, 211, (10, 4, 1.5), (0.35, 0.40, 0.25))
pores = fbm(S, S, 307, (1.1, 0.55), (0.55, 0.45))
veins = np.clip((fbm(S, S, 409, (60, 24, 9), (0.45, 0.35, 0.20)) - 0.56) * 3.2, 0, 1)
rng = np.random.default_rng(77)
# warm natural adult skin tone (deeper and less pale than the first pass)
base = np.array([0.665, 0.455, 0.345], np.float32)
col = np.empty((S, S, 3), np.float32)
col[:] = base
warm = np.clip((fbm(S, S, 513, (38, 14, 5), (0.5, 0.3, 0.2)) - 0.48) * 2.2, 0, 1)
blotch = np.clip((fbm(S, S, 613, (22, 9, 3), (0.45, 0.35, 0.2)) - 0.58) * 5.0, 0, 1)
col += (mott[..., None] - 0.5) * np.array([0.085, 0.060, 0.048], np.float32)
col += (fine[..., None] - 0.5) * np.array([0.032, 0.026, 0.023], np.float32)
col += (pores[..., None] - 0.5) * np.array([0.022, 0.019, 0.017], np.float32)
# warm redness in shallow creases / knuckles, cooler veins
col += warm[..., None] * np.array([0.038, 0.012, 0.002], np.float32)
col += blotch[..., None] * np.array([0.022, 0.000, -0.006], np.float32)
col -= veins[..., None] * np.array([0.014, 0.018, 0.010], np.float32)

# crease strokes: knuckle and finger folds (normal + albedo + roughness)
crease = np.zeros((S, S), np.float32)
for k in range(170):
    x0 = rng.uniform(0, S); y0 = rng.uniform(0, S)
    ang = rng.uniform(0, math.pi)
    ln = rng.uniform(14, 56)
    curve = rng.uniform(-5, 5)
    xs = x0 + np.cos(ang) * np.linspace(-ln / 2, ln / 2, 36)
    ys = y0 + np.sin(ang) * np.linspace(-ln / 2, ln / 2, 36) + np.sin(np.linspace(0, math.pi, 36)) * curve
    depth = rng.uniform(0.45, 0.95)
    for x, y in zip(xs, ys):
        ix, iy = int(x) % S, int(y) % S
        crease[iy, ix] = max(crease[iy, ix], depth)
for k in range(60):
    cx = rng.uniform(0, S); cy = rng.uniform(0, S)
    ang = rng.uniform(0, math.pi)
    ln = rng.uniform(8, 22)
    depth = rng.uniform(0.35, 0.7)
    for j in range(20):
        t = j / 19.0 - 0.5
        x = cx + math.cos(ang) * ln * t
        y = cy + math.sin(ang) * ln * t + math.sin(t * math.pi) * rng.uniform(-1.5, 1.5)
        ix, iy = int(x) % S, int(y) % S
        crease[iy, ix] = max(crease[iy, ix], depth)
crease = np.array(Image.fromarray((crease * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.85)), np.float32) / 255.0
# deepen albedo in creases, slightly warmer
col *= (1.0 - crease * 0.15)[..., None]
col += crease[..., None] * np.array([0.015, 0.005, 0.000], np.float32)
# sparse freckles / moles
for _ in range(42):
    cx = int(rng.uniform(0, S)); cy = int(rng.uniform(0, S))
    r = rng.uniform(0.7, 2.1)
    d2 = (xx - cx) ** 2 + (yy - cy) ** 2
    m = np.exp(-d2 / (2 * r * r)) * rng.uniform(0.08, 0.20)
    col -= m[..., None] * np.array([0.14, 0.19, 0.17], np.float32)
save_png(col, "skin_albedo.png")

# normal: pores + micro wrinkles + crease strokes
hbud = pores * 0.55 + fine * 0.45
hgt = hbud * 0.32 - crease * 0.38
nrm = normal_from_height(hgt, strength=6.2)
save_png(nrm, "skin_normal.png")

# ORM: R=occlusion, G=roughness, B=metal
rough = 0.56 + (fbm(S, S, 811, (44, 15, 5), (0.45, 0.35, 0.20)) - 0.5) * 0.20 + crease * 0.10
orm = np.zeros((S, S, 3), np.float32)
orm[..., 0] = np.clip(1.0 - crease * 0.30, 0.55, 1.0)
orm[..., 1] = np.clip(rough, 0.34, 0.78)
orm[..., 2] = 0.0
save_png(orm, "skin_orm.png")

# ---- fabric (dark olive jacket + ribbed cuff) ----
F = 512
yyf, xxf = np.mgrid[0:F, 0:F].astype(np.float32)
weave = 0.5 + 0.22 * np.sin(xxf * 0.95) * np.sin(yyf * 0.95) + 0.12 * np.sin((xxf + yyf) * 1.55)
fnoise1 = fbm(F, F, 911, (38, 13, 4), (0.45, 0.35, 0.20))
fabric = np.empty((F, F, 3), np.float32)
fabric[:] = np.array([0.175, 0.168, 0.132], np.float32)
fabric *= (0.88 + 0.20 * weave)[..., None]
fabric *= (0.90 + 0.20 * fnoise1)[..., None]
# worn seams / lighter threads
thread = np.clip(np.sin((xxf - yyf) * 2.9), 0.72, 1.0)
fabric *= (0.94 + 0.10 * thread)[..., None]
save_png(fabric, "fabric_albedo.png")
fh = weave * 0.6 + fbm(F, F, 977, (12, 4, 1.5), (0.4, 0.35, 0.25)) * 0.4
save_png(normal_from_height(fh, 2.4), "fabric_normal.png")
form = np.zeros((F, F, 3), np.float32)
form[..., 0] = 0.9
form[..., 1] = np.clip(0.90 + (fnoise1 - 0.5) * 0.10, 0.80, 0.98)
form[..., 2] = 0.0
save_png(form, "fabric_orm.png")
'''


def generate_textures():
    if os.environ.get("HANDS_SKIP_TEX") == "1" and os.path.exists(os.path.join(TEX_DIR, "skin_albedo.png")):
        log("reusing textures", TEX_DIR)
        return
    log("generating textures", TEX_DIR)
    res = subprocess.run(["python3", "-c", TEX_SCRIPT, TEX_DIR], capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError("texture generation failed:\n" + res.stderr)


# ----------------------------------------------------------------------------
# Blender helpers
# ----------------------------------------------------------------------------
def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.armatures, bpy.data.cameras, bpy.data.lights):
        for item in list(coll):
            if item.users == 0:
                coll.remove(item)


def select_only(o):
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o


def apply_mod(o, mod):
    select_only(o)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def join_objs(objs, name):
    objs = [o for o in objs if o is not None]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    o = bpy.context.object
    o.name = name
    return o


def new_mesh_obj(name, verts, faces, mat=None, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    if mat is not None:
        me.materials.append(mat)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    return o


def load_image(name, colorspace):
    img = bpy.data.images.load(os.path.join(TEX_DIR, name))
    img.colorspace_settings.name = colorspace
    img.pack()
    return img


def build_pbr_material(name, albedo, normal=None, orm=None, roughness=0.5, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bs = nt.nodes["Principled BSDF"]
    t1 = nt.nodes.new("ShaderNodeTexImage")
    t1.image = albedo
    nt.links.new(t1.outputs["Color"], bs.inputs["Base Color"])
    if orm is not None:
        t2 = nt.nodes.new("ShaderNodeTexImage")
        t2.image = orm
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(t2.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bs.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bs.inputs["Metallic"])
    else:
        bs.inputs["Roughness"].default_value = roughness
        bs.inputs["Metallic"].default_value = metallic
    if normal is not None:
        t3 = nt.nodes.new("ShaderNodeTexImage")
        t3.image = normal
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = 1.0
        nt.links.new(t3.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bs.inputs["Normal"])
    return mat


def make_simple_material(name, color, rough=0.3, metallic=0.0, transmission=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bs = mat.node_tree.nodes["Principled BSDF"]
    bs.inputs["Base Color"].default_value = (*color, 1.0)
    bs.inputs["Roughness"].default_value = rough
    bs.inputs["Metallic"].default_value = metallic
    if "Subsurface Weight" in bs.inputs:
        bs.inputs["Subsurface Weight"].default_value = 0.06
        bs.inputs["Subsurface Radius"].default_value = (0.012, 0.006, 0.004)
    return mat


def uv_sphere(name, center_c, radii_c, mat=None, segments=20, rings=14, rot=None):
    """Ellipsoid in contract space (center + radii); rot is canonical Euler XYZ."""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=1.0)
    scale = Matrix.Diagonal((radii_c[0], radii_c[1], radii_c[2], 1.0))
    rm = Euler(rot or (0, 0, 0), "XYZ").to_matrix().to_4x4()
    tm = Matrix.Translation(center_c)
    # bmesh was built in canonical orientation; convert to Blender with S
    conv = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
    M = conv @ tm @ rm @ scale
    bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    if mat is not None:
        me.materials.append(mat)
    for p in me.polygons:
        p.use_smooth = True
    return o


def capsule_between(name, a_c, b_c, ra, rb, mat=None, segments=16, cap_rings=4):
    """Tapered capsule between canonical points a_c -> b_c, radii ra->rb."""
    a = Vector(a_c)
    b = Vector(b_c)
    axis = b - a
    L = axis.length
    if L < 1e-6:
        return None
    zdir = axis / L
    # construct orthonormal frame in canonical space
    ref = Vector((0, 1, 0)) if abs(zdir.y) < 0.9 else Vector((1, 0, 0))
    xdir = ref.cross(zdir).normalized()
    ydir = zdir.cross(xdir).normalized()
    verts = []
    faces = []
    rings = []

    def add_ring(center, radius, z_off):
        ring = []
        for i in range(segments):
            ang = (i / segments) * math.tau
            p = center + (xdir * math.cos(ang) + ydir * math.sin(ang)) * radius
            ring.append(len(verts))
            verts.append(tuple(p))
        return ring

    # hemispherical start cap
    for k in range(cap_rings, 0, -1):
        t = k / (cap_rings + 1)
        ang = t * (math.pi / 2)
        r = ra * math.cos(ang)
        zc = a - zdir * (ra * math.sin(ang))
        rings.append(add_ring(zc, max(r, 0.0004), 0))
    # shaft rings (slight mid bulge for organic form)
    shaft_steps = 6
    for k in range(shaft_steps + 1):
        t = k / shaft_steps
        rad = ra * (1 - t) + rb * t
        rad *= 1.0 + 0.04 * math.sin(t * math.pi)
        rings.append(add_ring(a + axis * t, rad, 0))
    # end cap
    for k in range(1, cap_rings + 1):
        t = k / (cap_rings + 1)
        ang = t * (math.pi / 2)
        r = rb * math.cos(ang)
        zc = b + zdir * (rb * math.sin(ang))
        rings.append(add_ring(zc, max(r, 0.0004), 0))
    # tip points
    start_idx = len(verts)
    verts.append(tuple(a - zdir * ra))
    end_idx = len(verts)
    verts.append(tuple(b + zdir * rb))

    for r_i in range(len(rings) - 1):
        r0 = rings[r_i]
        r1 = rings[r_i + 1]
        for i in range(segments):
            j = (i + 1) % segments
            faces.append((r0[i], r0[j], r1[j], r1[i]))
    for i in range(segments):
        j = (i + 1) % segments
        faces.append((start_idx, rings[0][j], rings[0][i]))
        faces.append((end_idx, rings[-1][i], rings[-1][j]))

    # convert vertices canonical -> blender
    bverts = [tuple(C(*v)) for v in verts]
    # flip winding because C mapping is a rotation? det of mapping is +1 (x,-z,y) cyclic? check
    o = new_mesh_obj(name, bverts, faces, mat)
    # ensure outward normals
    select_only(o)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    return o


def loft_ring_mesh(name, ring_specs, mat=None, segments=28, cap_start=True, cap_end=True):
    """Loft along canonical Z; ring_specs list of (z, rx, ry, cy) canonical."""
    verts = []
    faces = []
    rings = []
    for (z, rx, ry, cy) in ring_specs:
        ring = []
        for i in range(segments):
            ang = (i / segments) * math.tau
            x = math.cos(ang) * rx
            y = cy + math.sin(ang) * ry
            ring.append(len(verts))
            verts.append((x, y, z))
        rings.append(ring)
    for r in range(len(rings) - 1):
        a = rings[r]
        b = rings[r + 1]
        for i in range(segments):
            j = (i + 1) % segments
            faces.append((a[i], a[j], b[j], b[i]))
    if cap_start:
        c = len(verts)
        verts.append((0.0, ring_specs[0][3], ring_specs[0][0]))
        for i in range(segments):
            faces.append((c, rings[0][(i + 1) % segments], rings[0][i]))
    if cap_end:
        c = len(verts)
        verts.append((0.0, ring_specs[-1][3], ring_specs[-1][0]))
        for i in range(segments):
            faces.append((c, rings[-1][i], rings[-1][(i + 1) % segments]))
    bverts = [tuple(C(*v)) for v in verts]
    o = new_mesh_obj(name, bverts, faces, mat)
    select_only(o)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    return o


# ----------------------------------------------------------------------------
# hand skeleton definition (right hand, contract space)
# ----------------------------------------------------------------------------
FINGER_DEFS = {
    "index": {
        "base": Vector((0.0295, 0.0015, 0.095)),
        "lengths": (0.040, 0.025, 0.020),
        "radii": (0.0095, 0.0085, 0.0076, 0.0062),
        "rest_deg": (8, 12, 8),
        "spread_deg": 4.0,
    },
    "middle": {
        "base": Vector((0.0085, 0.0020, 0.098)),
        "lengths": (0.044, 0.028, 0.0215),
        "radii": (0.0098, 0.0088, 0.0078, 0.0064),
        "rest_deg": (9, 13, 9),
        "spread_deg": 0.8,
    },
    "ring": {
        "base": Vector((-0.0145, 0.0015, 0.095)),
        "lengths": (0.0405, 0.026, 0.0205),
        "radii": (0.0093, 0.0083, 0.0074, 0.0061),
        "rest_deg": (11, 15, 9),
        "spread_deg": -3.8,
    },
    "pinky": {
        "base": Vector((-0.0330, 0.0005, 0.086)),
        "lengths": (0.032, 0.020, 0.018),
        "radii": (0.0084, 0.0075, 0.0067, 0.0055),
        "rest_deg": (12, 16, 10),
        "spread_deg": -9.0,
    },
}
THUMB_POINTS = [
    Vector((0.025, -0.006, 0.025)),
    Vector((0.044, -0.013, 0.058)),
    Vector((0.054, -0.020, 0.083)),
    Vector((0.059, -0.026, 0.106)),
]
THUMB_RADII = (0.0145, 0.0125, 0.0110, 0.0088)
THUMB_REST_DEG = (0, 0, 0)  # baked into explicit points


def rot_x(v, ang):
    c, s = math.cos(ang), math.sin(ang)
    return Vector((v.x, v.y * c - v.z * s, v.y * s + v.z * c))


def rot_y(v, ang):
    c, s = math.cos(ang), math.sin(ang)
    return Vector((v.x * c + v.z * s, v.y, -v.x * s + v.z * c))


def finger_chain_points(defn):
    """Return [p0, p1, p2, p3] joint positions in contract space."""
    base = defn["base"].copy()
    lengths = defn["lengths"]
    rest = [math.radians(a) for a in defn["rest_deg"]]
    spread = math.radians(defn["spread_deg"])
    pts = [base.copy()]
    p = base.copy()
    cum = 0.0
    for i, L in enumerate(lengths):
        cum += rest[i]
        d = Vector((0, 0, 1))
        d = rot_x(d, cum)
        d = rot_y(d, spread)
        p = p + d * L
        pts.append(p.copy())
    return pts


def thumb_chain_points():
    return [p.copy() for p in THUMB_POINTS]


# ----------------------------------------------------------------------------
# build one hand
# ----------------------------------------------------------------------------
def build_hand(side):
    """side = 'R' or 'L'. Returns (armature_obj, mesh_obj)."""
    sx = 1.0 if side == "R" else -1.0

    def mirror(p):
        return Vector((p.x * sx, p.y, p.z))

    suffix = "_" + side
    bone_names = {}
    bone_segments = []  # (bone_name, a_canonical, b_canonical, chain_id)

    # ---- gather chains ----
    chains = {}
    for fname, defn in FINGER_DEFS.items():
        pts = [mirror(p) for p in finger_chain_points(defn)]
        chains[fname] = {
            "points": pts,
            "radii": defn["radii"],
            "lengths": defn["lengths"],
            "rest_deg": defn["rest_deg"],
        }
    thumb_pts = [mirror(p) for p in thumb_chain_points()]
    chains["thumb"] = {
        "points": thumb_pts,
        "radii": THUMB_RADII,
        "lengths": [(thumb_pts[i + 1] - thumb_pts[i]).length for i in range(3)],
        "rest_deg": (0, 0, 0),
    }

    # ---- materials ----
    mat_skin = SKIN_MAT
    mat_nail = NAIL_MAT
    mat_sleeve = SLEEVE_MAT
    mat_cuff = CUFF_MAT

    # ---- raw skin parts ----
    parts = []

    # palm main body (ellipsoid + knuckle ridge)
    parts.append(uv_sphere("palm", (0.0, 0.0, 0.050), (0.042, 0.0155, 0.050), mat_skin, 24, 18))
    parts.append(uv_sphere("knuckle_ridge", (0.0, 0.0025, 0.082), (0.041, 0.0135, 0.024), mat_skin, 24, 16))
    # wrist: smooth taper from palm into the cuff so no bulb/tube seam shows
    parts.append(uv_sphere("wrist", (0.0, 0.0, 0.004), (0.0300, 0.0190, 0.0300), mat_skin, 20, 14))
    parts.append(uv_sphere("wrist_bridge", (0.0, 0.0, 0.018), (0.0325, 0.0165, 0.0270), mat_skin, 20, 14))
    parts.append(uv_sphere("wrist_core", (0.0, 0.0, -0.022), (0.0272, 0.0178, 0.0230), mat_skin, 18, 12))
    # thenar / hypothenar pads (palm side -Y)
    parts.append(uv_sphere("thenar", (0.0260 * sx, -0.0055, 0.040), (0.0195, 0.0140, 0.029), mat_skin, 18, 14, rot=(0.0, 0.0, -0.35 * sx)))
    parts.append(uv_sphere("hypothenar", (-0.0290 * sx, -0.0040, 0.043), (0.0150, 0.0120, 0.030), mat_skin, 18, 14, rot=(0.0, 0.0, 0.25 * sx)))
    # back-of-hand tendons / slight arch
    parts.append(uv_sphere("back_arch", (0.0, 0.0050, 0.058), (0.032, 0.0090, 0.027), mat_skin, 20, 14))

    # finger chains
    for fname, ch in chains.items():
        pts = ch["points"]
        radii = ch["radii"]
        if fname == "thumb":
            for i in range(3):
                parts.append(capsule_between(f"{fname}_seg{i}", pts[i], pts[i + 1], radii[i], radii[i + 1], mat_skin, 16, 4))
            for i in range(1, 4):
                parts.append(uv_sphere(f"{fname}_joint{i}", pts[i], (radii[i] * 1.03,) * 3, mat_skin, 14, 10))
            # fleshy thumb base blending into the thenar pad
            parts.append(uv_sphere("thumb_base_pad", (0.030 * sx, -0.007, 0.034), (0.0195, 0.0155, 0.026), mat_skin, 16, 12, rot=(0.0, 0.0, -0.45 * sx)))
            parts.append(uv_sphere("thumb_base_bridge", (0.022 * sx, -0.002, 0.028), (0.018, 0.015, 0.022), mat_skin, 16, 12))
        else:
            lengths = ch["lengths"]
            for i in range(3):
                parts.append(capsule_between(f"{fname}_seg{i}", pts[i], pts[i + 1], radii[i], radii[i + 1], mat_skin, 16, 4))
                # soft pad on the palm side of each phalanx
                mid = (pts[i] + pts[i + 1]) * 0.5
                d = (pts[i + 1] - pts[i]).normalized()
                padc = mid + Vector((0, -radii[i] * 0.55, 0))
                parts.append(uv_sphere(f"{fname}_pad{i}", padc, (radii[i] * 0.72, radii[i] * 0.45, lengths[i] * 0.40), mat_skin, 12, 10))
                # subtle knuckle bump on the back side at the proximal interphalangeal joint
                if i == 1:
                    knuckle = uv_sphere(f"{fname}_knuckle{i}", pts[i] + Vector((0, radii[i] * 0.20, 0)), (radii[i] * 0.78, radii[i] * 0.50, radii[i] * 0.65), mat_skin, 12, 10)
                    parts.append(knuckle)
            parts.append(uv_sphere(f"{fname}_tip", pts[3], (radii[3] * 0.98,) * 3, mat_skin, 12, 10))
            # knuckle housing on the back of the palm
            parts.append(uv_sphere(f"{fname}_base_bump", pts[0] + Vector((0, 0.0035, -0.004)), (radii[0] * 1.02, radii[0] * 0.80, radii[0] * 1.20), mat_skin, 14, 10))
        # webbing between adjacent fingers is provided by palm body; add small web pads
    # web pads between finger bases
    for a_name, b_name in (("index", "middle"), ("middle", "ring"), ("ring", "pinky")):
        pa = chains[a_name]["points"][0]
        pb = chains[b_name]["points"][0]
        mid = (pa + pb) * 0.5 + Vector((0, -0.001, 0.005))
        parts.append(uv_sphere(f"web_{a_name}_{b_name}", mid, (0.013, 0.0095, 0.014), mat_skin, 14, 10))

    skin_raw = join_objs(parts, f"Hand_{side}_SkinRaw")

    # ---- voxel remesh + smooth + decimate ----
    select_only(skin_raw)
    rm = skin_raw.modifiers.new("Remesh", "REMESH")
    rm.mode = "VOXEL"
    rm.voxel_size = 0.0016
    rm.use_smooth_shade = True
    apply_mod(skin_raw, rm)

    sm = skin_raw.modifiers.new("Smooth", "SMOOTH")
    sm.factor = 0.45
    sm.iterations = 3
    apply_mod(skin_raw, sm)

    # decimate to a game-friendly triangle budget (both hands < ~40k tris)
    tris_now = sum(max(1, len(p.vertices) - 2) for p in skin_raw.data.polygons)
    target_tris = 15000
    if tris_now > target_tris:
        dm = skin_raw.modifiers.new("Decimate", "DECIMATE")
        dm.ratio = max(0.05, target_tris / max(1, tris_now))
        dm.use_collapse_triangulate = True
        apply_mod(skin_raw, dm)
    now_tris = sum(max(1, len(p.vertices) - 2) for p in skin_raw.data.polygons)
    log(f"skin {side}: {now_tris} tris")

    # ---- finger crease detail (geometry, after decimate) ----
    # Shallow transverse grooves at the PIP/DIP joints make knuckles and finger
    # folds read under close-up light without changing the rig or triangle count.
    crease_joints = []
    for fname, ch in chains.items():
        pts = ch["points"]
        radii = ch["radii"]
        for ji in (1, 2):
            axis = (pts[ji + 1] - pts[ji])
            if axis.length < 1e-6:
                continue
            axis.normalize()
            crease_joints.append((pts[ji], axis, radii[ji]))
    if crease_joints:
        me = skin_raw.data
        for v in me.vertices:
            bc = Vector((v.co.x, v.co.z, -v.co.y))
            disp = Vector((0.0, 0.0, 0.0))
            for jp, axis, jr in crease_joints:
                rel = bc - jp
                along = rel.dot(axis)
                if abs(along) > 0.0045:
                    continue
                radial = rel - axis * (along)
                rd = radial.length
                if rd < 1e-5 or rd > jr * 1.25:
                    continue
                # only the surface of the owning finger, not inner volume
                if rd < jr * 0.55:
                    continue
                # two fine crease lines per joint, fading around the finger circumference
                g1 = math.exp(-((along + 0.00125) ** 2) / (2 * 0.00055 ** 2))
                g2 = math.exp(-((along - 0.00125) ** 2) / (2 * 0.00055 ** 2))
                fade = max(0.35, 1.0 - ((rd - jr) / (jr * 0.30)) ** 2) if rd > jr else 1.0
                depth = 0.00048 * (g1 + g2) * fade
                disp -= radial.normalized() * depth
            if disp.length_squared > 0:
                bc += disp
                v.co = Vector((bc.x, -bc.z, bc.y))
        me.update()

    # ---- vertex groups / weights ----
    group_names = [f"forearm{suffix}", f"hand{suffix}"]
    for fname in ("thumb", "index", "middle", "ring", "pinky"):
        for j in (1, 2, 3):
            group_names.append(f"{fname}_{j:02d}{suffix}")
    groups = {n: skin_raw.vertex_groups.new(name=n) for n in group_names}

    # bone segments in contract space for distance weighting
    segs = []
    segs.append(("forearm" + suffix, C(0, 0, -0.22), C(0, 0, -0.015), "forearm"))
    segs.append(("hand" + suffix, C(0, 0, -0.005), C(0, 0, 0.082), "hand"))
    for fname in ("thumb", "index", "middle", "ring", "pinky"):
        pts = chains[fname]["points"]
        for i in range(3):
            segs.append((f"{fname}_{i + 1:02d}{suffix}", C(*pts[i]), C(*pts[i + 1]), fname))

    # convert segments in canonical space again (we passed C -> Blender coords)
    # mesh verts are in Blender space; work in Blender space directly.
    def dist_point_seg(p, a, b):
        ab = b - a
        denom = ab.length_squared
        if denom < 1e-12:
            return (p - a).length, 0.0
        t = max(0.0, min(1.0, (p - a).dot(ab) / denom))
        q = a + ab * t
        return (p - q).length, t

    # precompute per-vertex weights
    weight_lists = []
    for v in skin_raw.data.vertices:
        p = v.co
        best = None
        best_d = 1e9
        for si, (bname, a, b, cid) in enumerate(segs):
            d, t = dist_point_seg(p, a, b)
            if d < best_d:
                best_d = d
                best = si
        bname, a, b, cid = segs[best]
        # candidate set: same chain + palm/forearm; if palm/forearm, allow all proximal finger bones
        cand = []
        for si, (bn, sa, sb, scid) in enumerate(segs):
            if cid in ("hand", "forearm"):
                if scid in ("hand", "forearm") or bn.endswith("_01" + suffix):
                    cand.append(si)
            else:
                if scid == cid or scid in ("hand", "forearm"):
                    cand.append(si)
        wl = []
        for si in cand:
            bn, sa, sb, scid = segs[si]
            d, t = dist_point_seg(p, sa, sb)
            # smooth kernel; strong enough to blend across knuckle joints
            w = 1.0 / ((d + 0.0025) ** 4)
            # restrict forearm bone from dominating the palm
            if scid == "forearm" and (-p.y) > 0.035:
                w = 0.0
            if scid == "hand" and cid not in ("hand", "forearm"):
                w *= 0.55
            if w > 0:
                wl.append((bn, w))
        # Blend across the knuckle line, rather than letting the nearest
        # phalanx pull a whole strip of palm along when closing the fist.
        if cid not in ("hand", "forearm") and bname.endswith("_01" + suffix):
            axis = (b - a).normalized()
            t = max(0.0, min(1.0, 0.5 + (p - a).dot(axis) / 0.034))
            palm = 1.0 - t * t * (3 - 2 * t)
            wl = [(bn, w) for bn, w in wl if bn != "hand" + suffix]
            total = sum(w for _, w in wl)
            wl = [(bn, w * (1 - palm)) for bn, w in wl]
            wl.append(("hand" + suffix, total * palm))
        wl.sort(key=lambda x: -x[1])
        wl = wl[:4]
        tot = sum(w for _, w in wl)
        if tot <= 0:
            wl = [(bname, 1.0)]
            tot = 1.0
        weight_lists.append([(bn, w / tot) for bn, w in wl])

    # Keep the wrist skin with the palm when extending the desktop sleeve.
    for vi, wl in enumerate(weight_lists):
        for bn, w in wl:
            if w > 1e-4:
                group = "hand" + suffix if bn == "forearm" + suffix else bn
                groups[group].add([vi], w, "ADD")

    # ---- nails ----
    nail_parts = []
    for fname in ("thumb", "index", "middle", "ring", "pinky"):
        ch = chains[fname]
        pts = ch["points"]
        radii = ch["radii"]
        p2, p3 = pts[2], pts[3]
        axis = (p3 - p2)
        L = axis.length
        zdir = axis.normalized()
        # back normal: canonical +Y projected perpendicular to zdir
        yref = Vector((0, 1, 0))
        xdir = yref.cross(zdir)
        if xdir.length < 1e-4:
            xdir = Vector((1, 0, 0))
        xdir.normalize()
        ydir = zdir.cross(xdir).normalized()
        # nail center near the distal tip, on the back side
        if fname == "thumb":
            frac = 0.58
            width = 0.0110
            length = 0.0175
            thick = 0.0011
        else:
            size_scale = 0.86 if fname == "pinky" else 1.0
            if fname == "middle":
                size_scale = 1.06
            frac = 0.58
            width = 0.0094 * size_scale
            length = 0.0134 * size_scale
            thick = 0.0010
        rad_at = radii[2] * (1 - frac) + radii[3] * frac
        # Find the actual dorsal skin surface under the nail footprint (after
        # voxel remesh/smoothing the surface can sit a little above the ideal
        # capsule radius), then seat the nail half-embedded on top of it.
        base_c = p2 + axis * frac
        max_dy = rad_at
        inv_m = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0))).inverted()
        for sv in skin_raw.data.vertices:
            bv = inv_m @ sv.co
            rel = bv - base_c
            dx = rel.dot(xdir)
            dz = rel.dot(zdir)
            if abs(dx) <= width * 0.62 and abs(dz) <= length * 0.58 + 0.0035:
                dy = rel.dot(ydir)
                if dy > max_dy:
                    max_dy = dy
        center = base_c + ydir * (min(max_dy, rad_at + 0.0007) - 0.00065)
        # build an ellipsoid oriented along (xdir, ydir, zdir) in contract space
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1.0)
        # slightly flattened domed nail: ellipsoid with flat-ish back
        S = Matrix.Diagonal((width * 0.5, thick, length * 0.5, 1.0))
        R = Matrix((
            (xdir.x, ydir.x, zdir.x, 0),
            (xdir.y, ydir.y, zdir.y, 0),
            (xdir.z, ydir.z, zdir.z, 0),
            (0, 0, 0, 1),
        ))
        T = Matrix.Translation(center)
        conv = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
        M = conv @ T @ R @ S
        bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
        me = bpy.data.meshes.new(f"nail_{fname}_{side}")
        bm.to_mesh(me)
        bm.free()
        no = bpy.data.objects.new(f"nail_{fname}_{side}", me)
        bpy.context.collection.objects.link(no)
        me.materials.append(mat_nail)
        for poly in me.polygons:
            poly.use_smooth = True
        ng = no.vertex_groups.new(name=f"{fname}_03{suffix}")
        ng.add(list(range(len(me.vertices))), 1.0, "REPLACE")
        nail_parts.append(no)
    nails = join_objs(nail_parts, f"Hand_{side}_Nails")
    # ---- sleeve (forearm jacket + ribbed cuff) ----
    # Sleeve extends from wrist back toward the elbow (-Z contract).
    # Cuff: ribbed open cylinder around wrist; sleeve: tapered body.
    sleeve_parts = []
    # snug ribbed cuff: wide where it meets the sleeve, hugging the wrist at the
    # rim so the skin emerges from the fabric without a visible tube seam.
    rib_specs = []
    n_ribs = 14
    z0, z1 = -0.056, 0.012
    for i in range(n_ribs + 1):
        t = i / n_ribs  # 0 = sleeve junction, 1 = wrist rim
        z = z0 + (z1 - z0) * t
        base_rx = 0.0382 - 0.0062 * (t ** 0.85)
        base_ry = 0.0300 - 0.0084 * (t ** 0.85)
        bulge = 0.0011 if i % 2 == 0 else 0.0
        # rolled rim: tiny extra turnaround at the wrist edge
        if i == n_ribs:
            base_rx -= 0.0006
            base_ry -= 0.0006
            bulge = 0.0007
        rib_specs.append((z, base_rx + bulge, base_ry + bulge, 0.0))
    dense_specs = []
    for i in range(len(rib_specs) - 1):
        a = rib_specs[i]
        b = rib_specs[i + 1]
        dense_specs.append(a)
        dense_specs.append(((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5 * 0.968, (a[2] + b[2]) * 0.5 * 0.968, 0.0))
    dense_specs.append(rib_specs[-1])
    cuff = loft_ring_mesh(f"cuff_{side}", dense_specs, mat_cuff, segments=36, cap_start=False, cap_end=False)
    # solid thickness: solidify modifier
    select_only(cuff)
    sol = cuff.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.0032
    sol.offset = 0.0
    apply_mod(cuff, sol)
    sleeve_parts.append(cuff)

    # sleeve body widening toward elbow, with fabric folds
    body_specs = []
    n_body = 22
    zb0, zb1 = -0.215, -0.047
    for i in range(n_body + 1):
        t = i / n_body  # 0 at elbow end, 1 at cuff
        z = zb0 + (zb1 - zb0) * t
        # radius grows toward elbow (t=0)
        rx = 0.0500 - 0.0140 * t
        ry = 0.0415 - 0.0125 * t
        # subtle cloth folds
        rx += 0.0013 * math.sin(t * 17.0) * (1 - t * 0.5)
        ry += 0.0010 * math.sin(t * 13.0 + 1.2) * (1 - t * 0.5)
        # slight droop/center offset
        cy = 0.0012 * math.sin(t * 9.0)
        body_specs.append((z, rx, ry, cy))
    body = loft_ring_mesh(f"sleeve_{side}", body_specs, mat_sleeve, segments=36, cap_start=True, cap_end=False)
    # dark inner cap at elbow end to avoid seeing through
    sleeve_parts.append(body)
    # inner dark lining at cuff/elbow
    inner = loft_ring_mesh(
        f"sleeve_inner_{side}",
        [(-0.216, 0.043, 0.035, 0.0), (-0.210, 0.045, 0.037, 0.0)],
        mat_cuff,
        segments=28,
        cap_start=True,
        cap_end=True,
    )
    sleeve_parts.append(inner)
    sleeve = join_objs(sleeve_parts, f"Hand_{side}_Sleeve")
    # The cuff stays on the wrist. Blend down the sleeve to the elbow
    # so a desktop reach can extend the jacket without stretching the hand.
    fg = sleeve.vertex_groups.new(name=f"forearm{suffix}")
    hg = sleeve.vertex_groups.new(name=f"hand{suffix}")
    for v in sleeve.data.vertices:
        t = min(1.0, max(0.0, (v.co.y - 0.057) / 0.153))
        fg.add([v.index], t, "REPLACE")
        hg.add([v.index], 1 - t, "REPLACE")

    # ---- join skin + nails + sleeve ----
    final_mesh = join_objs([skin_raw, nails, sleeve], f"Hand_{side}_Mesh")
    # smooth shading all
    for p in final_mesh.data.polygons:
        p.use_smooth = True
    # material slots: ensure skin, nail, sleeve, cuff all present
    existing = [m.name for m in final_mesh.data.materials if m]
    for m in (mat_skin, mat_nail, mat_sleeve, mat_cuff):
        if m.name not in existing:
            final_mesh.data.materials.append(m)

    # UV unwrap for skin/fabric textures
    select_only(final_mesh)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.012, correct_aspect=True)
    bpy.ops.object.mode_set(mode="OBJECT")

    # ---- armature ----
    arm_data = bpy.data.armatures.new(f"Hand_{side}_Rig")
    arm = bpy.data.objects.new(f"Hand_{side}_Rig", arm_data)
    bpy.context.collection.objects.link(arm)
    arm.location = (0, 0, 0)
    select_only(arm)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones

    def add_bone(name, head_c, tail_c, parent=None, connect=False, roll_vec=(0, 0, -1)):
        b = eb.new(name)
        b.head = C(*head_c)
        b.tail = C(*tail_c)
        if parent is not None:
            b.parent = eb[parent]
            b.use_connect = connect
        b.use_deform = True
        try:
            b.align_roll(Vector(roll_vec))
        except Exception:
            pass
        return b

    # forearm bone from elbow side toward wrist, then palm bone
    add_bone(f"forearm{suffix}", (0, 0, -0.24), (0, 0, -0.012), None, False, (0, 0, 1))
    add_bone(f"hand{suffix}", (0, 0, -0.006), (0, 0, 0.080), f"forearm{suffix}", False, (0, 0, 1))

    for fname in ("thumb", "index", "middle", "ring", "pinky"):
        pts = chains[fname]["points"]
        for i in range(3):
            bname = f"{fname}_{i + 1:02d}{suffix}"
            parent = f"hand{suffix}" if i == 0 else f"{fname}_{i:02d}{suffix}"
            # align_roll to palm side (-Z in Blender = -Y contract)
            b = add_bone(bname, tuple(pts[i]), tuple(pts[i + 1]), parent, i > 0, roll_vec=(0, 0, -1))
    bpy.ops.object.mode_set(mode="OBJECT")

    # parent mesh to armature
    final_mesh.parent = arm
    mod = final_mesh.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    mod.use_vertex_groups = True

    # explicitly bind bone hierarchy sanity
    arm.select_set(True)
    final_mesh.select_set(True)
    bpy.context.view_layer.objects.active = arm
    return arm, final_mesh


# ----------------------------------------------------------------------------
# preview render
# ----------------------------------------------------------------------------
def render_previews(arms, meshes):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24 if QUICK else 64
    try:
        scene.cycles.use_denoising = True
    except Exception:
        pass
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "Filmic"
    scene.view_settings.look = "Medium High Contrast"

    # dark warm studio background
    world = bpy.data.worlds.get("World") or bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.02, 0.024, 0.022, 1.0)
    bg.inputs["Strength"].default_value = 1.0

    # lights
    def add_area(name, loc, rot_deg, energy, size, color=(1, 0.82, 0.64)):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        bpy.context.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = Euler(tuple(math.radians(a) for a in rot_deg), "XYZ")
        return lo

    lights = []
    lights.append(add_area("Key", (0.55, -0.65, 0.85), (48, 0, 35), 34, 0.7, (1.0, 0.86, 0.72)))
    lights.append(add_area("Fill", (-0.7, 0.45, 0.55), (65, 0, -135), 12, 0.9, (0.72, 0.80, 0.95)))
    lights.append(add_area("Rim", (0.0, 0.95, 0.7), (-105, 0, 0), 22, 0.6, (1.0, 0.72, 0.48)))

    # backdrop plane
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=2, y_segments=2, size=2.5)
    me = bpy.data.meshes.new("Backdrop")
    bm.to_mesh(me)
    bm.free()
    bd = bpy.data.objects.new("Backdrop", me)
    bpy.context.collection.objects.link(bd)
    bd.location = (0, 0.04, -0.02)
    bdm = bpy.data.materials.new("BackdropMat")
    bdm.use_nodes = True
    bdn = bdm.node_tree.nodes["Principled BSDF"]
    bdn.inputs["Base Color"].default_value = (0.045, 0.050, 0.045, 1)
    bdn.inputs["Roughness"].default_value = 0.85
    me.materials.append(bdm)

    # camera
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 68
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    # Top-down catalog view: contract axes leave the back of the hand on +Z
    # (world up) and fingers toward -Y. Place the hands side by side on the
    # backdrop, fingers pointing toward the top of the frame.
    for arm in arms:
        side = arm.name.split("_")[1]
        arm.location = Vector((0.08 * (1 if side == "R" else -1), 0.0, 0.0))

    cam.location = (0.0, 0.038, 0.95)
    cam.rotation_euler = Euler((0.0, 0.0, math.pi), "XYZ")
    cam_data.lens = 48
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 768
    scene.render.resolution_percentage = 100
    scene.render.filepath = PREVIEW_PATH
    log("rendering preview", PREVIEW_PATH)
    bpy.ops.render.render(write_still=True)

    # close-up of the right hand: back of hand, knuckles, fingers and nails
    cam.location = (0.065, -0.105, 0.36)
    cam.rotation_euler = Euler((math.radians(6), 0.0, math.pi), "XYZ")
    cam_data.lens = 64
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 768
    scene.render.filepath = CLOSEUP_PATH
    log("rendering closeup", CLOSEUP_PATH)
    bpy.ops.render.render(write_still=True)

    # cleanup preview objects so they are not exported
    for o in [cam, bd] + lights:
        bpy.data.objects.remove(o, do_unlink=True)


# ----------------------------------------------------------------------------
def main():
    clear_scene()
    generate_textures()

    skin_albedo = load_image("skin_albedo.png", "sRGB")
    skin_normal = load_image("skin_normal.png", "Non-Color")
    skin_orm = load_image("skin_orm.png", "Non-Color")
    fabric_albedo = load_image("fabric_albedo.png", "sRGB")
    fabric_normal = load_image("fabric_normal.png", "Non-Color")
    fabric_orm = load_image("fabric_orm.png", "Non-Color")

    global SKIN_MAT, NAIL_MAT, SLEEVE_MAT, CUFF_MAT
    SKIN_MAT = build_pbr_material("Hands_Skin_Mat", skin_albedo, skin_normal, skin_orm)
    bs = SKIN_MAT.node_tree.nodes["Principled BSDF"]
    if "Subsurface Weight" in bs.inputs:
        bs.inputs["Subsurface Weight"].default_value = 0.05
        bs.inputs["Subsurface Radius"].default_value = (0.010, 0.005, 0.003)
    NAIL_MAT = make_simple_material("Hands_Nail_Mat", (0.38, 0.20, 0.16), rough=0.36)
    SLEEVE_MAT = build_pbr_material("Hands_Sleeve_Mat", fabric_albedo, fabric_normal, fabric_orm)
    CUFF_MAT = build_pbr_material("Hands_Cuff_Mat", fabric_albedo, fabric_normal, fabric_orm)
    # cuff slightly darker than sleeve
    try:
        bs_cuff = CUFF_MAT.node_tree.nodes["Principled BSDF"]
        mix = CUFF_MAT.node_tree.nodes.new("ShaderNodeMixRGB")
        mix.blend_type = "MULTIPLY"
        mix.inputs["Fac"].default_value = 0.45
        mix.inputs["Color2"].default_value = (0.55, 0.50, 0.40, 1.0)
        # link albedo texture to mix color1, mix to base color
        tex = None
        for n in CUFF_MAT.node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image == fabric_albedo:
                tex = n
                break
        if tex:
            CUFF_MAT.node_tree.links.new(tex.outputs["Color"], mix.inputs["Color1"])
            CUFF_MAT.node_tree.links.new(mix.outputs["Color"], bs_cuff.inputs["Base Color"])
    except Exception as exc:
        log("cuff tint skipped:", exc)

    arms = []
    meshes = []
    for side in ("R", "L"):
        arm, mesh = build_hand(side)
        arms.append(arm)
        meshes.append(mesh)

    # export GLB
    bpy.ops.object.select_all(action="DESELECT")
    for o in arms + meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = arms[0]

    export_kwargs = dict(
        filepath=GLB_PATH,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_animations=False,
        export_skins=True,
        export_all_influences=False,
        export_def_bones=False,
        export_morph=False,
        export_lights=False,
        export_cameras=False,
        export_materials="EXPORT",
        export_image_format="AUTO",
    )
    log("exporting GLB", GLB_PATH)
    try:
        bpy.ops.export_scene.gltf(**export_kwargs)
    except TypeError as exc:
        log("gltf export TypeError, retrying without optional args:", exc)
        for k in ("export_def_bones",):
            export_kwargs.pop(k, None)
        bpy.ops.export_scene.gltf(**export_kwargs)
    log("GLB size MB:", round(os.path.getsize(GLB_PATH) / 1048576.0, 2))

    if os.environ.get("HANDS_NO_RENDER") != "1":
        render_previews(arms, meshes)
    log("done")


if __name__ == "__main__":
    main()
