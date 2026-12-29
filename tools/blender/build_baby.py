#!/usr/bin/env python3
"""
Procedural builder for the «ПУПС» reborn baby doll asset (public/models/pups.glb).

Run headless:
    blender -b -P tools/blender/build_baby.py

Creates from scratch:
  - public/models/pups.glb        (skinned doll, 6 animation clips, PBR textures)
  - docs/assets/pups_preview.png  (full body render)
  - docs/assets/pups_face.png     (portrait render)

Coordinate convention (Blender, Z up; glTF exporter converts to Y up):
  +X = doll's left (.L), +Y = toward head, +Z = face up / out of the floor.
  glTF: Y = Blender Z, Z = -Blender Y  ->  face +Y, head -Z, feet +Z, back y=0.
"""

import bpy
import bmesh
import math
import os
import random
import struct
import sys
import tempfile
import time
import zlib
from mathutils import Vector, Euler, Matrix
from mathutils.bvhtree import BVHTree
from mathutils import noise as mnoise

try:
    import numpy as np
except Exception:
    np = None

D = math.radians
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
GLB_PATH = os.path.join(ROOT, "public", "models", "pups.glb")
PREVIEW_PATH = os.path.join(ROOT, "docs", "assets", "pups_preview.png")
FACE_PATH = os.path.join(ROOT, "docs", "assets", "pups_face.png")
QUICK = os.environ.get("PUPS_QUICK", "0") == "1"
SEED = 7
random.seed(SEED)

if np is not None:
    rng = np.random.default_rng(SEED)

os.makedirs(os.path.dirname(GLB_PATH), exist_ok=True)
os.makedirs(os.path.dirname(PREVIEW_PATH), exist_ok=True)

T0 = time.time()


def log(*a):
    print("[pups %6.1fs]" % (time.time() - T0), *a, flush=True)


# ----------------------------------------------------------------------------
# generic helpers
# ----------------------------------------------------------------------------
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


def mat_simple(name, color, rough=0.5, metallic=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1.0)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metallic
    return m


def select_only(o):
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o


def apply_mod(o, mod):
    select_only(o)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def apply_transforms(o):
    select_only(o)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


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


def voxel_remesh_obj(o, voxel, smooth_iter=2):
    apply_transforms(o)
    m = o.modifiers.new("Remesh", "REMESH")
    m.mode = "VOXEL"
    m.voxel_size = voxel
    m.use_smooth_shade = True
    apply_mod(o, m)
    if smooth_iter:
        s = o.modifiers.new("Smooth", "SMOOTH")
        s.factor = 0.5
        s.iterations = smooth_iter
        apply_mod(o, s)
    bpy.ops.object.shade_smooth()


def gauss(d, s):
    return math.exp(-(d * d) / (s * s))


def smoothstep(a, b, x):
    if a == b:
        return 0.0 if x < a else 1.0
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


def add_ellipsoid_part(parts, loc, radii, rot=(0, 0, 0), segs=20, rings=14):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=1, location=loc)
    o = bpy.context.object
    o.scale = radii
    o.rotation_euler = Euler(rot)
    parts.append(o)
    return o


def add_oriented_ellipsoid(parts, center, radii, axes, segs=18, rings=12):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=1, location=center)
    o = bpy.context.object
    M = Matrix((axes[0], axes[1], axes[2])).transposed().to_4x4()
    M.translation = center
    o.matrix_world = M @ Matrix.Diagonal((*radii, 1.0))
    apply_transforms(o)
    parts.append(o)


def catmull_rom(ctrl, n_per_seg=8):
    pts = [Vector(c) for c in ctrl]
    if len(pts) == 2:
        return [pts[0].lerp(pts[1], i / n_per_seg) for i in range(n_per_seg + 1)]
    P = [pts[0] + (pts[0] - pts[1])] + pts + [pts[-1] + (pts[-1] - pts[-2])]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for j in range(n_per_seg):
            t = j / n_per_seg
            t2 = t * t
            t3 = t2 * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(pts[-1])
    return out


def interp_radii(vals, n_per_seg=8):
    out = []
    n = len(vals)
    for i in range(n - 1):
        for j in range(n_per_seg):
            t = j / n_per_seg
            ts = 0.5 - 0.5 * math.cos(t * math.pi)
            out.append(vals[i] * (1 - ts) + vals[i + 1] * ts)
    out.append(vals[-1])
    return out


def tube_mesh(points, radii, mat=None, sides=16, name="Tube", caps=True):
    verts = []
    faces = []
    n = len(points)
    tangents = []
    for i in range(n):
        if i == 0:
            t = points[1] - points[0]
        elif i == n - 1:
            t = points[-1] - points[-2]
        else:
            t = points[i + 1] - points[i - 1]
        tangents.append(t.normalized())
    ref = Vector((0, 0, 1))
    if abs(tangents[0].dot(ref)) > 0.9:
        ref = Vector((0, 1, 0))
    u = tangents[0].cross(ref).normalized()
    v = tangents[0].cross(u).normalized()
    for i in range(n):
        if i > 0:
            axis = tangents[i - 1].cross(tangents[i])
            if axis.length > 1e-8:
                angle = tangents[i - 1].angle(tangents[i])
                Rm = Matrix.Rotation(angle, 3, axis.normalized())
                u = (Rm @ u).normalized()
            v = tangents[i].cross(u).normalized()
            u = v.cross(tangents[i]).normalized()
        r = radii[i]
        for k in range(sides):
            a = 2 * math.pi * k / sides
            verts.append(points[i] + (u * math.cos(a) + v * math.sin(a)) * r)
    for i in range(n - 1):
        for k in range(sides):
            a = i * sides + k
            b = i * sides + (k + 1) % sides
            c = (i + 1) * sides + (k + 1) % sides
            d = (i + 1) * sides + k
            faces.append((a, b, c, d))
    if caps:
        faces.append(tuple(range(sides - 1, -1, -1)))
        faces.append(tuple((n - 1) * sides + k for k in range(sides)))
    return new_mesh_obj(name, verts, faces, mat)


def add_cloth_folds(o, amp=0.0012, scale=32.0, seed_off=0.0):
    me = o.data
    me.update()
    for v in me.vertices:
        n = v.normal
        p = v.co
        f = mnoise.noise(Vector((p.x * scale + seed_off, p.y * scale + seed_off * 1.7, p.z * scale + seed_off * 0.3)))
        v.co = p + n * (f * amp)
    me.update()


# ----------------------------------------------------------------------------
# scene reset
# ----------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 24
scene.render.fps_base = 1.0

# ----------------------------------------------------------------------------
# materials (base / bake helpers)
# ----------------------------------------------------------------------------
# placeholder materials; final ones are created after texture baking
mat_skin_base = mat_simple("Pups_Skin_Mat", (0.80, 0.50, 0.36), 0.42)
mat_fabric_base = mat_simple("Pups_Onesie_Mat", (0.35, 0.51, 0.66), 0.82)
mat_rib = mat_simple("Pups_Rib_Mat", (0.155, 0.292, 0.445), 0.86)
mat_snap = mat_simple("Pups_Snap_Mat", (0.85, 0.79, 0.68), 0.25)
mat_lip = mat_simple("Pups_Lips_Mat", (0.52, 0.13, 0.14), 0.32)
mat_mline = mat_simple("Pups_MouthLine_Mat", (0.18, 0.045, 0.045), 0.45)
mat_hair = mat_simple("Pups_Hair_Mat", (0.035, 0.020, 0.012), 0.42)
mat_brow = mat_simple("Pups_Brow_Mat", (0.12, 0.065, 0.035), 0.55)
mat_lash = mat_simple("Pups_Lash_Mat", (0.025, 0.015, 0.010), 0.45)
mat_eye = bpy.data.materials.new("Pups_Eye_Mat")
mat_eye.use_nodes = True
mat_eye.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.05

# ----------------------------------------------------------------------------
# HEAD
# ----------------------------------------------------------------------------
log("building head")
mb = bpy.data.metaballs.new("MB")
mb.resolution = 0.0023
mb.render_resolution = 0.0023
mb.threshold = 0.6
mbo = bpy.data.objects.new("MB", mb)
bpy.context.collection.objects.link(mbo)
K = 1.37


def mell(loc, radii, stiff=2.0):
    e = mb.elements.new(type="ELLIPSOID")
    e.co = loc
    e.radius = 1.0
    e.stiffness = stiff
    e.size_x, e.size_y, e.size_z = [r * K for r in radii]


mell((0, 0.226, 0.070), (0.058, 0.060, 0.060))       # cranium
mell((0, 0.242, 0.094), (0.040, 0.026, 0.028))       # forehead
mell((0, 0.196, 0.080), (0.046, 0.044, 0.040))       # midface
mell((0, 0.172, 0.076), (0.034, 0.028, 0.032))       # jaw
mell((0.026, 0.183, 0.085), (0.026, 0.027, 0.025))   # cheek L
mell((-0.026, 0.183, 0.085), (0.026, 0.027, 0.025))  # cheek R
mell((0, 0.152, 0.080), (0.018, 0.015, 0.018))       # chin
mell((0, 0.207, 0.117), (0.0042, 0.014, 0.0080))     # nose bridge
mell((0, 0.194, 0.127), (0.0076, 0.0076, 0.0082))    # nose tip
mell((0.0056, 0.191, 0.121), (0.0042, 0.0048, 0.0044))   # wing L
mell((-0.0056, 0.191, 0.121), (0.0042, 0.0048, 0.0044))  # wing R
mell((0, 0.128, 0.070), (0.023, 0.030, 0.024))       # neck (chubby)
bpy.context.view_layer.update()
deps = bpy.context.evaluated_depsgraph_get()
me = bpy.data.meshes.new_from_object(mbo.evaluated_get(deps))
head = bpy.data.objects.new("Head", me)
bpy.context.collection.objects.link(head)
bpy.data.objects.remove(mbo)
voxel_remesh_obj(head, 0.0028, 2)

# soft sculpt: philtrum, nostrils
for v in head.data.vertices:
    co = v.co
    dph = math.hypot(co.x, co.y - 0.183)
    if dph < 0.007 and co.z > 0.10:
        co.z -= 0.0014 * gauss(dph, 0.0026)
    for nx in (-0.0036, 0.0036):
        dno = math.hypot(co.x - nx, co.y - 0.192)
        if dno < 0.0035 and co.z > 0.118:
            co.z -= 0.0020 * gauss(dno, 0.0014)
head.data.update()

bvh = BVHTree.FromPolygons([v.co.copy() for v in head.data.vertices], [tuple(p.vertices) for p in head.data.polygons])


def surface_z(x, y, default=0.11):
    hit = bvh.ray_cast(Vector((x, y, 0.4)), Vector((0, 0, -1)))
    return hit[0].z if hit[0] is not None else default


def surface_x(y, z, default=0.055):
    hit = bvh.ray_cast(Vector((0.4, y, z)), Vector((-1, 0, 0)))
    return hit[0].x if hit[0] is not None else default


R_EYE = 0.0138
PROTRUDE = 0.0032
LID_R = R_EYE + 0.0004
LID_THICK = 0.0004
CAV_R = LID_R + LID_THICK - 0.0001
PHIMAX = 0.82
TH_C = -0.02
HALFOPEN = 0.48

eyeL = Vector((0.0235, 0.204, 0.0))
eyeR = Vector((-0.0235, 0.204, 0.0))
eyeL.z = surface_z(eyeL.x, eyeL.y) - R_EYE + PROTRUDE
eyeR.z = surface_z(eyeR.x, eyeR.y) - R_EYE + PROTRUDE

# carve eye sockets
for ec in (eyeL, eyeR):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=20, radius=CAV_R, location=ec)
    cutter = bpy.context.object
    bm = head.modifiers.new("Bool", "BOOLEAN")
    bm.operation = "DIFFERENCE"
    bm.solver = "EXACT"
    bm.object = cutter
    apply_mod(head, bm)
    bpy.data.objects.remove(cutter)
head.data.materials.append(mat_skin_base)
select_only(head)
bpy.ops.object.shade_smooth()

# ears (base + helix rim + lobe)
ear_objs = []
for sx in (1, -1):
    earx = surface_x(0.202, 0.064) - 0.0015
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=1, location=(sx * earx, 0.202, 0.064))
    ear = bpy.context.object
    ear.scale = (0.0042, 0.0138, 0.0092)
    ear.rotation_euler = (D(sx * 10), D(sx * -10), D(0))
    apply_transforms(ear)
    for v in ear.data.vertices:
        if (v.co.x - sx * earx) * sx > 0:
            d = math.hypot(v.co.y - 0.200, v.co.z - 0.063)
            if d < 0.010:
                v.co.x -= sx * 0.0032 * gauss(d, 0.0042)
    ear.data.update()
    for p in ear.data.polygons:
        p.use_smooth = True
    ear.data.materials.append(mat_skin_base)
    ear_objs.append(ear)
    pts = []
    rad = []
    for i in range(15):
        a = D(-30 + 250 * i / 14)
        cy = 0.202 + 0.0122 * math.cos(a)
        cz = 0.064 + 0.0080 * math.sin(a)
        cx = sx * (earx + 0.0022 + 0.0012 * math.sin(a * 0.5))
        pts.append(Vector((cx, cy, cz)))
        rad.append(0.00135 * (0.55 + 0.45 * math.sin(math.pi * i / 14) ** 0.5))
    rim = tube_mesh(pts, rad, mat_skin_base, sides=6, name="EarRim")
    ear_objs.append(rim)
    add_ellipsoid_part(ear_objs, (sx * earx, 0.1895, 0.0615), (0.0036, 0.0042, 0.0046), segs=16, rings=10)
    ear_objs[-1].data.materials.append(mat_skin_base)
head_all = join_objs([head] + ear_objs, "HeadAll")

# eyes
eye_objs = []
for sx, ec in ((1, eyeL), (-1, eyeR)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=30, ring_count=20, radius=R_EYE, location=ec)
    o = bpy.context.object
    o.name = "EyeL" if sx > 0 else "EyeR"
    uv = o.data.uv_layers.active
    scale = 1.0 / (2.3 * R_EYE)
    for poly in o.data.polygons:
        for li in poly.loop_indices:
            vi = o.data.loops[li].vertex_index
            co = o.data.vertices[vi].co
            uv.data[li].uv = (0.5 + co.x * scale, 0.5 + co.y * scale)
    for p in o.data.polygons:
        p.use_smooth = True
    o.data.materials.append(mat_eye)
    eye_objs.append(o)

# eyelids (shells with almond aperture)
def lid_patch(name, ec, upper=True):
    def theta_ap(phi):
        t = max(0.0, 1.0 - (phi / PHIMAX) ** 2)
        return TH_C + (1 if upper else -1) * HALFOPEN * (t ** 0.62)

    nphi, nth = 26, 6
    phis = [(-2.75 + 5.50 * i / (nphi - 1)) for i in range(nphi)]
    verts = []
    faces = []
    for i, phi in enumerate(phis):
        th0 = theta_ap(phi) if abs(phi) <= PHIMAX else TH_C
        th1 = math.pi / 2 - 0.02 if upper else -(math.pi / 2 - 0.02)
        for j in range(nth):
            t = j / (nth - 1)
            th = th0 + (th1 - th0) * t
            x = math.sin(phi) * math.cos(th) * LID_R
            y = math.sin(th) * LID_R
            z = math.cos(phi) * math.cos(th) * LID_R
            verts.append((ec.x + x, ec.y + y, ec.z + z))
    for i in range(nphi - 1):
        for j in range(nth - 1):
            a = i * nth + j
            b = (i + 1) * nth + j
            c = (i + 1) * nth + j + 1
            d = i * nth + j + 1
            faces.append((a, b, c, d) if upper else (a, d, c, b))
    o = new_mesh_obj(name, verts, faces, mat_skin_base)
    sol = o.modifiers.new("Sol", "SOLIDIFY")
    sol.thickness = LID_THICK
    sol.offset = 1.0
    apply_mod(o, sol)
    select_only(o)
    bpy.ops.object.shade_smooth()
    return o


lid_up_objs = []
lid_lo_objs = []
for sx, ec, sname in ((1, eyeL, "L"), (-1, eyeR, "R")):
    lid_up_objs.append(lid_patch("LidUp_" + sname, ec, True))
    lid_lo_objs.append(lid_patch("LidLo_" + sname, ec, False))

# brows + lashes
brow_objs = []
lash_objs = {1: [], -1: []}
for sx in (1, -1):
    pts = []
    rad = []
    for i in range(13):
        t = i / 12
        x = sx * (0.0105 + 0.027 * t)
        y = 0.2235 + 0.0042 * math.sin(t * math.pi) + 0.0015 * t
        z = surface_z(x, y, 0.124) + 0.0007
        pts.append(Vector((x, y, z)))
        rad.append(0.00115 * (0.30 + 0.70 * math.sin(math.pi * min(1, t * 1.02 + 0.04)) ** 0.6))
    brow_objs.append(tube_mesh(pts, rad, mat_brow, sides=6, name="Brow"))
for sx, ec in ((1, eyeL), (-1, eyeR)):
    Rl = LID_R + LID_THICK
    for k in range(10):
        phi = -0.58 + 1.16 * k / 9
        t = max(0.0, 1.0 - (phi / PHIMAX) ** 2)
        th = TH_C + HALFOPEN * (t ** 0.62)
        d = Vector((math.sin(phi) * math.cos(th), math.sin(th), math.cos(phi) * math.cos(th)))
        p0 = Vector(ec) + d * Rl
        ldir = (d + Vector((0, 0.35, 0.75))).normalized()
        L = 0.0030 * (0.65 + 0.35 * math.sin(math.pi * (k / 9 * 0.8 + 0.1)))
        pts = [p0, p0 + ldir * L * 0.5, p0 + ldir * L + Vector((0, 0.0004, 0.0003))]
        lash_objs[sx].append(tube_mesh(pts, [0.00028, 0.00022, 0.00004], mat_lash, sides=4, name="Lash"))

# lips
def lip_mesh(name, upper=True):
    halfw = 0.0140
    y_m = 0.172
    n_u = 14
    n_v = 6
    verts = []
    faces = []
    for i in range(n_u):
        u = -1 + 2 * i / (n_u - 1)
        x = u * halfw
        w = max(0.0, 1 - u * u) ** 0.6
        yc = y_m + 0.0026 * (u * u)
        zs = surface_z(x, yc, 0.11)
        if upper:
            bow = math.exp(-((abs(u) - 0.28) / 0.22) ** 2)
            ry = 0.0019 * (0.10 + 0.90 * w) * (1.0 + 0.10 * bow)
            rz = 0.0023 * (0.14 + 0.86 * w) * (1.0 + 0.08 * bow)
            cy = yc + 0.0022 * (0.12 + 0.88 * w)
            cz = zs + 0.0010
        else:
            ry = 0.0032 * (0.12 + 0.88 * w)
            rz = 0.0030 * (0.14 + 0.86 * w)
            cy = yc - 0.0030 * (0.12 + 0.88 * w)
            cz = zs + 0.0012
        for j in range(n_v):
            a = 2 * math.pi * j / n_v
            verts.append((x, cy + ry * math.sin(a), cz + rz * math.cos(a)))
    for i in range(n_u - 1):
        for j in range(n_v):
            a = i * n_v + j
            b = (i + 1) * n_v + j
            c = (i + 1) * n_v + (j + 1) % n_v
            d = i * n_v + (j + 1) % n_v
            faces.append((a, b, c, d))
    faces.append(tuple(range(n_v - 1, -1, -1)))
    faces.append(tuple((n_u - 1) * n_v + j for j in range(n_v)))
    o = new_mesh_obj(name, verts, faces, mat_lip)
    sub = o.modifiers.new("Sub", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    apply_mod(o, sub)
    select_only(o)
    bpy.ops.object.shade_smooth()
    return o


lip_up = lip_mesh("LipUp", True)
lip_lo = lip_mesh("LipLo", False)
pts = []
rad = []
for i in range(17):
    t = -1 + 2 * i / 16
    x = t * 0.0133
    y = 0.172 + 0.0026 * t * t
    z = surface_z(x, y, 0.11) + 0.0028
    pts.append(Vector((x, y, z)))
    rad.append(0.00042 * (0.4 + 0.6 * (1 - t * t)))
mouth_line = tube_mesh(pts, rad, mat_mline, sides=4, name="MouthLine")

# hair (sparse dark baby fuzz on crown/back)
def make_hair(n=600):
    verts = []
    faces = []

    def add_strand(pts, r0):
        n = len(pts)
        base = len(verts)
        for i, p in enumerate(pts):
            if i == 0:
                tang = pts[1] - pts[0]
            elif i == n - 1:
                tang = pts[-1] - pts[-2]
            else:
                tang = pts[i + 1] - pts[i - 1]
            tang.normalize()
            ref = Vector((0, 0, 1)) if abs(tang.z) < 0.9 else Vector((1, 0, 0))
            u = tang.cross(ref).normalized()
            v = tang.cross(u).normalized()
            r = r0 * (1 - 0.82 * i / (n - 1))
            for k in range(3):
                a = 2 * math.pi * k / 3
                verts.append(p + (u * math.cos(a) + v * math.sin(a)) * r)
        for i in range(n - 1):
            for k in range(3):
                a = base + i * 3 + k
                b = base + i * 3 + (k + 1) % 3
                c = base + (i + 1) * 3 + (k + 1) % 3
                d = base + (i + 1) * 3 + k
                faces.append((a, b, c, d))
        faces.append((base + 2, base + 1, base))
        faces.append((base + (n - 1) * 3, base + (n - 1) * 3 + 1, base + (n - 1) * 3 + 2))

    cran_c = Vector((0, 0.230, 0.072))
    crown = Vector((0, 0.270, 0.086))
    made = 0
    tries = 0
    while made < n and tries < n * 14:
        tries += 1
        th = random.uniform(0, math.pi * 2)
        ph = random.uniform(0.0, 1.35)
        d = Vector((math.sin(ph) * math.cos(th), math.cos(ph) * 0.85, math.cos(ph) * 1.05))
        d.normalize()
        hit = bvh.ray_cast(cran_c + d * 0.2, -d)
        if hit[0] is None:
            continue
        root = hit[0].copy()
        nrm = hit[1].normalized()
        y_min = 0.218 + 0.29 * max(0.0, root.z - 0.04)
        if root.y < y_min or root.z < 0.010 or root.z > 0.135:
            continue
        to_crown = root - crown
        radial = Vector((to_crown.x, to_crown.y * 0.35, 0.0))
        if radial.length < 1e-4:
            radial = Vector((1, 0, 0))
        radial.normalize()
        swirl = Vector((-radial.y, radial.x, 0.0)) * random.uniform(0.25, 0.7)
        tang = radial + swirl
        tang -= nrm * tang.dot(nrm)
        if tang.length < 1e-4:
            tang = Vector((1, 0, 0))
        tang.normalize()
        L = random.uniform(0.008, 0.018)
        curl_side = Vector((-tang.y, tang.x, 0.0)) * random.uniform(-1, 1) * 0.0025
        p0 = root - nrm * 0.0007
        pts = [p0]
        cur = root.copy()
        tcur = tang.copy()
        for k in range(1, 3):
            frac = k / 2.0
            cur = cur + tcur * (L * 0.52) + curl_side * (0.35 * frac) + Vector((0, 0, 0.0006))
            near = bvh.find_nearest(cur)
            if near[0] is None:
                break
            loc, n2, _, _ = near
            n2 = n2.normalized()
            lift = 0.00022 + 0.0014 * (frac ** 1.4) + random.uniform(0.0, 0.0003)
            p = loc + n2 * lift + curl_side * (0.4 * frac)
            pts.append(p)
            cur = loc.copy()
            tcur = (tcur - n2 * tcur.dot(n2))
            if tcur.length < 1e-4:
                tcur = Vector((1, 0, 0))
            tcur.normalize()
        if len(pts) >= 3:
            add_strand(pts, random.uniform(0.00030, 0.00048))
            made += 1
    return new_mesh_obj("Hair", verts, faces, mat_hair)


hair_obj = make_hair(600)

# transform whole head group: slightly bigger (baby proportions) and closer to torso
HEAD_PIVOT = Vector((0, 0.205, 0.080))
HEAD_SCALE = 1.06
HEAD_SHIFT = Vector((0, -0.016, 0.0))
HEAD_M = Matrix.Translation(HEAD_PIVOT + HEAD_SHIFT) @ Matrix.Scale(HEAD_SCALE, 4) @ Matrix.Translation(-HEAD_PIVOT)
head_group = [head_all, hair_obj, lip_up, lip_lo, mouth_line] + lid_up_objs + lid_lo_objs + brow_objs + eye_objs
for o in lash_objs[1] + lash_objs[-1]:
    head_group.append(o)
for o in head_group:
    o.matrix_world = HEAD_M @ o.matrix_world
    apply_transforms(o)
bvh = BVHTree.FromPolygons([v.co.copy() for v in head_all.data.vertices], [tuple(p.vertices) for p in head_all.data.polygons])

eyeL_t = HEAD_M @ eyeL
eyeR_t = HEAD_M @ eyeR
eye_centers = {"L": eyeL_t, "R": eyeR_t}

# ----------------------------------------------------------------------------
# ARMS + HANDS
# ----------------------------------------------------------------------------
log("building arms and hands")
arm_info = {}


def build_arm(sx):
    side = "L" if sx > 0 else "R"
    S = Vector((sx * 0.060, 0.068, 0.066))
    E = Vector((sx * 0.128, 0.030, 0.060))
    W = Vector((sx * 0.180, -0.020, 0.056))
    ctrl = [S, S.lerp(E, 0.5), E, E.lerp(W, 0.5), W]
    rads = [0.0250, 0.0232, 0.0205, 0.0218, 0.0145]
    pts = catmull_rom(ctrl, 6)
    rr = interp_radii(rads, 6)
    arm_tube = tube_mesh(pts, rr, mat_skin_base, sides=18, name="ArmTube")
    voxel_remesh_obj(arm_tube, 0.0034, 2)
    arm_tube.data.materials.clear()
    arm_tube.data.materials.append(mat_skin_base)
    f = Vector((sx * 0.70, -0.71, -0.04)).normalized()
    n = Vector((0, 0, 1))
    n = (n - f * n.dot(f)).normalized()
    s = n.cross(f).normalized()
    if s.y < 0:
        s = -s
    palm_c = W + f * 0.014
    parts = []
    add_oriented_ellipsoid(parts, palm_c, (0.016, 0.0155, 0.0072), (f, s, n))
    fingers = [
        ("index", 0.0115, 0.026, 0.0042),
        ("middle", 0.0038, 0.028, 0.0044),
        ("ring", -0.0038, 0.026, 0.0042),
        ("pinky", -0.0112, 0.021, 0.0038),
    ]
    finger_info = []
    for name, off, L, r in fingers:
        base = palm_c + f * 0.011 + s * off
        d0 = (f + s * (off * 10.5) + n * 0.10).normalized()
        p1 = base + d0 * L * 0.55
        d1 = (d0 + n * 0.42).normalized()
        p2 = p1 + d1 * L * 0.45
        pts_f = [base - d0 * 0.004, base, base.lerp(p1, 0.5), p1, p1.lerp(p2, 0.5), p2]
        rad_f = [r * 1.02, r, r * 0.98, r * 0.94, r * 0.9, r * 0.72]
        parts.append(tube_mesh(catmull_rom(pts_f, 3), interp_radii(rad_f, 3), mat_skin_base, sides=10, name="Finger_" + name))
        add_ellipsoid_part(parts, p2, (r * 0.72,) * 3, segs=10, rings=8)
        parts[-1].data.materials.append(mat_skin_base)
        finger_info.append(("finger_" + name, base, p2, r, (p2 - base).normalized()))
    # thumb
    tbase = palm_c - f * 0.002 + s * 0.012 + n * 0.001
    td = (s * 0.72 + f * 0.62 + n * 0.12).normalized()
    tp1 = tbase + td * 0.010
    td2 = (td + n * 0.18).normalized()
    tp2 = tp1 + td2 * 0.008
    r = 0.0056
    parts.append(tube_mesh(catmull_rom([tbase - td * 0.004, tbase, tp1, tp2], 3), interp_radii([r * 1.05, r, r * 0.94, r * 0.74], 3), mat_skin_base, sides=10, name="Thumb"))
    add_ellipsoid_part(parts, tp2, (r * 0.74,) * 3, segs=10, rings=8)
    parts[-1].data.materials.append(mat_skin_base)
    finger_info.append(("thumb", tbase, tp2, r, (tp2 - tbase).normalized()))
    for p in parts:
        if not p.data.materials:
            p.data.materials.append(mat_skin_base)
    hand = join_objs(parts, "Hand_" + side)
    voxel_remesh_obj(hand, 0.0019, 1)
    hand.data.materials.clear()
    hand.data.materials.append(mat_skin_base)
    arm = join_objs([arm_tube, hand], "Arm_" + side)
    hand_tip = W + f * 0.050
    return arm, {
        "side": side, "sx": sx, "S": S, "E": E, "W": W, "f": f, "n": n, "s": s,
        "palm_c": palm_c, "fingers": finger_info, "hand_tip": hand_tip,
    }


arm_objs = []
for sx in (1, -1):
    arm, info = build_arm(sx)
    arm_info[sx] = info
    arm_objs.append(arm)

# ----------------------------------------------------------------------------
# LEGS + FEET
# ----------------------------------------------------------------------------
log("building legs and feet")
leg_info = {}
leg_parts_all = []
foot_parts_all = []


def build_leg(sx):
    side = "L" if sx > 0 else "R"
    Hp = Vector((sx * 0.036, -0.070, 0.064))
    K = Vector((sx * 0.064, -0.138, 0.068))
    A = Vector((sx * 0.078, -0.196, 0.050))
    ctrl = [Hp, Hp.lerp(K, 0.5), K, K.lerp(A, 0.5), A]
    rads = [0.0335, 0.0318, 0.0300, 0.0280, 0.0215]
    pts = catmull_rom(ctrl, 6)
    rr = interp_radii(rads, 6)
    leg_parts = [tube_mesh(pts, rr, mat_skin_base, sides=18, name="LegTube_" + side)]
    add_ellipsoid_part(leg_parts, A - Vector((0, 0, 0.004)), (0.020, 0.019, 0.021), segs=16, rings=10)
    leg_parts[-1].data.materials.append(mat_skin_base)
    leg = join_objs(leg_parts, "Leg_" + side)
    voxel_remesh_obj(leg, 0.0036, 2)
    leg.data.materials.clear()
    leg.data.materials.append(mat_skin_base)
    # foot frame
    f = Vector((sx * 0.20, -0.98, 0.0)).normalized()
    n = Vector((0, 0, 1))
    n = (n - f * n.dot(f)).normalized()
    s = n.cross(f).normalized()
    if s.x * sx < 0:
        s = -s
    base_parts = []
    heel = Vector((A.x, A.y, 0.037)) - f * 0.004
    mid = Vector((A.x, A.y, 0.035)) + f * 0.010
    fore = Vector((A.x, A.y, 0.032)) + f * 0.028
    add_oriented_ellipsoid(base_parts, heel, (0.015, 0.017, 0.022), (f, s, n))
    add_oriented_ellipsoid(base_parts, mid, (0.018, 0.020, 0.019), (f, s, n))
    add_oriented_ellipsoid(base_parts, fore, (0.014, 0.023, 0.015), (f, s, n))
    for p in base_parts:
        if not p.data.materials:
            p.data.materials.append(mat_skin_base)
    foot_base = join_objs(base_parts, "FootBase_" + side)
    voxel_remesh_obj(foot_base, 0.0028, 2)
    foot_base.data.materials.clear()
    foot_base.data.materials.append(mat_skin_base)
    toe_parts = []
    toe_offsets = [(-0.0150, 0.0085, 0.018), (-0.0045, 0.0068, 0.016), (0.0040, 0.0062, 0.015), (0.0115, 0.0058, 0.014), (0.0180, 0.0053, 0.012)]
    for i, (off, r, L) in enumerate(toe_offsets):
        base = Vector((A.x, A.y, 0.030)) + f * 0.036 + s * off
        d = (f + s * (off * 3.0) + n * 0.03).normalized()
        tip = base + d * L
        toe_parts.append(tube_mesh([base - d * 0.004, base, base.lerp(tip, 0.5), tip], [r, r, r * 0.96, r * 0.80], mat_skin_base, sides=10, name="Toe"))
        add_ellipsoid_part(toe_parts, tip, (r * 0.80,) * 3, segs=10, rings=8)
        toe_parts[-1].data.materials.append(mat_skin_base)
    foot = join_objs([foot_base] + toe_parts, "Foot_" + side)
    ball = Vector((A.x, A.y, 0.038)) + f * 0.036
    toe_tip = Vector((A.x, A.y, 0.036)) + f * 0.054
    return leg, foot, {
        "side": side, "sx": sx, "Hp": Hp, "K": K, "A": A, "ball": ball, "toe_tip": toe_tip,
        "f": f, "s": s, "n": n, "heel": heel, "fore": fore,
    }


for sx in (1, -1):
    leg, foot, info = build_leg(sx)
    leg_info[sx] = info
    leg_parts_all.append(leg)
    foot_parts_all.append(foot)

# ----------------------------------------------------------------------------
# ONESIE (romper: torso + short sleeves + short legs + ribbed bands + snaps)
# ----------------------------------------------------------------------------
log("building onesie")


def build_torso():
    prof = [
        (-0.098, 0.024, 0.016, 0.064),
        (-0.086, 0.048, 0.035, 0.063),
        (-0.060, 0.061, 0.046, 0.064),
        (-0.030, 0.067, 0.053, 0.065),
        (0.000, 0.070, 0.056, 0.066),
        (0.030, 0.068, 0.053, 0.065),
        (0.055, 0.064, 0.048, 0.064),
        (0.075, 0.056, 0.041, 0.064),
        (0.088, 0.043, 0.033, 0.066),
        (0.096, 0.032, 0.026, 0.067),
    ]

    def catmull_vals(vals, n_per=4):
        P = [vals[0] + (vals[0] - vals[1])] + list(vals) + [vals[-1] + (vals[-1] - vals[-2])]
        out = []
        for i in range(1, len(P) - 2):
            p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
            for j in range(n_per):
                t = j / n_per
                t2 = t * t
                t3 = t2 * t
                out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
        out.append(vals[-1])
        return out

    Y = catmull_vals([p[0] for p in prof], 4)
    A = catmull_vals([p[1] for p in prof], 4)
    B = catmull_vals([p[2] for p in prof], 4)
    C = catmull_vals([p[3] for p in prof], 4)
    n_theta = 56
    n_y = len(Y)
    verts = []
    faces = []
    exp = 2.25
    for i in range(n_y):
        y = Y[i]
        a = A[i]
        b = B[i]
        c = C[i]
        for j in range(n_theta):
            th = 2 * math.pi * j / n_theta
            ct, st = math.cos(th), math.sin(th)
            x = a * math.copysign(abs(ct) ** (2 / exp), ct)
            z = c + b * math.copysign(abs(st) ** (2 / exp), st)
            fold = 0.0016 * math.sin(y * 95 + 2.5 * math.sin(th * 3)) * math.exp(-((y + 0.005) / 0.045) ** 2) * (0.35 + 0.65 * max(0, st))
            fold += 0.0012 * math.sin(th * 7 + y * 30) * math.exp(-((y - 0.070) / 0.02) ** 2)
            fold += 0.0008 * mnoise.noise(Vector((x * 45, y * 45, z * 45)))
            dx = x
            dz = z - c
            ln = math.hypot(dx, dz) or 1.0
            x += dx / ln * fold
            z += dz / ln * fold
            verts.append((x, y, z))
    for i in range(n_y - 1):
        for j in range(n_theta):
            a0 = i * n_theta + j
            b0 = i * n_theta + (j + 1) % n_theta
            c0 = (i + 1) * n_theta + (j + 1) % n_theta
            d0 = (i + 1) * n_theta + j
            faces.append((a0, b0, c0, d0))
    faces.append(tuple(range(n_theta - 1, -1, -1)))
    faces.append(tuple((n_y - 1) * n_theta + j for j in range(n_theta)))
    return new_mesh_obj("Torso", verts, faces, mat_fabric_base)


torso = build_torso()


def ring_band(center, axis, major_r, tube_r, mat, name, ribs=24, n_major=48, n_minor=8, rib_amp=0.06):
    axis = axis.normalized()
    ref = Vector((0, 0, 1)) if abs(axis.z) < 0.9 else Vector((0, 1, 0))
    u = axis.cross(ref).normalized()
    v = axis.cross(u).normalized()
    verts = []
    faces = []
    for i in range(n_major):
        a = 2 * math.pi * i / n_major
        radial = u * math.cos(a) + v * math.sin(a)
        cpt = center + radial * major_r
        for j in range(n_minor):
            b = 2 * math.pi * j / n_minor
            rr = tube_r * (1.0 + rib_amp * math.cos(ribs * a)) if ribs else tube_r
            verts.append(cpt + radial * math.cos(b) * rr + axis * math.sin(b) * rr)
    for i in range(n_major):
        for j in range(n_minor):
            a0 = i * n_minor + j
            b0 = ((i + 1) % n_major) * n_minor + j
            c0 = ((i + 1) % n_major) * n_minor + (j + 1) % n_minor
            d0 = i * n_minor + (j + 1) % n_minor
            faces.append((a0, b0, c0, d0))
    return new_mesh_obj(name, verts, faces, mat)


sleeve_objs = []
cuff_objs = []
for sx in (1, -1):
    info = arm_info[sx]
    side = info["side"]
    S, E = info["S"], info["E"]
    d = (E - S).normalized()
    end = S + d * 0.050
    ctrl = [S - d * 0.012, S + d * 0.012, S.lerp(end, 0.55), end]
    rads = [0.0295, 0.0308, 0.0288, 0.0262]
    pts = catmull_rom(ctrl, 5)
    rr = interp_radii(rads, 5)
    sl = tube_mesh(pts, rr, mat_fabric_base, sides=28, name="Sleeve_" + side)
    add_cloth_folds(sl, 0.0009, 36, seed_off=sx * 3.1)
    sleeve_objs.append(sl)
    cuff = ring_band(end + d * 0.001, d, 0.0264, 0.0030, mat_rib, "CuffArm_" + side, ribs=26)
    cuff_objs.append(cuff)

romper_leg_objs = []
leg_cuff_objs = []
for sx in (1, -1):
    info = leg_info[sx]
    side = info["side"]
    Hp, K = info["Hp"], info["K"]
    d = (K - Hp).normalized()
    end = Hp + d * 0.050
    ctrl = [Hp - d * 0.010, Hp + d * 0.010, Hp.lerp(end, 0.55), end]
    rads = [0.034, 0.0350, 0.0330, 0.0308]
    pts = catmull_rom(ctrl, 5)
    rr = interp_radii(rads, 5)
    lg = tube_mesh(pts, rr, mat_fabric_base, sides=28, name="RomperLeg_" + side)
    add_cloth_folds(lg, 0.0009, 36, seed_off=sx * 5.3)
    romper_leg_objs.append(lg)
    cuff = ring_band(end + d * 0.001, d, 0.0310, 0.0029, mat_rib, "CuffLeg_" + side, ribs=26)
    leg_cuff_objs.append(cuff)

# collar band around neck opening (elliptical, ribbed)
def collar_band():
    collar_c = Vector((0, 0.092, 0.067))
    rx, rz = 0.0325, 0.0275
    tube_r = 0.0030
    n_major = 64
    n_minor = 8
    ribs = 32
    verts = []
    faces = []
    for i in range(n_major):
        a = 2 * math.pi * i / n_major
        px = rx * math.cos(a)
        pz = rz * math.sin(a)
        nx = math.cos(a) / rx
        nz = math.sin(a) / rz
        ln = math.hypot(nx, nz)
        nx /= ln
        nz /= ln
        rr = tube_r * (1.0 + 0.05 * math.cos(ribs * a))
        for j in range(n_minor):
            b = 2 * math.pi * j / n_minor
            x = px + nx * math.cos(b) * rr
            z = collar_c.z + pz + nz * math.cos(b) * rr
            y = collar_c.y + math.sin(b) * rr
            verts.append((x, y, z))
    for i in range(n_major):
        for j in range(n_minor):
            a0 = i * n_minor + j
            b0 = ((i + 1) % n_major) * n_minor + j
            c0 = ((i + 1) % n_major) * n_minor + (j + 1) % n_minor
            d0 = i * n_minor + (j + 1) % n_minor
            faces.append((a0, b0, c0, d0))
    return new_mesh_obj("Collar", verts, faces, mat_rib)


collar_obj = collar_band()


def snap_obj(loc, normal, r=0.0042):
    normal = normal.normalized()
    ref = Vector((0, 0, 1)) if abs(normal.z) < 0.9 else Vector((0, 1, 0))
    u = normal.cross(ref).normalized()
    v = normal.cross(u).normalized()
    verts = []
    faces = []
    n = 16
    rings = 4
    for j in range(rings):
        t = j / (rings - 1)
        ang = t * math.pi / 2
        rr = r * math.cos(ang)
        h = r * 0.35 * math.sin(ang)
        for i in range(n):
            a = 2 * math.pi * i / n
            verts.append(loc + (u * math.cos(a) + v * math.sin(a)) * rr + normal * h)
    for j in range(rings - 1):
        for i in range(n):
            a0 = j * n + i
            b0 = j * n + (i + 1) % n
            c0 = (j + 1) * n + (i + 1) % n
            d0 = (j + 1) * n + i
            faces.append((a0, b0, c0, d0))
    return new_mesh_obj("Snap", verts, faces, mat_snap)


snap_objs = []
torso_bvh = BVHTree.FromPolygons([v.co.copy() for v in torso.data.vertices], [tuple(p.vertices) for p in torso.data.polygons])
for yy in (0.016, 0.034, 0.052):
    h = torso_bvh.ray_cast(Vector((0, yy, 0.4)), Vector((0, 0, -1)))
    if h[0] is not None:
        snap_objs.append(snap_obj(h[0], h[1], 0.0038))
for xx in (-0.013, 0.0, 0.013):
    snap_objs.append(snap_obj(Vector((xx, -0.093, 0.070)), Vector((0, -0.5, 0.85)), 0.0036))

# fabric parts (to be baked as one UV atlas) vs solid detail parts
onesie_fabric_parts = [torso] + sleeve_objs + romper_leg_objs
onesie_detail_parts = cuff_objs + leg_cuff_objs + [collar_obj] + snap_objs

log("geometry built, total raw tris:",
    sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects if o.type == "MESH"))

# ============================================================================
# TEXTURES (procedural numpy + Cycles bake)
# ============================================================================
log("generating textures")


def write_png_rgb(path, arr):
    """arr: uint8 HxWx3 top-down."""
    h, w, _ = arr.shape
    raw = b"".join(b"\x00" + arr[y].tobytes() for y in range(h))

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def generate_eye_texture():
    S = 512
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    u = (xx + 0.5) / S - 0.5
    v = 0.5 - (yy + 0.5) / S
    r = np.sqrt(u * u + v * v)
    ang = np.arctan2(v, u)
    sclera = np.array([0.87, 0.85, 0.81], np.float32)
    col = np.zeros((S, S, 3), np.float32)
    col[:] = sclera
    edge = np.clip((r - 0.28) / 0.20, 0, 1)
    col -= edge[..., None] * np.array([0.04, 0.05, 0.06], np.float32)
    vein = np.clip(np.sin(ang * 9 + 2.0 * np.sin(r * 22)) * 0.5 + 0.5, 0, 1) ** 8 * np.clip((r - 0.33) / 0.1, 0, 1)
    col -= vein[..., None] * np.array([0.10, 0.16, 0.14], np.float32)
    R_IRIS, R_PUPIL = 0.268, 0.100
    t = np.clip(r / R_IRIS, 0, 1)
    c_outer = np.array([0.11, 0.050, 0.022], np.float32)
    c_mid = np.array([0.36, 0.18, 0.070], np.float32)
    c_inner = np.array([0.58, 0.33, 0.13], np.float32)
    g = np.zeros((S, S, 3), np.float32)
    for i in range(3):
        g[..., i] = np.where(t < 0.55, c_inner[i] + (c_mid[i] - c_inner[i]) * (t / 0.55), c_mid[i] + (c_outer[i] - c_mid[i]) * ((t - 0.55) / 0.45))
    fib = 0.5 + 0.5 * np.sin(ang * 46 + 3.0 * np.sin(ang * 7 + r * 30)) * np.sin(ang * 23 + 1.3)
    fib = (fib - 0.5) * 0.16
    g += fib[..., None] * np.array([0.8, 0.55, 0.25], np.float32)
    limb = np.clip((t - 0.84) / 0.16, 0, 1)
    g *= (1.0 - 0.55 * limb)[..., None]
    mask = np.clip((R_IRIS - r) / 0.006, 0, 1)[..., None]
    col = col * (1 - mask) + g * mask
    pmask = np.clip((R_PUPIL - r) / 0.004, 0, 1)[..., None]
    col = col * (1 - pmask) + np.array([0.004, 0.004, 0.006], np.float32) * pmask

    def spot(cx, cy, sig, amp):
        d2 = (u - cx) ** 2 + (v - cy) ** 2
        return np.exp(-d2 / (2 * sig * sig)) * amp

    hl = np.clip(spot(-0.075, 0.095, 0.024, 0.92) + spot(0.062, -0.072, 0.011, 0.55) + spot(-0.100, 0.040, 0.009, 0.38), 0, 1)[..., None]
    col = col * (1 - hl) + np.array([1.0, 0.98, 0.95], np.float32) * hl
    arr = (np.clip(col, 0, 1) * 255).astype(np.uint8)
    path = os.path.join(tempfile.gettempdir(), "pups_eye_tex.png")
    write_png_rgb(path, arr)
    img = bpy.data.images.load(path)
    img.name = "Pups_Eye_Albedo"
    img.pack()
    try:
        os.remove(path)
    except OSError:
        pass
    return img


def setup_eye_material(img):
    nt = mat_eye.node_tree
    bs = nt.nodes["Principled BSDF"]
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = 0.04
    if "Coat Weight" in bs.inputs:
        bs.inputs["Coat Weight"].default_value = 1.0
        bs.inputs["Coat Roughness"].default_value = 0.03
    bs.inputs["Specular IOR Level"].default_value = 0.6


def smart_unwrap(o, margin=0.015, angle=66.0):
    select_only(o)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=margin, correct_aspect=True)
    bpy.ops.object.mode_set(mode="OBJECT")


def make_bake_image(name, size, colorspace="sRGB"):
    img = bpy.data.images.new(name, size, size, alpha=False)
    img.colorspace_settings.name = colorspace
    return img


def bake_to_image(obj, mat, img, bake_type, pass_filter=None):
    nt = mat.node_tree
    tex = None
    for n in nt.nodes:
        if n.type == "TEX_IMAGE":
            tex = n
            break
    if tex is None:
        tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    for n in nt.nodes:
        n.select = False
    tex.select = True
    nt.nodes.active = tex
    select_only(obj)
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 4
    scene.cycles.use_denoising = False
    if pass_filter is not None:
        r = bpy.ops.object.bake(type=bake_type, pass_filter=pass_filter, margin=8)
    else:
        r = bpy.ops.object.bake(type=bake_type, margin=8)
    log("baked", img.name, bake_type, r)
    return tex


# ---- skin vertex colors (blush, creases, scalp tint) ----
def paint_skin_vertex_colors(body):
    me = body.data
    ca = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
    base = Vector((0.77, 0.43, 0.30))
    blush_c = Vector((0.77, 0.16, 0.14))
    warm_c = Vector((0.66, 0.28, 0.21))
    dark_c = Vector((0.35, 0.20, 0.12))
    # world-space landmarks
    cheek_l = HEAD_M @ Vector((0.030, 0.182, 0.114))
    cheek_r = HEAD_M @ Vector((-0.030, 0.182, 0.114))
    nose_t = HEAD_M @ Vector((0.0, 0.192, 0.131))
    chin_t = HEAD_M @ Vector((0.0, 0.148, 0.102))
    ear_l = HEAD_M @ Vector((0.058, 0.202, 0.064))
    ear_r = HEAD_M @ Vector((-0.058, 0.202, 0.064))
    eye_l = eyeL_t
    eye_r = eyeR_t
    scalp_c = HEAD_M @ Vector((0.0, 0.258, 0.092))
    nostril_l = HEAD_M @ Vector((0.0036, 0.191, 0.129))
    nostril_r = HEAD_M @ Vector((-0.0036, 0.191, 0.129))
    mcorner_l = HEAD_M @ Vector((0.0145, 0.171, 0.112))
    mcorner_r = HEAD_M @ Vector((-0.0145, 0.171, 0.112))
    # per-vertex color cache
    vcols = []
    for v in me.vertices:
        p = v.co
        c = base.copy()
        # scalp tint under hair
        if p.y > 0.19 and p.z > 0.05:
            d = (p - scalp_c).length
            hair_mask = smoothstep(0.075, 0.02, d) * 0.55 if p.y > 0.205 + 0.2 * max(0.0, p.z - 0.10) else 0.0
            # restrict to top/back of cranium
            if p.y < 0.238 and p.z > 0.09:
                hair_mask *= smoothstep(0.238, 0.252, p.y)
            if hair_mask > 0:
                c = c.lerp(dark_c, hair_mask * 0.5)
        # masks
        m_blush = 0.0
        for q, w in ((cheek_l, 0.62), (cheek_r, 0.62), (nose_t, 0.44), (chin_t, 0.18), (ear_l, 0.36), (ear_r, 0.36)):
            d = (p - q).length
            m_blush = max(m_blush, w * gauss(d, 0.016))
        # eyelid warmth
        for q in (eye_l, eye_r):
            d = (p - q).length
            if d < 0.025 and p.y > q.y - 0.012:
                m_blush = max(m_blush, 0.26 * gauss(d, 0.013))
        # knees / elbows / hands / feet / toes / heels
        for sx in (1, -1):
            li = leg_info[sx]
            K = li["K"]
            knee = Vector((K.x, K.y, 0.094))
            m_blush = max(m_blush, 0.32 * gauss((p - knee).length, 0.020))
            elbow = Vector((arm_info[sx]["E"].x, arm_info[sx]["E"].y, 0.082))
            m_blush = max(m_blush, 0.24 * gauss((p - elbow).length, 0.018))
            heel = Vector((li["heel"].x, li["heel"].y, 0.030))
            m_blush = max(m_blush, 0.28 * gauss((p - heel).length, 0.017))
            for name, basep, tip, r, fdir in arm_info[sx]["fingers"]:
                d = (p - tip).length
                m_blush = max(m_blush, 0.32 * gauss(d, 0.010))
            toe_c = Vector((li["A"].x, li["A"].y, 0.030)) + li["f"] * 0.048
            m_blush = max(m_blush, 0.32 * gauss((p - toe_c).length, 0.016))
        # neck crease warmth
        if 0.085 < p.y < 0.13 and abs(p.x) < 0.05:
            m_blush = max(m_blush, 0.18 * gauss(p.y - 0.105, 0.012))
        c = c.lerp(blush_c, min(0.75, m_blush))
        # nostril and mouth-corner shadow tints
        dark_rose = Vector((0.34, 0.12, 0.10))
        m_nos = max(gauss((p - nostril_l).length, 0.0022), gauss((p - nostril_r).length, 0.0022))
        if m_nos > 0.02 and p.z > 0.105:
            c = c.lerp(dark_rose, 0.55 * m_nos)
        m_mc = max(gauss((p - mcorner_l).length, 0.0025), gauss((p - mcorner_r).length, 0.0025))
        if m_mc > 0.02:
            c = c.lerp(dark_rose, 0.28 * m_mc)
        # subtle warm/cool mottling per vertex
        n1 = mnoise.noise(Vector((p.x * 18, p.y * 18, p.z * 18)))
        c = c.lerp(warm_c, max(0.0, n1) * 0.09)
        vcols.append(c)
    cols = np.ones((len(me.loops), 4), dtype=np.float32)
    for li, loop in enumerate(me.loops):
        c = vcols[loop.vertex_index]
        cols[li, 0] = c.x
        cols[li, 1] = c.y
        cols[li, 2] = c.z
    ca.data.foreach_set("color", cols.ravel())
    me.update()


def build_skin_bake_material():
    mat = bpy.data.materials.new("SkinBake")
    mat.use_nodes = True
    nt = mat.node_tree
    bs = nt.nodes["Principled BSDF"]
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Col"
    n1 = nt.nodes.new("ShaderNodeTexNoise")
    n1.inputs["Scale"].default_value = 26.0
    n1.inputs["Detail"].default_value = 4.0
    n1.inputs["Roughness"].default_value = 0.6
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.30
    ramp.color_ramp.elements[0].color = (0.88, 0.82, 0.80, 1.0)
    ramp.color_ramp.elements[1].position = 0.72
    ramp.color_ramp.elements[1].color = (1.07, 1.0, 0.96, 1.0)
    nt.links.new(n1.outputs["Fac"], ramp.inputs["Fac"])
    mix = nt.nodes.new("ShaderNodeMixRGB")
    mix.blend_type = "MULTIPLY"
    mix.inputs["Fac"].default_value = 0.85
    nt.links.new(vc.outputs["Color"], mix.inputs["Color1"])
    nt.links.new(ramp.outputs["Color"], mix.inputs["Color2"])
    nt.links.new(mix.outputs["Color"], bs.inputs["Base Color"])
    # fine pores bump
    n2 = nt.nodes.new("ShaderNodeTexNoise")
    n2.inputs["Scale"].default_value = 520.0
    n2.inputs["Detail"].default_value = 2.0
    n2.inputs["Roughness"].default_value = 0.5
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.16
    bump.inputs["Distance"].default_value = 0.00035
    nt.links.new(n2.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bs.inputs["Normal"])
    # roughness variation
    n3 = nt.nodes.new("ShaderNodeTexNoise")
    n3.inputs["Scale"].default_value = 70.0
    n3.inputs["Detail"].default_value = 3.0
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = 0.35
    mr.inputs["From Max"].default_value = 0.65
    mr.inputs["To Min"].default_value = 0.36
    mr.inputs["To Max"].default_value = 0.46
    nt.links.new(n3.outputs["Fac"], mr.inputs["Value"])
    nt.links.new(mr.outputs["Result"], bs.inputs["Roughness"])
    bs.inputs["Metallic"].default_value = 0.0
    return mat


def build_fabric_bake_material():
    mat = bpy.data.materials.new("FabricBake")
    mat.use_nodes = True
    nt = mat.node_tree
    bs = nt.nodes["Principled BSDF"]
    tc = nt.nodes.new("ShaderNodeTexCoord")
    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.voronoi_dimensions = "3D"
    vor.feature = "F1"
    vor.inputs["Scale"].default_value = 38.0
    vor.inputs["Randomness"].default_value = 1.0
    nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.interpolation_type = "SMOOTHSTEP"
    mr.inputs["From Min"].default_value = 0.11
    mr.inputs["From Max"].default_value = 0.16
    mr.inputs["To Min"].default_value = 1.0
    mr.inputs["To Max"].default_value = 0.0
    nt.links.new(vor.outputs["Distance"], mr.inputs["Value"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.28, 0.45, 0.61, 1.0)
    ramp.color_ramp.elements[1].position = 1.0
    ramp.color_ramp.elements[1].color = (0.90, 0.81, 0.63, 1.0)
    nt.links.new(mr.outputs["Result"], ramp.inputs["Fac"])
    # subtle fiber tint variation
    n1 = nt.nodes.new("ShaderNodeTexNoise")
    n1.inputs["Scale"].default_value = 180.0
    n1.inputs["Detail"].default_value = 3.0
    n1.inputs["Roughness"].default_value = 0.55
    nt.links.new(tc.outputs["Object"], n1.inputs["Vector"])
    ramp2 = nt.nodes.new("ShaderNodeValToRGB")
    ramp2.color_ramp.elements[0].position = 0.30
    ramp2.color_ramp.elements[0].color = (0.92, 0.92, 0.93, 1.0)
    ramp2.color_ramp.elements[1].position = 0.70
    ramp2.color_ramp.elements[1].color = (1.05, 1.04, 1.02, 1.0)
    nt.links.new(n1.outputs["Fac"], ramp2.inputs["Fac"])
    mix = nt.nodes.new("ShaderNodeMixRGB")
    mix.blend_type = "MULTIPLY"
    mix.inputs["Fac"].default_value = 0.8
    nt.links.new(ramp.outputs["Color"], mix.inputs["Color1"])
    nt.links.new(ramp2.outputs["Color"], mix.inputs["Color2"])
    nt.links.new(mix.outputs["Color"], bs.inputs["Base Color"])
    # coarse folds + fine weave bump
    n2 = nt.nodes.new("ShaderNodeTexNoise")
    n2.inputs["Scale"].default_value = 28.0
    n2.inputs["Detail"].default_value = 2.0
    nt.links.new(tc.outputs["Object"], n2.inputs["Vector"])
    bump1 = nt.nodes.new("ShaderNodeBump")
    bump1.inputs["Strength"].default_value = 0.22
    bump1.inputs["Distance"].default_value = 0.0022
    nt.links.new(n2.outputs["Fac"], bump1.inputs["Height"])
    n3 = nt.nodes.new("ShaderNodeTexNoise")
    n3.inputs["Scale"].default_value = 460.0
    n3.inputs["Detail"].default_value = 2.0
    n3.inputs["Roughness"].default_value = 0.5
    nt.links.new(tc.outputs["Object"], n3.inputs["Vector"])
    bump2 = nt.nodes.new("ShaderNodeBump")
    bump2.inputs["Strength"].default_value = 0.25
    bump2.inputs["Distance"].default_value = 0.0004
    nt.links.new(n3.outputs["Fac"], bump2.inputs["Height"])
    nt.links.new(bump1.outputs["Normal"], bump2.inputs["Normal"])
    nt.links.new(bump2.outputs["Normal"], bs.inputs["Normal"])
    bs.inputs["Roughness"].default_value = 0.82
    bs.inputs["Metallic"].default_value = 0.0
    return mat


def make_orm_from_roughness(rough_img, name):
    w, h = rough_img.size
    px = np.array(rough_img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    # Cycles ROUGHNESS bake stores value in R (and G/B equal); use G if present else R
    if px[..., 1].max() > 0.01:
        rough = px[..., 1]
    else:
        rough = px[..., 0]
    orm = np.zeros((h, w, 4), np.float32)
    orm[..., 0] = 1.0
    orm[..., 1] = np.clip(rough, 0.0, 1.0)
    orm[..., 2] = 0.0
    orm[..., 3] = 1.0
    img = bpy.data.images.new(name, w, h, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(orm.ravel())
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


# ---- join final meshes & assign weights BEFORE baking/unwrapping ----
log("joining meshes and computing skin weights")

# Weights helpers
def vg_add(obj, groups_cache, bone, indices, weight):
    if weight <= 1e-4:
        return
    vg = groups_cache.get(bone)
    if vg is None:
        vg = obj.vertex_groups.get(bone) or obj.vertex_groups.new(name=bone)
        groups_cache[bone] = vg
    vg.add(indices, weight, "REPLACE")


def assign_weights_per_vertex(obj, weight_fn):
    cache = {}
    for v in obj.data.vertices:
        w = weight_fn(v.co)
        tot = sum(w.values())
        if tot <= 1e-8:
            w = {"root": 1.0}
            tot = 1.0
        for b, val in w.items():
            if val > 1e-4:
                vg_add(obj, cache, b, [v.index], val / tot)


def chain_weights(p, points, bones, blends, finger_info=None, side_sx=None):
    """Project p on polyline points; return bone weights dict."""
    # find closest segment and cumulative parameter
    best_d = 1e9
    best_s = 0.0
    cum = 0.0
    seglens = []
    for i in range(len(points) - 1):
        a, b = points[i], points[i + 1]
        ab = b - a
        L = ab.length
        seglens.append(L)
        t = max(0.0, min(1.0, (p - a).dot(ab) / (L * L))) if L > 1e-9 else 0.0
        q = a + ab * t
        d = (p - q).length
        if d < best_d:
            best_d = d
            best_s = cum + t * L
        cum += L
    # boundaries cumulative
    bnd = []
    c = 0.0
    for i in range(len(bones) - 1):
        c += seglens[i]
        bnd.append(c)
    # weights via smooth transitions
    w = {}
    # start with first bone
    weights = [0.0] * len(bones)
    # compute cumulative blending: use step functions
    prev = 1.0
    remaining = 1.0
    for i in range(len(bones) - 1):
        bl = blends[i]
        t = smoothstep(bnd[i] - bl, bnd[i] + bl, best_s)
        weights[i] = remaining * (1 - t)
        remaining = remaining * t
    weights[-1] = remaining
    for b, val in zip(bones, weights):
        if val > 1e-4:
            w[b] = w.get(b, 0.0) + val
    return w, best_d, best_s


# --- head weights ---
def head_weights(p):
    w = {}
    # neck blend near bottom of head/neck
    if p.y < 0.145:
        t = smoothstep(0.090, 0.145, p.y)
        w["head"] = t
        rest = 1 - t
        # neck above, chest below
        tn = smoothstep(0.070, 0.110, p.y)
        w["neck"] = rest * tn
        w["chest"] = rest * (1 - tn)
    else:
        w["head"] = 1.0
    # jaw region (chin + lower cheeks)
    if p.y < 0.155 and p.z > 0.05 and abs(p.x) < 0.050:
        jaw = 0.38 * smoothstep(0.155, 0.120, p.y) * smoothstep(0.050, 0.085, p.z)
        if jaw > 0.001:
            for b in list(w.keys()):
                w[b] *= (1 - jaw)
            w["jaw"] = w.get("jaw", 0.0) + jaw
    return w


assign_weights_per_vertex(head_all, head_weights)

# --- eye / eyelid / hair / mouth weights ---
for sx, o in ((1, eye_objs[0]), (-1, eye_objs[1])):
    assign_weights_per_vertex(o, lambda p, sx=sx: {"eye." + ("L" if sx > 0 else "R"): 1.0})
for o in lid_up_objs:
    side = "L" if o.name.endswith("_L") else "R"
    assign_weights_per_vertex(o, lambda p, side=side: {"eyelid_upper." + side: 1.0})
for o in lid_lo_objs:
    side = "L" if o.name.endswith("_L") else "R"
    assign_weights_per_vertex(o, lambda p, side=side: {"eyelid_lower." + side: 1.0})
assign_weights_per_vertex(hair_obj, lambda p: {"head": 1.0})
for o in brow_objs:
    assign_weights_per_vertex(o, lambda p: {"head": 1.0})
for sx in (1, -1):
    side = "L" if sx > 0 else "R"
    for o in lash_objs[sx]:
        assign_weights_per_vertex(o, lambda p, side=side: {"eyelid_upper." + side: 1.0})
assign_weights_per_vertex(lip_up, lambda p: {"head": 1.0})
assign_weights_per_vertex(lip_lo, lambda p: {"head": 0.4, "jaw": 0.6})
assign_weights_per_vertex(mouth_line, lambda p: {"head": 0.5, "jaw": 0.5})

# --- arm weights ---
for sx in (1, -1):
    info = arm_info[sx]
    side = info["side"]
    arm = arm_objs[0] if sx > 0 else arm_objs[1]
    pts = [info["S"], info["E"], info["W"], info["hand_tip"]]
    bones = ["upper_arm." + side, "forearm." + side, "hand." + side]
    # compute blend widths from segment lengths
    L1 = (info["E"] - info["S"]).length
    L2 = (info["W"] - info["E"]).length
    L3 = (info["hand_tip"] - info["W"]).length
    blends = [min(0.022, L1 * 0.28), min(0.018, L2 * 0.25)]
    finger_segs = []
    for fname, base, tip, r, fdir in info["fingers"]:
        bone = fname + "." + side
        # finger bone should start near palm/finger base; keep base->tip
        finger_segs.append((bone, base, tip, r, fdir))

    def arm_w(p, info=info, pts=pts, bones=bones, blends=blends, side=side, finger_segs=finger_segs, L1=L1):
        w, dist, s = chain_weights(p, pts, bones, blends)
        # shoulder blend into clavicle for the part nearest shoulder
        if s < 0.025:
            t = 1 - smoothstep(0.0, 0.025, s)
            cw = 0.35 * t
            for b in list(w.keys()):
                w[b] *= (1 - cw)
            w["clavicle." + side] = w.get("clavicle." + side, 0.0) + cw
        # finger weights
        best = None
        for bone, base, tip, r, fdir in finger_segs:
            ab = tip - base
            L = ab.length
            t = (p - base).dot(ab) / (L * L) if L > 1e-9 else 0.0
            tc = max(0.0, min(1.0, t))
            q = base + ab * tc
            d = (p - q).length
            # only consider beyond palm center
            if t > -0.15 and d < r * 2.0:
                score = d / max(r, 1e-5)
                if best is None or score < best[0]:
                    best = (score, bone, t, d, r)
        if best is not None:
            score, bone, t, d, r = best
            fw = smoothstep(2.0, 0.75, score) * smoothstep(-0.15, 0.25, t)
            fw = min(0.92, fw * 0.95)
            if fw > 0.01:
                for b in list(w.keys()):
                    w[b] *= (1 - fw)
                w[bone] = w.get(bone, 0.0) + fw
        return w

    assign_weights_per_vertex(arm, arm_w)

# --- leg + foot weights ---
for sx in (1, -1):
    info = leg_info[sx]
    side = info["side"]
    leg = leg_parts_all[0] if sx > 0 else leg_parts_all[1]
    foot = foot_parts_all[0] if sx > 0 else foot_parts_all[1]
    pts = [info["Hp"], info["K"], info["A"], info["ball"], info["toe_tip"]]
    bones = ["thigh." + side, "shin." + side, "foot." + side, "toe." + side]
    blends = [0.020, 0.016, 0.010]

    def leg_w(p, pts=pts, bones=bones, blends=blends, side=side):
        w, dist, s = chain_weights(p, pts, bones, blends)
        return w

    assign_weights_per_vertex(leg, leg_w)
    assign_weights_per_vertex(foot, leg_w)

# --- onesie weights ---
def torso_weights(p):
    y = p.y
    # spine chain weights by y
    # boundaries: pelvis | spine_01 | spine_02 | chest
    b = [-0.030, 0.015, 0.050]
    names = ["pelvis", "spine_01", "spine_02", "chest"]
    weights = [0.0] * 4
    prev = 1.0
    rem = 1.0
    bl = 0.018
    for i in range(3):
        t = smoothstep(b[i] - bl, b[i] + bl, y)
        weights[i] = rem * (1 - t)
        rem *= t
    weights[3] = rem
    w = {n: v for n, v in zip(names, weights) if v > 1e-4}
    # shoulder blend into clavicle
    if y > 0.045 and abs(p.x) > 0.035:
        cw = 0.30 * smoothstep(0.035, 0.060, abs(p.x)) * smoothstep(0.045, 0.075, y)
        if cw > 0.005:
            for k in list(w.keys()):
                w[k] *= (1 - cw)
            side = "L" if p.x > 0 else "R"
            w["clavicle." + side] = w.get("clavicle." + side, 0.0) + cw
    # root tiny weight near lower pelvis for contract completeness
    if y < -0.02:
        for k in list(w.keys()):
            w[k] *= 0.98
        w["root"] = 0.02
    return w


assign_weights_per_vertex(torso, torso_weights)

# sleeves + arm cuffs
for sx in (1, -1):
    info = arm_info[sx]
    side = info["side"]
    S = info["S"]
    d = (info["E"] - S).normalized()
    sl = sleeve_objs[0] if sx > 0 else sleeve_objs[1]
    cf = cuff_objs[0] if sx > 0 else cuff_objs[1]

    def sleeve_w(p, S=S, d=d, side=side):
        t = max(0.0, min(1.0, (p - S).dot(d) / 0.052))
        up = smoothstep(0.05, 0.55, t) * 0.85 + 0.15
        clav = (1 - smoothstep(0.0, 0.55, t)) * 0.45
        chest = max(0.0, 1.0 - up - clav)
        w = {"upper_arm." + side: up, "clavicle." + side: clav, "chest": chest}
        return w

    assign_weights_per_vertex(sl, sleeve_w)
    assign_weights_per_vertex(cf, sleeve_w)

# romper legs + leg cuffs
for sx in (1, -1):
    info = leg_info[sx]
    side = info["side"]
    Hp = info["Hp"]
    d = (info["K"] - Hp).normalized()
    lg = romper_leg_objs[0] if sx > 0 else romper_leg_objs[1]
    cf = leg_cuff_objs[0] if sx > 0 else leg_cuff_objs[1]

    def rleg_w(p, Hp=Hp, d=d, side=side):
        t = max(0.0, min(1.0, (p - Hp).dot(d) / 0.052))
        th = smoothstep(0.05, 0.55, t) * 0.82 + 0.18
        pel = (1 - smoothstep(0.0, 0.55, t)) * 0.55
        s1 = max(0.0, 1.0 - th - pel) * 0.5
        s2 = max(0.0, 1.0 - th - pel) * 0.5
        w = {"thigh." + side: th, "pelvis": pel, "spine_01": s1, "spine_02": s2}
        return w

    assign_weights_per_vertex(lg, rleg_w)
    assign_weights_per_vertex(cf, rleg_w)

assign_weights_per_vertex(collar_obj, lambda p: {"chest": 0.7, "neck": 0.3})
for o in snap_objs:
    # crotch snaps vs front snaps by y
    cy = sum(v.co.y for v in o.data.vertices) / len(o.data.vertices)
    if cy < 0.0:
        assign_weights_per_vertex(o, lambda p: {"pelvis": 1.0})
    elif cy < 0.028:
        assign_weights_per_vertex(o, lambda p: {"spine_02": 0.6, "spine_01": 0.4})
    else:
        assign_weights_per_vertex(o, lambda p: {"chest": 0.6, "spine_02": 0.4})

# join final objects
log("joining final meshes")
body = join_objs([head_all] + arm_objs + leg_parts_all + foot_parts_all + lid_up_objs + lid_lo_objs, "Pups_Body")
body.data.materials.clear()
body.data.materials.append(mat_skin_base)

onesie_fabric = join_objs(onesie_fabric_parts, "Pups_Onesie_Fabric")
onesie_fabric.data.materials.clear()
onesie_fabric.data.materials.append(mat_fabric_base)

eyes_obj = join_objs(eye_objs, "Pups_Eyes")
hair_join = join_objs([hair_obj] + brow_objs + lash_objs[1] + lash_objs[-1], "Pups_Hair")
mouth_obj = join_objs([lip_up, lip_lo, mouth_line], "Pups_Mouth")

# ----------------------------------------------------------------------------
# bake skin textures
# ----------------------------------------------------------------------------
log("baking skin textures")
paint_skin_vertex_colors(body)
skin_bake_mat = build_skin_bake_material()
body.data.materials.clear()
body.data.materials.append(skin_bake_mat)
smart_unwrap(body, margin=0.012)
skin_albedo = make_bake_image("Pups_Skin_Albedo", 1024, "sRGB")
bake_to_image(body, skin_bake_mat, skin_albedo, "DIFFUSE", {"COLOR"})
skin_albedo.pack()
skin_normal = make_bake_image("Pups_Skin_Normal", 1024, "Non-Color")
bake_to_image(body, skin_bake_mat, skin_normal, "NORMAL")
skin_normal.pack()
skin_rough = make_bake_image("Pups_Skin_Rough", 512, "Non-Color")
bake_to_image(body, skin_bake_mat, skin_rough, "ROUGHNESS")
skin_orm = make_orm_from_roughness(skin_rough, "Pups_Skin_ORM")
bpy.data.materials.remove(mat_skin_base)
skin_final = build_pbr_material("Pups_Skin_Mat", skin_albedo, skin_normal, skin_orm)
body.data.materials.clear()
body.data.materials.append(skin_final)
if "Col" in body.data.color_attributes:
    body.data.color_attributes.remove(body.data.color_attributes["Col"])

# bake onesie fabric textures
log("baking onesie textures")
fabric_bake_mat = build_fabric_bake_material()
onesie_fabric.data.materials.clear()
onesie_fabric.data.materials.append(fabric_bake_mat)
smart_unwrap(onesie_fabric, margin=0.02)
fabric_albedo = make_bake_image("Pups_Onesie_Albedo", 1024, "sRGB")
bake_to_image(onesie_fabric, fabric_bake_mat, fabric_albedo, "DIFFUSE", {"COLOR"})
fabric_albedo.pack()
fabric_normal = make_bake_image("Pups_Onesie_Normal", 1024, "Non-Color")
bake_to_image(onesie_fabric, fabric_bake_mat, fabric_normal, "NORMAL")
fabric_normal.pack()
bpy.data.materials.remove(mat_fabric_base)
fabric_final = build_pbr_material("Pups_Onesie_Mat", fabric_albedo, fabric_normal, None, roughness=0.82)
onesie_fabric.data.materials.clear()
onesie_fabric.data.materials.append(fabric_final)

# join detail parts into onesie
onesie = join_objs([onesie_fabric] + onesie_detail_parts, "Pups_Onesie")

# eye texture
eye_tex = generate_eye_texture()
setup_eye_material(eye_tex)

# material slots for mouth and hair are preserved by join; verify they exist
for mat in (mat_lip, mat_mline):
    if mat.name not in [m.name for m in mouth_obj.data.materials if m]:
        mouth_obj.data.materials.append(mat)
for mat in (mat_hair, mat_brow, mat_lash):
    if mat.name not in [m.name for m in hair_join.data.materials if m]:
        hair_join.data.materials.append(mat)

# ============================================================================
# ARMATURE + RIG
# ============================================================================
log("building armature")
arm_data = bpy.data.armatures.new("Pups_Rig")
arm = bpy.data.objects.new("Pups_Rig", arm_data)
bpy.context.collection.objects.link(arm)
select_only(arm)
bpy.ops.object.mode_set(mode="EDIT")
eb = arm_data.edit_bones


def add_bone(name, head, tail, parent=None, connect=False):
    b = eb.new(name)
    b.head = Vector(head)
    b.tail = Vector(tail)
    if parent is not None:
        b.parent = eb[parent]
        b.use_connect = connect
    b.use_deform = True
    return b


add_bone("root", (0, 0, 0), (0, 0, 0.06))
add_bone("pelvis", (0, -0.060, 0.064), (0, -0.020, 0.066), "root", False)
add_bone("spine_01", (0, -0.020, 0.066), (0, 0.015, 0.067), "pelvis", True)
add_bone("spine_02", (0, 0.015, 0.067), (0, 0.050, 0.067), "spine_01", True)
add_bone("chest", (0, 0.050, 0.067), (0, 0.090, 0.067), "spine_02", True)
add_bone("neck", (0, 0.090, 0.067), (0, 0.118, 0.070), "chest", True)
add_bone("head", (0, 0.118, 0.070), (0, 0.245, 0.080), "neck", True)

finger_bones = {}
for sx in (1, -1):
    info = arm_info[sx]
    side = info["side"]
    S, E, W = info["S"], info["E"], info["W"]
    add_bone("clavicle." + side, (sx * 0.010, 0.072, 0.066), S, "chest", False)
    add_bone("upper_arm." + side, S, E, "clavicle." + side, True)
    add_bone("forearm." + side, E, W, "upper_arm." + side, True)
    add_bone("hand." + side, W, info["hand_tip"], "forearm." + side, True)
    for fname, base, tip, r, fdir in info["fingers"]:
        bname = fname + "." + side
        add_bone(bname, base, tip, "hand." + side, False)
        finger_bones[bname] = (base, tip, fdir)

for sx in (1, -1):
    info = leg_info[sx]
    side = info["side"]
    Hp, K, A, ball, toe_tip = info["Hp"], info["K"], info["A"], info["ball"], info["toe_tip"]
    add_bone("thigh." + side, Hp, K, "pelvis", False)
    add_bone("shin." + side, K, A, "thigh." + side, True)
    add_bone("foot." + side, A, ball, "shin." + side, True)
    add_bone("toe." + side, ball, toe_tip, "foot." + side, True)

# extra face bones
for side, ec in (("L", eyeL_t), ("R", eyeR_t)):
    add_bone("eye." + side, ec, ec + Vector((0, 0, 0.020)), "head", False)
    add_bone("eyelid_upper." + side, ec, ec + Vector((0, 0, 0.018)), "head", False)
    add_bone("eyelid_lower." + side, ec, ec + Vector((0, 0, 0.018)), "head", False)
add_bone("jaw", (0, 0.188, 0.060), (0, 0.136, 0.080), "head", False)

bpy.ops.object.mode_set(mode="OBJECT")

# parent meshes with armature modifier
final_meshes = [body, onesie, eyes_obj, hair_join, mouth_obj]
for o in final_meshes:
    o.parent = arm
    m = o.modifiers.new("Armature", "ARMATURE")
    m.object = arm
    # ensure vertex group names match bones; normalize not required (exporter normalizes)
    # add root group if missing on a mesh? only need bones weighted somewhere overall

# ensure every contract bone has at least some weight (report)
used_groups = set()
for o in final_meshes:
    used_groups.update(g.name for g in o.vertex_groups)
missing = [b.name for b in arm_data.bones if b.name not in used_groups]
log("bones:", len(arm_data.bones), "unweighted groups:", missing)

# ============================================================================
# ANIMATIONS
# ============================================================================
log("building animations")
arm.animation_data_create()

REST_R = {b.name: b.matrix_local.to_3x3() for b in arm_data.bones}
ANIM_BONES = [
    "pelvis", "spine_01", "spine_02", "chest", "neck", "head",
    "clavicle.L", "upper_arm.L", "forearm.L", "hand.L",
    "clavicle.R", "upper_arm.R", "forearm.R", "hand.R",
    "thigh.L", "shin.L", "foot.L", "toe.L",
    "thigh.R", "shin.R", "foot.R", "toe.R",
    "jaw", "eye.L", "eye.R", "eyelid_upper.L", "eyelid_upper.R",
    "eyelid_lower.L", "eyelid_lower.R",
] + list(finger_bones.keys())


def local_quat_world_euler(bone, rx, ry, rz):
    R = REST_R[bone]
    Dm = Euler((D(rx), D(ry), D(rz)), "XYZ").to_matrix()
    return (R.inverted() @ Dm @ R).to_quaternion()


def local_quat_world_axis(bone, axis, deg):
    R = REST_R[bone]
    Dm = Matrix.Rotation(D(deg), 3, axis.normalized())
    return (R.inverted() @ Dm @ R).to_quaternion()


def local_loc_world(bone, delta):
    R = REST_R[bone]
    return R.inverted() @ Vector(delta)


def reset_pose():
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
        pb.scale = (1, 1, 1)


def make_action2(name, n_frames, pose_fn, step=1):
    """pose_fn(t, frame) -> {bone: {'rot':(rx,ry,rz), 'loc':(x,y,z), 'axis':(ax,ay,az,deg)}}"""
    reset_pose()
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    arm.animation_data.action = act
    frames = list(range(0, n_frames + 1, step))
    if frames[-1] != n_frames:
        frames.append(n_frames)
    samples = []
    used_rot = set()
    used_loc = set()
    for f in frames:
        pose = pose_fn(f / n_frames, f)
        samples.append((f, pose))
        for b, spec in pose.items():
            if "rot" in spec or "axis" in spec:
                used_rot.add(b)
            if "loc" in spec:
                used_loc.add(b)
    prev_q = {}
    for f, pose in samples:
        for b in used_rot:
            pb = arm.pose.bones[b]
            spec = pose.get(b, {})
            if "axis" in spec:
                ax = spec["axis"]
                q = local_quat_world_axis(b, Vector(ax[:3]), ax[3])
            elif "rot" in spec:
                q = local_quat_world_euler(b, *spec["rot"])
            else:
                q = (1, 0, 0, 0)
            q = q.copy()
            pq = prev_q.get(b)
            if pq is not None and q.dot(pq) < 0.0:
                q.negate()
            prev_q[b] = q
            pb.rotation_quaternion = q
            pb.keyframe_insert("rotation_quaternion", frame=f)
        for b in used_loc:
            pb = arm.pose.bones[b]
            spec = pose.get(b, {})
            d = spec.get("loc", (0, 0, 0))
            pb.location = local_loc_world(b, d)
            pb.keyframe_insert("location", frame=f)
    arm.animation_data.action = None
    reset_pose()
    log("action", name, "frames", n_frames, "rot bones", len(used_rot), "loc bones", len(used_loc))
    return act


# finger curl axes (toward palm normal +Z) per hand
finger_curl_axis = {}
for sx in (1, -1):
    side = "L" if sx > 0 else "R"
    for bname, (base, tip, fdir) in finger_bones.items():
        if bname.endswith("." + side):
            axis = fdir.cross(Vector((0, 0, 1)))
            if axis.length < 1e-4:
                axis = Vector((1, 0, 0))
            finger_curl_axis[bname] = axis.normalized()


def set_finger_pose(pose, side, curl_base, curl_amp=0.0, phase=0.0, freq=1.0, t=0.0, spread=0.0):
    names = ["thumb", "finger_index", "finger_middle", "finger_ring", "finger_pinky"]
    for i, n in enumerate(names):
        b = n + "." + side
        if b not in finger_curl_axis:
            continue
        deg = curl_base + curl_amp * math.sin(2 * math.pi * freq * t + phase + i * 0.7)
        # spread rotates around palm normal? small
        pose[b] = {"axis": (*finger_curl_axis[b], deg)}


def pose_idle(t, f):
    p = {}
    ph = 2 * math.pi * t
    b = math.sin(2 * ph)  # 2 breaths per 4s cycle
    p["spine_01"] = {"rot": (-0.8 * b, 0, 0)}
    p["spine_02"] = {"rot": (-0.6 * b, 0, 0)}
    p["chest"] = {"rot": (1.6 * b, 0, 0)}
    p["neck"] = {"rot": (-0.6 * b, 0, 0)}
    p["head"] = {"rot": (0.4 * b + 0.4 * math.sin(ph), 0.5 * math.sin(ph * 2 + 0.8), 1.1 * math.sin(ph + 0.5))}
    p["pelvis"] = {"loc": (0, 0, 0.0012 * b)}
    for sx in (1, -1):
        side = "L" if sx > 0 else "R"
        s = sx
        p["clavicle." + side] = {"rot": (0, -s * 0.6 * b, 0)}
        p["upper_arm." + side] = {"rot": (0.6 * math.sin(ph + 0.4), -s * 1.6 * b, 0)}
        p["forearm." + side] = {"rot": (0, -s * 1.2 * math.sin(2 * ph + 0.5), 0)}
        p["hand." + side] = {"rot": (0, -s * 1.8 * math.sin(ph + 1.0), 0)}
        p["thigh." + side] = {"rot": (-0.5 * b, 0, 0)}
        p["shin." + side] = {"rot": (0.4 * b, 0, 0)}
        p["toe." + side] = {"rot": (2.0 * math.sin(2 * ph + (0.5 if sx > 0 else 1.8)), 0, 0)}
        set_finger_pose(p, side, 3.0, 2.8, phase=0.4 * sx, freq=2, t=t)
    p["eye.L"] = {"rot": (0.6 * math.sin(2 * ph), 1.2 * math.sin(ph + 0.3), 0)}
    p["eye.R"] = {"rot": (0.6 * math.sin(2 * ph), 1.2 * math.sin(ph + 0.3), 0)}
    return p


def pose_sleep(t, f):
    p = {}
    ph = 2 * math.pi * t
    b = math.sin(ph)
    p["spine_01"] = {"rot": (-1.4 * b, 0, 0)}
    p["spine_02"] = {"rot": (-1.1 * b, 0, 0)}
    p["chest"] = {"rot": (2.6 * b, 0, 0)}
    p["neck"] = {"rot": (-1.0 * b, 2.0, 0)}
    p["head"] = {"rot": (0.8 * b, 5.0, -6.0 + 0.6 * math.sin(ph + 0.5))}
    p["pelvis"] = {"loc": (0, 0, 0.0020 * b)}
    p["jaw"] = {"rot": (2.0 + 0.6 * b, 0, 0)}
    for sx in (1, -1):
        side = "L" if sx > 0 else "R"
        s = sx
        p["clavicle." + side] = {"rot": (0, -s * 1.2 * b, 0)}
        p["upper_arm." + side] = {"rot": (2.0 * (1 if sx > 0 else -1), -s * (2.0 + 1.2 * b), 0)}
        p["forearm." + side] = {"rot": (0, -s * (5.0 + 1.0 * b), 0)}
        p["hand." + side] = {"rot": (0, -s * 2.0, 0)}
        p["thigh." + side] = {"rot": (-1.2 * b, 0, s * 1.5)}
        p["shin." + side] = {"rot": (1.0 * b, 0, 0)}
        p["toe." + side] = {"rot": (1.0 * math.sin(ph * 2 + sx), 0, 0)}
        set_finger_pose(p, side, 6.0, 1.6, phase=0.6 * sx, freq=3, t=t)
    p["eyelid_upper.L"] = {"rot": (2.0, 0, 0)}
    p["eyelid_upper.R"] = {"rot": (2.0, 0, 0)}
    p["eyelid_lower.L"] = {"rot": (-1.0, 0, 0)}
    p["eyelid_lower.R"] = {"rot": (-1.0, 0, 0)}
    return p


def pose_blink(t, f):
    # 16 frames @24fps ~0.67s
    p = {}
    # closed envelope: 0 at t=0, 1 around t=0.35, 0 at t=1
    if t < 0.12:
        e = smoothstep(0.0, 0.12, t) * 0.75
    elif t < 0.40:
        e = 0.75 + 0.25 * smoothstep(0.12, 0.28, t)
    elif t < 0.56:
        e = 1.0
    elif t < 0.85:
        e = 1.0 - smoothstep(0.56, 0.85, t)
    else:
        e = 0.0
    p["eyelid_upper.L"] = {"rot": (46.0 * e, 0, 0)}
    p["eyelid_upper.R"] = {"rot": (46.0 * e, 0, 0)}
    p["eyelid_lower.L"] = {"rot": (-8.0 * e, 0, 0)}
    p["eyelid_lower.R"] = {"rot": (-8.0 * e, 0, 0)}
    p["head"] = {"rot": (0.8 * e, 0, 0)}
    p["eye.L"] = {"rot": (2.0 * e, 0, 0)}
    p["eye.R"] = {"rot": (2.0 * e, 0, 0)}
    return p


def pose_giggle(t, f):
    p = {}
    ph = 2 * math.pi * t
    w = 3  # 3 bounces per clip
    b = math.sin(ph * w)
    bounce = math.sin(math.pi * w * t) ** 2
    p["pelvis"] = {"loc": (0, 0, 0.0075 * bounce), "rot": (-1.5 * b, 0, 0)}
    p["spine_01"] = {"rot": (2.2 * b, 0, 0)}
    p["spine_02"] = {"rot": (2.0 * b, 0, 0.6 * math.sin(ph * 2))}
    p["chest"] = {"rot": (3.0 * math.sin(ph * w + 0.5), 0, 0)}
    p["neck"] = {"rot": (-4.0, 0, 0)}
    p["head"] = {"rot": (-8.0 + 4.5 * math.sin(ph * w + 0.8), 2.5 * math.sin(ph * 2), 4.0 * math.sin(ph * 2 + 0.4))}
    p["jaw"] = {"rot": (4.0 + 3.0 * math.sin(ph * w + 0.4), 0, 0)}
    p["eyelid_upper.L"] = {"rot": (11.0 + 5.0 * b, 0, 0)}
    p["eyelid_upper.R"] = {"rot": (11.0 + 5.0 * b, 0, 0)}
    p["eyelid_lower.L"] = {"rot": (-4.0 - 2.0 * b, 0, 0)}
    p["eyelid_lower.R"] = {"rot": (-4.0 - 2.0 * b, 0, 0)}
    for sx in (1, -1):
        side = "L" if sx > 0 else "R"
        s = sx
        off = 0.0 if sx > 0 else 1.1
        p["clavicle." + side] = {"rot": (0, -s * (4.0 + 3.0 * math.sin(ph * w + off)), 0)}
        p["upper_arm." + side] = {"rot": (7.0 * math.sin(ph * 2 + off), -s * (10.0 + 10.0 * math.sin(ph * w + off)), 0)}
        p["forearm." + side] = {"rot": (0, -s * (14.0 + 12.0 * math.sin(ph * w + 1.0 + off)), 3.0 * math.sin(ph * w + off))}
        p["hand." + side] = {"rot": (0, -s * 8.0 * math.sin(ph * w + 1.4 + off), 0)}
        p["thigh." + side] = {"rot": (-10.0 - 10.0 * math.sin(ph * w + (0.0 if sx > 0 else math.pi)), 0, s * 2.0 * b)}
        p["shin." + side] = {"rot": (-9.0 - 9.0 * math.sin(ph * w + 0.6 + (0.0 if sx > 0 else math.pi)), 0, 0)}
        p["foot." + side] = {"rot": (4.0 * math.sin(ph * w + off), 0, 0)}
        p["toe." + side] = {"rot": (4.0 * math.sin(ph * w + 1.0 + off), 0, 0)}
        set_finger_pose(p, side, 8.0, 7.0, phase=off, freq=w, t=t)
    p["eye.L"] = {"rot": (0, 2.0 * math.sin(ph * 2), 0)}
    p["eye.R"] = {"rot": (0, 2.0 * math.sin(ph * 2), 0)}
    return p


def pose_cry(t, f):
    p = {}
    ph = 2 * math.pi * t
    env = max(0.0, math.sin(math.pi * t)) ** 0.35
    tremor = math.sin(ph * 5)
    sob = math.sin(ph * 2)
    p["pelvis"] = {"loc": (0, 0, 0.0025 * abs(sob) * env), "rot": (-1.0 * env, 0, 0.8 * math.sin(ph * 3) * env)}
    p["spine_01"] = {"rot": (-3.0 * env + 2.0 * tremor * env, 0, 0)}
    p["spine_02"] = {"rot": (-2.0 * env + 1.5 * math.sin(ph * 4 + 0.4) * env, 0, 0)}
    p["chest"] = {"rot": (4.0 * env + 2.0 * math.sin(ph * 4) * env, 0, 0)}
    p["neck"] = {"rot": (-3.0 * env, 2.0 * math.sin(ph * 3) * env, 0)}
    p["head"] = {"rot": (-5.0 * env + 3.0 * math.sin(ph * 4) * env, 4.0 * math.sin(ph * 2.5) * env, 10.0 * math.sin(ph * 3) * env)}
    p["jaw"] = {"rot": ((8.0 + 3.0 * math.sin(ph * 5)) * env, 0, 0)}
    p["eyelid_upper.L"] = {"rot": ((18.0 + 8.0 * math.sin(ph * 5)) * env, 0, 0)}
    p["eyelid_upper.R"] = {"rot": ((18.0 + 8.0 * math.sin(ph * 5)) * env, 0, 0)}
    p["eyelid_lower.L"] = {"rot": (-6.0 * env, 0, 0)}
    p["eyelid_lower.R"] = {"rot": (-6.0 * env, 0, 0)}
    for sx in (1, -1):
        side = "L" if sx > 0 else "R"
        s = sx
        off = 0.0 if sx > 0 else math.pi
        p["clavicle." + side] = {"rot": (0, -s * (5.0 + 4.0 * math.sin(ph * 4 + off)) * env, 0)}
        p["upper_arm." + side] = {"rot": (8.0 * math.sin(ph * 3 + off) * env, -s * (8.0 + 10.0 * math.sin(ph * 4 + off)) * env, 0)}
        p["forearm." + side] = {"rot": (0, -s * (15.0 + 15.0 * math.sin(ph * 4 + 1.0 + off)) * env, 5.0 * math.sin(ph * 3 + off) * env)}
        p["hand." + side] = {"rot": (0, -s * 10.0 * math.sin(ph * 5 + off) * env, 0)}
        p["thigh." + side] = {"rot": (-(8.0 + 8.0 * math.sin(ph * 4 + off)) * env, 0, s * 2.0 * env)}
        p["shin." + side] = {"rot": (-(10.0 + 10.0 * math.sin(ph * 4 + 0.6 + off)) * env, 0, 0)}
        p["foot." + side] = {"rot": (6.0 * math.sin(ph * 4 + off) * env, 0, 0)}
        p["toe." + side] = {"rot": (5.0 * math.sin(ph * 5 + off) * env, 0, 0)}
        set_finger_pose(p, side, 2.0, 5.0 * env, phase=off, freq=5, t=t)
    p["eye.L"] = {"rot": (2.0 * math.sin(ph * 4) * env, 2.0 * math.sin(ph * 3) * env, 0)}
    p["eye.R"] = {"rot": (2.0 * math.sin(ph * 4) * env, 2.0 * math.sin(ph * 3) * env, 0)}
    return p


def pose_surprise(t, f):
    p = {}
    pulse = math.exp(-((t - 0.20) / 0.075) ** 2) + 0.35 * math.exp(-((t - 0.45) / 0.12) ** 2)
    if t < 0.01:
        pulse = 0.0
    p["pelvis"] = {"loc": (0, 0, 0.008 * pulse)}
    p["spine_01"] = {"rot": (-4.0 * pulse, 0, 0)}
    p["spine_02"] = {"rot": (-3.0 * pulse, 0, 0)}
    p["chest"] = {"rot": (5.0 * pulse, 0, 0)}
    p["neck"] = {"rot": (-4.0 * pulse, 0, 0)}
    p["head"] = {"rot": (-8.0 * pulse, 0, 2.0 * pulse)}
    p["jaw"] = {"rot": (5.0 * pulse, 0, 0)}
    p["eyelid_upper.L"] = {"rot": (-5.0 * pulse, 0, 0)}
    p["eyelid_upper.R"] = {"rot": (-5.0 * pulse, 0, 0)}
    p["eyelid_lower.L"] = {"rot": (5.0 * pulse, 0, 0)}
    p["eyelid_lower.R"] = {"rot": (5.0 * pulse, 0, 0)}
    for sx in (1, -1):
        side = "L" if sx > 0 else "R"
        s = sx
        p["clavicle." + side] = {"rot": (0, -s * 5.0 * pulse, 0)}
        p["upper_arm." + side] = {"rot": (-6.0 * pulse, -s * 18.0 * pulse, 0)}
        p["forearm." + side] = {"rot": (0, -s * 12.0 * pulse, 0)}
        p["hand." + side] = {"rot": (0, -s * 6.0 * pulse, 0)}
        p["thigh." + side] = {"rot": (-10.0 * pulse, 0, s * 2.0 * pulse)}
        p["shin." + side] = {"rot": (-8.0 * pulse, 0, 0)}
        p["foot." + side] = {"rot": (-4.0 * pulse, 0, 0)}
        p["toe." + side] = {"rot": (-6.0 * pulse, 0, 0)}
        set_finger_pose(p, side, 2.0, 0.0, phase=0.0, freq=1, t=0.0)
        for n in ["thumb", "finger_index", "finger_middle", "finger_ring", "finger_pinky"]:
            b = n + "." + side
            if b in finger_curl_axis:
                p[b] = {"axis": (*finger_curl_axis[b], -6.0 * pulse)}
    p["eye.L"] = {"rot": (-4.0 * pulse, 0, 0)}
    p["eye.R"] = {"rot": (-4.0 * pulse, 0, 0)}
    return p


actions = []
actions.append(make_action2("idle", 96, pose_idle, step=2))
actions.append(make_action2("blink", 16, pose_blink, step=1))
actions.append(make_action2("giggle", 40, pose_giggle, step=1))
actions.append(make_action2("cry", 48, pose_cry, step=1))
actions.append(make_action2("sleep", 132, pose_sleep, step=3))
actions.append(make_action2("surprise", 18, pose_surprise, step=1))

scene.frame_start = 0
scene.frame_end = 132

# ============================================================================
# EXPORT GLB
# ============================================================================
log("exporting GLB")
# select only armature + final meshes
bpy.ops.object.select_all(action="DESELECT")
arm.select_set(True)
for o in final_meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = arm
reset_pose()
arm.animation_data.action = None

export_kwargs = dict(
    filepath=GLB_PATH,
    export_format="GLB",
    use_selection=True,
    export_yup=True,
    export_apply=False,
    export_animations=True,
    export_animation_mode="ACTIONS",
    export_frame_range=False,
    export_force_sampling=True,
    export_optimize_animation_size=True,
    export_anim_single_armature=True,
    export_skins=True,
    export_all_influences=False,
    export_def_bones=False,
    export_morph=False,
    export_lights=False,
    export_cameras=False,
    export_materials="EXPORT",
    export_image_format="AUTO",
)
try:
    bpy.ops.export_scene.gltf(**export_kwargs)
except TypeError as e:
    log("gltf export TypeError, retrying without optional args:", e)
    for k in ("export_optimize_animation_size", "export_anim_single_armature", "export_def_bones"):
        export_kwargs.pop(k, None)
    bpy.ops.export_scene.gltf(**export_kwargs)

log("GLB size MB:", round(os.path.getsize(GLB_PATH) / 1048576.0, 2))
# make sure preview renders use the rest pose (exporter may leave actions applied)
if arm.animation_data:
    arm.animation_data.action = None
reset_pose()
arm.data.pose_position = 'REST'
scene.frame_set(0)
bpy.context.view_layer.update()

# ============================================================================
# PREVIEW RENDERS (not exported)
# ============================================================================
log("preparing preview render")
# enhance materials for render only
def enhance_materials():
    b = skin_final.node_tree.nodes["Principled BSDF"]
    if "Subsurface Weight" in b.inputs:
        b.inputs["Subsurface Weight"].default_value = 0.10
        b.inputs["Subsurface Radius"].default_value = (1.0, 0.30, 0.16)
        b.inputs["Subsurface Scale"].default_value = 0.010
        b.inputs["Specular IOR Level"].default_value = 0.5
    b = fabric_final.node_tree.nodes["Principled BSDF"]
    if "Sheen Weight" in b.inputs:
        b.inputs["Sheen Weight"].default_value = 0.25
        b.inputs["Sheen Roughness"].default_value = 0.5
    b = mat_eye.node_tree.nodes["Principled BSDF"]
    b.inputs["Coat Weight"].default_value = 1.0
    b.inputs["Coat Roughness"].default_value = 0.02


enhance_materials()

# backdrop blanket plane
bpy.ops.mesh.primitive_plane_add(size=3.5, location=(0, 0, 0.0))
backdrop = bpy.context.object
backdrop.name = "Preview_Backdrop"
mat_back = bpy.data.materials.new("Preview_Backdrop_Mat")
mat_back.use_nodes = True
nt = mat_back.node_tree
bs = nt.nodes["Principled BSDF"]
bs.inputs["Base Color"].default_value = (0.055, 0.055, 0.058, 1.0)
bs.inputs["Roughness"].default_value = 0.93
tc = nt.nodes.new("ShaderNodeTexCoord")
n1 = nt.nodes.new("ShaderNodeTexNoise")
n1.inputs["Scale"].default_value = 160.0
n1.inputs["Detail"].default_value = 4.0
nt.links.new(tc.outputs["Object"], n1.inputs["Vector"])
b1 = nt.nodes.new("ShaderNodeBump")
b1.inputs["Strength"].default_value = 0.28
b1.inputs["Distance"].default_value = 0.0018
nt.links.new(n1.outputs["Fac"], b1.inputs["Height"])
nt.links.new(b1.outputs["Normal"], bs.inputs["Normal"])
n2 = nt.nodes.new("ShaderNodeTexNoise")
n2.inputs["Scale"].default_value = 7.0
n2.inputs["Detail"].default_value = 2.5
nt.links.new(tc.outputs["Object"], n2.inputs["Vector"])
ramp = nt.nodes.new("ShaderNodeValToRGB")
ramp.color_ramp.elements[0].position = 0.35
ramp.color_ramp.elements[0].color = (0.040, 0.042, 0.048, 1.0)
ramp.color_ramp.elements[1].position = 0.70
ramp.color_ramp.elements[1].color = (0.080, 0.075, 0.068, 1.0)
nt.links.new(n2.outputs["Fac"], ramp.inputs["Fac"])
nt.links.new(ramp.outputs["Color"], bs.inputs["Base Color"])
backdrop.data.materials.append(mat_back)

world = bpy.data.worlds.new("Preview_World")
scene.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.02, 0.024, 0.032, 1.0)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.35


def add_area(loc, energy, size, color=(1, 1, 1), target=(0, 0.0, 0.07)):
    d = bpy.data.lights.new("Preview_L", "AREA")
    d.energy = energy
    d.size = size
    d.color = color
    o = bpy.data.objects.new("Preview_L", d)
    bpy.context.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return o


add_area((-0.50, 0.42, 0.85), 15.0, 0.60, (1.0, 0.90, 0.78), target=(0, 0.02, 0.06))
add_area((0.72, 0.08, 0.62), 5.0, 0.80, (0.72, 0.84, 1.0), target=(0, 0.02, 0.06))
add_area((0.05, -0.70, 0.42), 4.0, 0.55, (1.0, 0.95, 0.88), target=(0, -0.05, 0.05))
add_area((0.0, 0.60, 0.30), 8.0, 0.45, (0.78, 0.88, 1.0), target=(0, 0.16, 0.08))

cam_data = bpy.data.cameras.new("Preview_Cam")
cam = bpy.data.objects.new("Preview_Cam", cam_data)
bpy.context.collection.objects.link(cam)
scene.camera = cam


def set_cam(loc, target, up=Vector((0, 1, 0)), lens=55, fstop=None, focus=None):
    cam_data.lens = lens
    loc = Vector(loc)
    target = Vector(target)
    fwd = (target - loc).normalized()
    right = fwd.cross(up).normalized()
    cup = right.cross(fwd).normalized()
    M = Matrix((right, cup, -fwd)).transposed().to_4x4()
    M.translation = loc
    cam.matrix_world = M
    if fstop is not None:
        cam_data.dof.use_dof = True
        cam_data.dof.aperture_fstop = fstop
        cam_data.dof.focus_distance = (target - loc).length if focus is None else focus
    else:
        cam_data.dof.use_dof = False


scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 24 if QUICK else 96
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 6
scene.cycles.diffuse_bounces = 3
scene.cycles.glossy_bounces = 3
scene.cycles.transmission_bounces = 2
scene.render.resolution_x = 768 if QUICK else 1024
scene.render.resolution_y = 768 if QUICK else 1024
scene.render.image_settings.file_format = "PNG"
scene.render.film_transparent = False
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = 0.0

# full body preview
set_cam((0.16, 0.34, 0.82), (0.0, -0.005, 0.055), lens=58, fstop=8.0)
scene.render.filepath = PREVIEW_PATH
log("rendering preview", PREVIEW_PATH)
bpy.ops.render.render(write_still=True)

# face portrait
head_center = Vector((0.0, 0.188, 0.100))
set_cam((0.035, 0.085, 0.41), head_center, lens=95, fstop=4.0)
scene.render.filepath = FACE_PATH
log("rendering face", FACE_PATH)
bpy.ops.render.render(write_still=True)

if os.environ.get("PUPS_DEBUG", "0") == "1":
    set_cam((0.34, -0.30, 0.34), (0.19, -0.04, 0.055), lens=85, fstop=8)
    scene.render.filepath = "/tmp/opencode/pups_hand_dbg.png"
    bpy.ops.render.render(write_still=True)
    set_cam((0.26, -0.42, 0.34), (0.065, -0.22, 0.045), lens=85, fstop=8)
    scene.render.filepath = "/tmp/opencode/pups_feet_dbg.png"
    bpy.ops.render.render(write_still=True)
    set_cam((0.0, 0.02, 0.55), (0.0, 0.188, 0.10), lens=85, fstop=8)
    scene.render.filepath = "/tmp/opencode/pups_face_top_dbg.png"
    bpy.ops.render.render(write_still=True)

# stats
tris = 0
for o in final_meshes:
    t = sum(len(p.vertices) - 2 for p in o.data.polygons)
    tris += t
    log("mesh", o.name, "tris", t, "verts", len(o.data.vertices))
log("TOTAL TRIS", tris, "GLB MB", round(os.path.getsize(GLB_PATH) / 1048576.0, 2))
log("done")
