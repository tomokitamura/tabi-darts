# 結果カード用：和紙のテクスチャ（光の影響を受けない発光シェーダーで色をそのまま出す）
# blender -b -P tools/blender/washi.py -- public/assets/card.jpg
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from common import camera, hex_rgb, render, reset, setup_render  # noqa: E402

out = sys.argv[sys.argv.index("--") + 1]
reset()
sc = setup_render(1120, 1400, samples=16)
sc.view_settings.view_transform = "Standard"
sc.render.image_settings.file_format = "JPEG"
sc.render.image_settings.quality = 82

bpy.ops.mesh.primitive_plane_add(size=2, location=(0, 0, 0))
plane = bpy.context.active_object
plane.scale = (1.12 / 1.4, 1.0, 1)
m = bpy.data.materials.new("washi")
m.use_nodes = True
nt = m.node_tree
N, L = nt.nodes, nt.links
for n in list(N):
    if n.type == "BSDF_PRINCIPLED":
        N.remove(n)
em = N.new("ShaderNodeEmission")
L.new(em.outputs[0], N["Material Output"].inputs["Surface"])
tc = N.new("ShaderNodeTexCoord")

# 漉きムラ（大きなノイズ）
n1 = N.new("ShaderNodeTexNoise")
n1.inputs["Scale"].default_value = 3.0
n1.inputs["Detail"].default_value = 6
L.new(tc.outputs["Object"], n1.inputs["Vector"])
fibers = []
# 繊維（細長く引き伸ばし、ゆがませたノイズをいろいろな向きで重ねる）
for i, (sx, sy, rot) in enumerate(((38, 2.2, 0.3), (32, 2.6, 1.25), (42, 2.0, 2.1), (28, 2.4, 0.8), (36, 2.2, 2.6), (30, 2.8, 1.7))):
    # Mapping は「拡大→回転」の順なので、回転用と拡大用の2つに分ける
    m1 = N.new("ShaderNodeMapping")
    m1.inputs["Rotation"].default_value = (0, 0, rot)
    L.new(tc.outputs["Object"], m1.inputs["Vector"])
    mp = N.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (sx, sy, 1)
    L.new(m1.outputs[0], mp.inputs["Vector"])
    nz = N.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 1.0
    nz.inputs["Detail"].default_value = 2
    nz.inputs["Distortion"].default_value = 1.6
    nz.noise_dimensions = "4D"
    nz.inputs["W"].default_value = i * 7.3
    L.new(mp.outputs[0], nz.inputs["Vector"])
    rp = N.new("ShaderNodeValToRGB")
    rp.color_ramp.elements[0].position = 0.66
    rp.color_ramp.elements[1].position = 0.74
    L.new(nz.outputs["Fac"], rp.inputs["Fac"])
    fibers.append(rp.outputs["Color"])

base = N.new("ShaderNodeValToRGB")
base.color_ramp.elements[0].color = (*hex_rgb("#f3e3c0"), 1)
base.color_ramp.elements[1].color = (*hex_rgb("#fffaee"), 1)
L.new(n1.outputs["Fac"], base.inputs["Fac"])
col = base.outputs["Color"]
for f in fibers:
    mix = N.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "SCREEN"
    ins = {i.identifier: i for i in mix.inputs}
    ins["Factor_Float"].default_value = 0.3
    L.new(col, ins["A_Color"])
    L.new(f, ins["B_Color"])
    col = {o.identifier: o for o in mix.outputs}["Result_Color"]
L.new(col, em.inputs["Color"])
plane.data.materials.append(m)

c = camera((0, 0, 5), ortho=2.0)
c.rotation_euler = (0, 0, 0)
render(os.path.abspath(out))
