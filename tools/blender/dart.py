# 飛んでくる／刺さるダーツの画像（先端が右端の中央、背景透過）
# blender -b -P tools/blender/dart.py -- public/assets/dart.png
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from common import area_light, camera, make_dart, render, reset, setup_render, world_color, hex_rgb  # noqa: E402

out = sys.argv[sys.argv.index("--") + 1]
W, H = 14.2, 3.9          # 写す範囲（Blender 単位）。先端 x=0 が右端に来る
PX = 1400
reset()
setup_render(PX, round(PX * H / W), samples=160, transparent=True)
world_color(hex_rgb("#8e95a3"), 0.9)

dart = make_dart()
dart.rotation_euler = (math.radians(28), 0, 0)  # 軸まわりに回してフライトを立体的に見せる

camera((-W / 2, -40, 0), ortho=W).rotation_euler = (math.radians(90), 0, 0)

# 上からの大きなソフトボックス（金属に光の帯が映る）＋ 下・後ろからのリム
area_light("key", (-6, -6, 8), (math.radians(35), 0, 0), 14, 1800, size_y=4)
area_light("fill", (-4, -10, -5), (math.radians(-120), 0, 0), 10, 250, color=(0.7, 0.8, 1.0))
area_light("rim", (-8, 8, 4), (math.radians(-60), 0, 0), 10, 500, color=(1.0, 0.85, 0.6))
render(os.path.abspath(out))
