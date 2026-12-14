# オープニング画面・OGP 用：立体の日本列島にダーツが刺さった絵
# blender -b -P tools/blender/hero.py -- public/data.js out.jpg 2400 1350 [wide|tall] [samples]
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bmesh  # noqa: E402
import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402
from common import (area_light, camera, hex_rgb, link, make_dart, material, point_light,  # noqa: E402
                    render, reset, setup_render, world_color)

args = sys.argv[sys.argv.index("--") + 1:]
data_js, out, W, H = args[0], args[1], int(args[2]), int(args[3])
preset = args[4] if len(args) > 4 else "wide"
samples = int(args[5]) if len(args) > 5 else 192
HIT = "長野県"

src = open(data_js, encoding="utf-8").read()
D = json.loads(src[src.index("{"):src.rindex("}") + 1])
to3 = lambda x, y: ((x - 500) / 100, -(y - 433) / 100)  # noqa: E731


def rings(d):
    for sub in d.split("M")[1:]:
        pts = []
        for tok in sub.replace("Z", "").split("L"):
            if tok:
                x, y = map(float, tok.split(","))
                pts.append(to3(x, y))
        if len(pts) >= 4:
            if pts[0] == pts[-1]:
                pts.pop()
            # 小さすぎる島は省く
            xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            if (max(xs) - min(xs)) + (max(ys) - min(ys)) > 0.09:
                yield pts


reset()
setup_render(W, H, samples=samples)
world_color(hex_rgb("#050b1a"), 1.0)
random.seed(7)

land_mats = [material(f"land{i}", c, rough=0.55, coat=0.3) for i, c in enumerate(["#1d4a5e", "#18405a", "#215269", "#163a50"])]
hit_mat = material("hit", "#ffd36b", metal=0.3, rough=0.3, emit="#ffb43a", emit_strength=2.2)
hit_pos = None

for p in D["prefs"]:
    bm = bmesh.new()
    for ring in rings(p["d"]):
        vs = [bm.verts.new((x, y, 0)) for x, y in ring]
        try:
            bm.faces.new(vs)
        except ValueError:
            pass
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        if f.normal.z < 0:
            f.normal_flip()
    h = 0.34 if p["name"] == HIT else 0.1 + random.random() * 0.03
    ext = bmesh.ops.extrude_face_region(bm, geom=list(bm.faces))
    top = [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=top, vec=(0, 0, h))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(p["name"])
    bm.to_mesh(me)
    bm.free()
    o = link(bpy.data.objects.new(p["name"], me))
    o.data.materials.append(hit_mat if p["name"] == HIT else random.choice(land_mats))
    # 都道府県の境目が光を拾うように角を少し丸める
    bev = o.modifiers.new("bevel", "BEVEL")
    bev.width = 0.012
    bev.limit_method = "ANGLE"
    if p["name"] == HIT:
        o.location.z = 0.0
        xs = [v.co.x for v in me.vertices]
        ys = [v.co.y for v in me.vertices]
        hit_pos = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2 + 0.05, h))

# 海：暗い水面に経緯線のような薄い格子
sea = bpy.data.materials.new("sea")
sea.use_nodes = True
nt = sea.node_tree
N, L = nt.nodes, nt.links
pr = N["Principled BSDF"]
pr.inputs["Base Color"].default_value = (*hex_rgb("#081833"), 1)
pr.inputs["Roughness"].default_value = 0.42
pr.inputs["Emission Color"].default_value = (*hex_rgb("#3d7bd9"), 1)
tc = N.new("ShaderNodeTexCoord")
sep = N.new("ShaderNodeSeparateXYZ")
L.new(tc.outputs["Object"], sep.inputs[0])


def gridline(sock):
    sc2 = N.new("ShaderNodeMath"); sc2.operation = "MULTIPLY"; sc2.inputs[1].default_value = 2.0  # noqa: E702
    L.new(sock, sc2.inputs[0])
    fr = N.new("ShaderNodeMath"); fr.operation = "PINGPONG"; fr.inputs[1].default_value = 0.5  # noqa: E702
    L.new(sc2.outputs[0], fr.inputs[0])
    lt = N.new("ShaderNodeMath"); lt.operation = "LESS_THAN"; lt.inputs[1].default_value = 0.014  # noqa: E702
    L.new(fr.outputs[0], lt.inputs[0])
    return lt.outputs[0]


mx = N.new("ShaderNodeMath"); mx.operation = "MAXIMUM"  # noqa: E702
L.new(gridline(sep.outputs["X"]), mx.inputs[0])
L.new(gridline(sep.outputs["Y"]), mx.inputs[1])
st = N.new("ShaderNodeMath"); st.operation = "MULTIPLY"; st.inputs[1].default_value = 0.09  # noqa: E702
L.new(mx.outputs[0], st.inputs[0])
# 遠くの格子ほど暗くして奥行きを出す
lp = N.new("ShaderNodeLightPath")
mr = N.new("ShaderNodeMapRange")
mr.inputs["From Min"].default_value = 3.0
mr.inputs["From Max"].default_value = 12.0
mr.inputs["To Min"].default_value = 1.0
mr.inputs["To Max"].default_value = 0.0
L.new(lp.outputs["Ray Length"], mr.inputs["Value"])
fade = N.new("ShaderNodeMath"); fade.operation = "MULTIPLY"  # noqa: E702
L.new(st.outputs[0], fade.inputs[0])
L.new(mr.outputs["Result"], fade.inputs[1])
L.new(fade.outputs[0], pr.inputs["Emission Strength"])
bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, -0.01))
bpy.context.active_object.data.materials.append(sea)

# 当たった場所から広がる光の輪
ring_mat = material("ring", "#ffd36b", emit="#ffc04d", emit_strength=3)
for r, th in ((0.45, 0.007), (0.8, 0.005), (1.2, 0.0035)):
    bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=th, major_segments=128, minor_segments=6,
                                     location=(hit_pos.x, hit_pos.y, hit_pos.z + 0.01))
    bpy.context.active_object.data.materials.append(ring_mat)

# ダーツ：右手前の上空から飛んできて刺さった向き
dart = make_dart(0.21)
body_dir = Vector((0.7, -0.32, 0.68)).normalized()
dart.rotation_mode = "QUATERNION"
dart.rotation_quaternion = (-body_dir).to_track_quat("X", "Z")
dart.location = hit_pos - body_dir * 0.08

point_light("hitGlow", hit_pos + Vector((0, 0, 0.5)), 60, color=(1.0, 0.7, 0.35), radius=0.3)

if preset == "tall":
    # 縦長：南西の上空から北東を見て、列島が縦に伸びて見えるように
    cam = camera((hit_pos.x - 3.6, hit_pos.y - 4.4, 6.2), target=(hit_pos.x - 0.55, hit_pos.y - 0.85, 0), lens=27)
else:
    cam = camera((hit_pos.x + 0.8, hit_pos.y - 5.4, 4.8), target=(hit_pos.x - 1.5, hit_pos.y + 0.35, 0), lens=31)
cam.data.dof.use_dof = True
cam.data.dof.focus_distance = (cam.location - hit_pos).length
cam.data.dof.aperture_fstop = 2.8

key = area_light("key", (-4, -6, 7), (0, 0, 0), 8, 1600, color=(0.75, 0.85, 1.0))
key.rotation_euler = (math.radians(45), 0, math.radians(-30))
area_light("rim", (6, 8, 3), (math.radians(-70), 0, math.radians(150)), 6, 900, color=(1.0, 0.72, 0.45))
if out.lower().endswith(".jpg"):
    bpy.context.scene.render.image_settings.file_format = "JPEG"
    bpy.context.scene.render.image_settings.quality = 84
render(os.path.abspath(out))
