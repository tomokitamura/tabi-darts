# Blender で素材を作るときの共通部品（blender -b -P <script> から import して使う）
import math
import bpy


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_render(w, h, samples=128, transparent=False, engine="CYCLES"):
    sc = bpy.context.scene
    sc.render.engine = engine
    sc.render.resolution_x = w
    sc.render.resolution_y = h
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = transparent
    sc.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in sc.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
    try:
        sc.view_settings.look = "AgX - Punchy"
    except TypeError:
        sc.view_settings.look = "None"
    if engine == "CYCLES":
        c = sc.cycles
        c.samples = samples
        c.use_denoising = True
        # Apple Silicon なら Metal（GPU）で描く
        try:
            prefs = bpy.context.preferences.addons["cycles"].preferences
            prefs.compute_device_type = "METAL"
            prefs.get_devices()
            for d in prefs.devices:
                d.use = True
            c.device = "GPU"
        except Exception as e:  # GPU が使えなければ CPU
            print("GPU unavailable:", e)
            c.device = "CPU"
    if not sc.world:
        sc.world = bpy.data.worlds.new("World")
    return sc


def world_color(rgb, strength=1.0):
    w = bpy.context.scene.world
    w.use_nodes = True
    bg = w.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (*rgb, 1)
    bg.inputs["Strength"].default_value = strength


def hex_rgb(h):
    h = h.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    # sRGB → リニア
    return tuple((c / 12.92) if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb)


def material(name, color, metal=0.0, rough=0.5, emit=None, emit_strength=0.0, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*(hex_rgb(color) if isinstance(color, str) else color), 1)
    p.inputs["Metallic"].default_value = metal
    p.inputs["Roughness"].default_value = rough
    if coat:
        p.inputs["Coat Weight"].default_value = coat
    if emit:
        p.inputs["Emission Color"].default_value = (*(hex_rgb(emit) if isinstance(emit, str) else emit), 1)
        p.inputs["Emission Strength"].default_value = emit_strength
    return m


def link(obj, coll=None):
    (coll or bpy.context.scene.collection).objects.link(obj)
    return obj


def smooth(obj, angle=35):
    me = obj.data
    for p in me.polygons:
        p.use_smooth = True
    # 角度で滑らか／シャープを分ける（Blender 4.1 以降）
    try:
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))
        obj.select_set(False)
    except Exception:
        pass


def lathe(name, profile, mat, segs=72):
    """X 軸まわりの回転体。profile は [(x, 半径), ...]"""
    verts, faces = [], []
    for x, r in profile:
        for i in range(segs):
            a = 2 * math.pi * i / segs
            verts.append((x, r * math.cos(a), r * math.sin(a)))
    n = len(profile)
    for j in range(n - 1):
        for i in range(segs):
            a, b = j * segs + i, j * segs + (i + 1) % segs
            faces.append((a, b, b + segs, a + segs))
    # 両端のふた
    faces.append(tuple(range(segs))[::-1])
    faces.append(tuple(range((n - 1) * segs, n * segs)))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    obj = link(bpy.data.objects.new(name, me))
    obj.data.materials.append(mat)
    smooth(obj)
    return obj


def make_dart(scale=1.0):
    """先端が原点・胴が -X 方向に伸びるダーツ（長さ約 14）。親の Empty を返す"""
    steel = material("steel", "#e8ecf2", metal=1.0, rough=0.12)
    tungsten = material("tungsten", "#b9c2cc", metal=1.0, rough=0.24)
    gold = material("goldAnod", "#f2b84b", metal=1.0, rough=0.22)
    ring = material("ringDark", "#1b2333", metal=0.6, rough=0.35)

    root = link(bpy.data.objects.new("dart", None))

    point = [(0.0, 0.0), (-0.12, 0.028), (-0.5, 0.055), (-2.6, 0.095), (-2.7, 0.12), (-2.85, 0.12)]
    o = lathe("point", point, steel, 48)
    o.parent = root

    prof = [(-2.85, 0.15), (-3.0, 0.24), (-3.35, 0.335)]
    x = -3.35
    k = 0
    while x > -6.5:  # ローレット加工のような溝
        r = 0.36 if k % 2 == 0 else 0.315
        prof += [(x, r), (x - 0.17, r)]
        x -= 0.19
        k += 1
    prof += [(x, 0.36), (x - 0.35, 0.3), (x - 0.5, 0.17)]
    o = lathe("barrel", prof, tungsten, 72)
    o.parent = root
    bx = x - 0.5

    o = lathe("collar", [(bx, 0.17), (bx - 0.25, 0.17)], ring, 48)
    o.parent = root
    # シャフトはフライトの後ろ端まで通す
    sh = [(bx - 0.25, 0.13), (bx - 1.2, 0.125), (bx - 1.3, 0.15), (bx - 1.5, 0.15), (bx - 1.55, 0.11), (bx - 6.05, 0.11), (bx - 6.1, 0.0)]
    o = lathe("shaft", sh, gold, 48)
    o.parent = root

    # フライト：赤〜金のグラデーション
    fm = bpy.data.materials.new("flight")
    fm.use_nodes = True
    nt = fm.node_tree
    p = nt.nodes["Principled BSDF"]
    p.inputs["Roughness"].default_value = 0.45
    p.inputs["Coat Weight"].default_value = 0.25
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs["X"], ramp.inputs["Fac"])
    ramp.color_ramp.interpolation = "CONSTANT"
    els = ramp.color_ramp.elements
    # 後ろ端（0）から：濃い赤 → 金の帯 → 赤 → 金の細帯 → 赤
    stops = [(0.0, "#a3102f"), (0.1, "#ffcf5a"), (0.17, "#e8213f"), (0.62, "#ffcf5a"), (0.65, "#e8213f")]
    els[0].position, els[0].color = stops[0][0], (*hex_rgb(stops[0][1]), 1)
    els[1].position, els[1].color = stops[1][0], (*hex_rgb(stops[1][1]), 1)
    for pos, c in stops[2:]:
        els.new(pos).color = (*hex_rgb(c), 1)
    nt.links.new(ramp.outputs["Color"], p.inputs["Base Color"])

    fx = bx - 1.5
    shape = [(fx, 0.12), (fx - 2.4, 1.75), (fx - 4.6, 1.62), (fx - 4.6, 0.12)]
    for i in range(4):
        me = bpy.data.meshes.new(f"flight{i}")
        verts = [(x, 0.0, z) for x, z in shape]
        me.from_pydata(verts, [], [(0, 1, 2, 3)])
        me.update()
        f = link(bpy.data.objects.new(f"flight{i}", me))
        f.data.materials.append(fm)
        sol = f.modifiers.new("solid", "SOLIDIFY")
        sol.thickness = 0.035
        sol.offset = 0
        bev = f.modifiers.new("bevel", "BEVEL")
        bev.width = 0.012
        f.rotation_euler = (math.radians(45 + 90 * i), 0, 0)
        f.parent = root
    root.scale = (scale, scale, scale)
    return root


def area_light(name, loc, rot, size, energy, color=(1, 1, 1), shape="RECTANGLE", size_y=None):
    ld = bpy.data.lights.new(name, "AREA")
    ld.energy = energy
    ld.color = color
    ld.shape = shape
    ld.size = size
    if size_y:
        ld.size_y = size_y
    o = link(bpy.data.objects.new(name, ld))
    o.location = loc
    o.rotation_euler = rot
    return o


def point_light(name, loc, energy, color=(1, 1, 1), radius=0.1):
    ld = bpy.data.lights.new(name, "POINT")
    ld.energy = energy
    ld.color = color
    ld.shadow_soft_size = radius
    o = link(bpy.data.objects.new(name, ld))
    o.location = loc
    return o


def look_at(obj, target):
    from mathutils import Vector
    d = Vector(target) - obj.location
    obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def camera(loc, target=None, lens=50, ortho=None):
    cd = bpy.data.cameras.new("cam")
    if ortho:
        cd.type = "ORTHO"
        cd.ortho_scale = ortho
    else:
        cd.lens = lens
    o = link(bpy.data.objects.new("cam", cd))
    o.location = loc
    if target:
        look_at(o, target)
    bpy.context.scene.camera = o
    return o


def render(path):
    sc = bpy.context.scene
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print("WROTE", path)
