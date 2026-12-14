# ロゴ用：ダーツが刺さったダーツボード（背景透過）
# blender -b -P tools/blender/emblem.py -- public/assets/emblem.png [size] [nodart]
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from common import (area_light, camera, hex_rgb, link, make_dart, material, point_light,  # noqa: E402
                    render, reset, setup_render, smooth, world_color)

args = sys.argv[sys.argv.index("--") + 1:]
out = args[0]
size = int(args[1]) if len(args) > 1 else 512
with_dart = not (len(args) > 2 and args[2] == "nodart")

R = 8.0  # 得点エリアの半径


def board_material():
    """物体座標から極座標を出して、セクター・ダブル/トリプルリング・ブルを塗り分ける"""
    m = bpy.data.materials.new("board")
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    p = N["Principled BSDF"]
    p.inputs["Roughness"].default_value = 0.7

    tc = N.new("ShaderNodeTexCoord")
    sep = N.new("ShaderNodeSeparateXYZ")
    L.new(tc.outputs["Object"], sep.inputs[0])

    def math_node(op, a, b=None, val=None):
        n = N.new("ShaderNodeMath")
        n.operation = op
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                L.new(v, n.inputs[i])
        if val is not None:
            n.inputs[1].default_value = val
        return n.outputs[0]

    # 円柱を X 軸で 90° 倒しているので、盤面はローカル座標の XY 平面
    x, z = sep.outputs["X"], sep.outputs["Y"]
    r = math_node("DIVIDE", math_node("SQRT", math_node("ADD", math_node("MULTIPLY", x, x), math_node("MULTIPLY", z, z))), R)
    ang = math_node("ADD", math_node("ARCTAN2", z, x), math.pi)
    sector = math_node("FLOOR", math_node("ADD", math_node("DIVIDE", ang, 2 * math.pi / 20), 0.5))
    parity = math_node("MODULO", sector, 2)

    def mix(fac, a, b):
        n = N.new("ShaderNodeMix")
        n.data_type = "RGBA"
        ins = {i.identifier: i for i in n.inputs}
        L.new(fac, ins["Factor_Float"])
        for sock, v in ((ins["A_Color"], a), (ins["B_Color"], b)):
            if isinstance(v, tuple):
                sock.default_value = (*v, 1)
            else:
                L.new(v, sock)
        return {o.identifier: o for o in n.outputs}["Result_Color"]

    def band(lo, hi):  # lo <= r < hi なら 1
        return math_node("MULTIPLY", math_node("GREATER_THAN", r, lo), math_node("LESS_THAN", r, hi))

    navy, cream = hex_rgb("#13254a"), hex_rgb("#f4e7c8")
    red, gold = hex_rgb("#d8243f"), hex_rgb("#f2b84b")
    surround = hex_rgb("#070d1c")
    col = mix(parity, cream, navy)
    ringc = mix(parity, gold, red)
    col = mix(band(0.582, 0.629), col, ringc)
    col = mix(band(0.953, 1.0), col, ringc)
    col = mix(math_node("LESS_THAN", r, 0.094), col, gold)
    col = mix(math_node("LESS_THAN", r, 0.037), col, red)
    col = mix(math_node("GREATER_THAN", r, 1.0), col, surround)
    L.new(col, p.inputs["Base Color"])
    return m


reset()
setup_render(size, size, samples=128, transparent=True)
world_color(hex_rgb("#22365e"), 0.5)

# ボード本体（Y 方向が厚み、手前 = -Y）
bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=R * 1.24, depth=1.4, location=(0, 0.7, 0), rotation=(math.radians(90), 0, 0))
board = bpy.context.active_object
board.data.materials.append(board_material())
bev = board.modifiers.new("bevel", "BEVEL")
bev.width = 0.25
bev.segments = 4
smooth(board, 40)

# ワイヤー（銀色の輪）
wire = material("wire", "#d9dde6", metal=1.0, rough=0.2)
for f in (0.094, 0.582, 0.629, 0.953, 1.0):
    bpy.ops.mesh.primitive_torus_add(major_radius=R * f, minor_radius=0.035, major_segments=160, minor_segments=8,
                                     location=(0, -0.01, 0), rotation=(math.radians(90), 0, 0))
    bpy.context.active_object.data.materials.append(wire)
# 金の外枠
rim = material("rim", "#f2b84b", metal=1.0, rough=0.25)
bpy.ops.mesh.primitive_torus_add(major_radius=R * 1.24, minor_radius=0.22, major_segments=160, minor_segments=16,
                                 location=(0, 0.0, 0), rotation=(math.radians(90), 0, 0))
bpy.context.active_object.data.materials.append(rim)

if with_dart:
    from mathutils import Vector
    d = make_dart(0.95)
    # 先端がブルの少し右上に刺さり、胴は右上・手前へ突き出す
    body = Vector((0.62, -0.62, 0.48)).normalized()
    d.rotation_mode = "QUATERNION"
    d.rotation_quaternion = (-body).to_track_quat("X", "Z")
    d.location = Vector((0.3, 0.0, 0.3)) - body * 0.6

from mathutils import Vector  # noqa: E402
camera(tuple(Vector((-9, -30, 9)).normalized() * 60), target=(1.6, 0, 1.2), lens=80)
area_light("key", (-14, -18, 16), (0, 0, 0), 14, 2600)
bpy.data.objects["key"].rotation_euler = (math.radians(50), 0, math.radians(-35))
area_light("rim", (16, -6, 8), (math.radians(70), 0, math.radians(110)), 10, 900, color=(1.0, 0.8, 0.55))
point_light("glow", (0, -3, 0), 120, color=(1.0, 0.75, 0.4))
render(os.path.abspath(out))
