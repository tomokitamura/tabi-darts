# 指で弾いて投げるとき用：後ろから見たダーツが軸まわりに回転するコマ画像（背景透過）
# blender -b -P tools/blender/flick.py -- public/assets/flick
# 出力：f00.png〜f11.png（90° で一周＝フライト4枚なので継ぎ目なくループ）と flick.json（先端の位置）
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from bpy_extras.object_utils import world_to_camera_view  # noqa: E402
from mathutils import Vector  # noqa: E402
from common import area_light, camera, hex_rgb, make_dart, render, reset, setup_render, world_color  # noqa: E402

outdir = os.path.abspath(sys.argv[sys.argv.index("--") + 1])
os.makedirs(outdir, exist_ok=True)
W, H, N = 300, 400, 12

reset()
sc = setup_render(W, H, samples=96, transparent=True)
world_color(hex_rgb("#8e95a3"), 0.9)
dart = make_dart()
# 後ろ・やや上から先端の方向を見る：先端は画面の上の方、フライトが手前に大きく写る
cam = camera((-19.5, -3.0, 10.5), target=(-6.6, 0, 0.0), lens=36)
area_light("key", (-10, -8, 10), (math.radians(40), 0, math.radians(-30)), 12, 1600)
area_light("rim", (4, 8, 6), (math.radians(-55), 0, math.radians(150)), 8, 700, color=(1.0, 0.85, 0.6))
area_light("fill", (-20, 6, -4), (math.radians(-110), 0, 0), 10, 300, color=(0.7, 0.8, 1.0))

bpy.context.view_layer.update()
tip = world_to_camera_view(sc, cam, Vector((0, 0, 0)))
for i in range(N):
    dart.rotation_euler = (math.radians(90 * i / N), 0, 0)
    render(os.path.join(outdir, f"f{i:02d}.png"))

meta = {"w": W, "h": H, "frames": N, "tipX": round(tip.x, 4), "tipY": round(1 - tip.y, 4)}
with open(os.path.join(outdir, "flick.json"), "w") as f:
    json.dump(meta, f)
print("META", meta)
