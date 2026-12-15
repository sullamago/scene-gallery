#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""波罗水电站 山体绿化：在现有白膜场景上就地加工（bpy，远端 Blender 执行）。

输入  远端场景（已 build_boluo_blender.py 构建）
素材  D:\\boluo\\polyhaven\\{textures,models,hdris}
输出  D:\\boluo\\boluo_terrain_green.glb / green_shot.png

做四件事：
  1. 地形材质换 Poly Haven PBR：按高程/坡度混合 草(低缓) / 岩石(高陡)，2k 贴图三通道(Diffuse/Nor/Rough)
  2. 撒地被：草簇/苔藓/低矮地被 沿缓坡+河谷散布（只在水面以上，避开坝体与水域）
  3. HDRI：世界环境用清晨雾山 HDRI 做 IBL + 背景
  4. 渲染 + 导出 GLB

坐标：X 东 Y 北 Z 上，米；地形 401x401 step30 half6000，高程 -6..2009（相对河床）
"""
from __future__ import annotations

import json
import math
import os
import random

import bpy
from mathutils import Vector

ASSETS = r"D:\boluo\polyhaven_dl\assets"
OUT = r"D:\boluo"
DATA = os.path.join(OUT, "boluo_terrain.json")
BLEND = os.path.join(OUT, "boluo_terrain_green.blend")
GLB = os.path.join(OUT, "boluo_terrain_green.glb")
SHOT = os.path.join(OUT, "green_shot.png")

with open(DATA, "r", encoding="utf-8") as f:
    D = json.load(f)
N = D["grid"]["n"]
STEP = D["grid"]["step"]
HALF = D["meta"]["half_m"]
Z = D["grid"]["z_local"]
WATER_Z = D["meta"]["normal_pool_z"]


def grid_z(i: int, j: int) -> float:
    i = min(max(i, 0), N - 1)
    j = min(max(j, 0), N - 1)
    return float(Z[j * N + i])


def sample_z(x: float, y: float) -> float:
    fi = (x + HALF) / STEP
    fj = (y + HALF) / STEP
    i0 = min(max(int(math.floor(fi)), 0), N - 2)
    j0 = min(max(int(math.floor(fj)), 0), N - 2)
    tx, ty = fi - i0, fj - j0
    return (grid_z(i0, j0) * (1 - tx) * (1 - ty) + grid_z(i0 + 1, j0) * tx * (1 - ty)
            + grid_z(i0, j0 + 1) * (1 - tx) * ty + grid_z(i0 + 1, j0 + 1) * tx * ty)


def slope_at(x: float, y: float) -> float:
    """坡度：法线与竖直夹角余弦（1=水平，0=垂直）。"""
    d = STEP
    zx = (sample_z(x + d, y) - sample_z(x - d, y)) / (2 * d)
    zy = (sample_z(x, y + d) - sample_z(x, y - d)) / (2 * d)
    return 1.0 / math.sqrt(1 + zx * zx + zy * zy)


def _bsdf(mat):
    if not mat.use_nodes:
        mat.use_nodes = True
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    return None


def load_img(path: str, srgb: bool):
    """加载贴图并设为 Non-Color（法线/粗糙度）或 sRGB（颜色）。"""
    img = bpy.data.images.load(path, check_existing=True)
    try:
        img.colorspace_settings.name = "sRGB" if srgb else "Non-Color"
    except Exception:  # noqa: BLE001
        pass
    return img


def tex_node(nodes, img, x, y, label):
    n = nodes.new("ShaderNodeTexImage")
    n.image = img
    n.location = (x, y)
    n.label = label
    n.interpolation = "Smart"
    return n


def build_terrain_material_realistic():
    """（写实路线，已弃用）按高程+坡度混合真实草/岩贴图。保留以便对比。"""
    mat = bpy.data.materials.get("MapMat_Terrain") or bpy.data.materials.new("MapMat_Terrain")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    nodes.clear()
    links = mat.node_tree.links

    out = nodes.new("ShaderNodeOutputMaterial"); out.location = (1500, 200)
    bsdf = nodes.new("ShaderNodeBsdfPrincipled"); bsdf.location = (1200, 200)
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Roughness"].default_value = 0.93
    bsdf.inputs["Metallic"].default_value = 0.0

    # ---- UV：用 Geometry Position 的 XY，按 90m 平铺 ----
    geo = nodes.new("ShaderNodeNewGeometry"); geo.location = (-1600, 400)
    sep = nodes.new("ShaderNodeSeparateXYZ"); sep.location = (-1400, 400)
    links.new(geo.outputs["Position"], sep.inputs["Vector"])

    def uv_scale(x, y):
        mul = nodes.new("ShaderNodeVectorMath"); mul.operation = "SCALE"
        mul.inputs["Scale"].default_value = 1.0 / 180.0
        mul.location = (x, y)
        links.new(geo.outputs["Position"], mul.inputs["Vector"])
        return mul

    uv = uv_scale(-1200, 500)

    def tex_set(tid, x, y):
        base = os.path.join(ASSETS, "textures", tid)
        d = tex_node(nodes, load_img(os.path.join(base, f"{tid}_diffuse_2k.jpg"), True), x, y, tid + " diff")
        n = tex_node(nodes, load_img(os.path.join(base, f"{tid}_nor_gl_2k.jpg"), False), x, y - 260, tid + " nor")
        r = tex_node(nodes, load_img(os.path.join(base, f"{tid}_rough_2k.jpg"), False), x, y - 520, tid + " rough")
        for t in (d, n, r):
            links.new(uv.outputs["Vector"], t.inputs["Vector"])
        return d, n, r

    grass = tex_set("leafy_grass", -900, 700)
    dry = tex_set("grass_ground", -450, 700)
    rock = tex_set("rocky_terrain", 0, 700)

    # ---- 权重：绿化为主调；只有高海拔 + 极陡坡才露岩石 ----
    # 高程映射：z 1350→0（草），z 1950→1（岩）——大部分山体保持绿/草色
    zrange = nodes.new("ShaderNodeMapRange"); zrange.location = (-1200, -200)
    zrange.inputs["From Min"].default_value = 1350.0
    zrange.inputs["From Max"].default_value = 1950.0
    links.new(sep.outputs["Z"], zrange.inputs["Value"])
    steep = nodes.new("ShaderNodeMapRange"); steep.location = (-1200, -450)
    steep.inputs["From Min"].default_value = 0.50   # 只有极陡坡 ny<0.5 才露岩
    steep.inputs["From Max"].default_value = 0.25
    links.new(sep.outputs["Z"], steep.inputs["Value"])  # 占位，稍后改接 normal.z

    # normal.z（Geometry Normal 的 Z）
    nsep = nodes.new("ShaderNodeSeparateXYZ"); nsep.location = (-1600, 0)
    links.new(geo.outputs["Normal"], nsep.inputs["Vector"])
    links.new(nsep.outputs["Z"], steep.inputs["Value"])

    # 岩权重 = max(高程权重, 陡坡权重)
    rock_w = nodes.new("ShaderNodeMath"); rock_w.operation = "MAXIMUM"; rock_w.location = (-950, -300)
    links.new(zrange.outputs["Result"], rock_w.inputs[0])
    links.new(steep.outputs["Result"], rock_w.inputs[1])
    clamp = nodes.new("ShaderNodeClamp"); clamp.location = (-750, -300)
    links.new(rock_w.outputs[0], clamp.inputs["Value"])
    rw = clamp.outputs["Result"]

    # 旱草权重：低海拔绿草，高海拔才偏旱草（阈值抬高，保持绿意）
    dryrange = nodes.new("ShaderNodeMapRange"); dryrange.location = (-1200, -700)
    dryrange.inputs["From Min"].default_value = 700.0
    dryrange.inputs["From Max"].default_value = 1500.0
    links.new(sep.outputs["Z"], dryrange.inputs["Value"])
    dws = nodes.new("ShaderNodeMath"); dws.operation = "MULTIPLY"; dws.location = (-750, -650)
    links.new(dryrange.outputs["Result"], dws.inputs[0])
    one_minus = nodes.new("ShaderNodeMath"); one_minus.operation = "SUBTRACT"; one_minus.location = (-750, -450)
    one_minus.inputs[0].default_value = 1.0
    links.new(rw, one_minus.inputs[1])
    links.new(one_minus.outputs[0], dws.inputs[1])
    gw = dws.outputs[0]  # 草权重 = (1-岩权重)*旱草比例

    def mix3(a, b, c):
        """先按 gw 在 a(绿草)/b(旱草)混，再按 rw 混入 c(岩)。"""
        m1 = nodes.new("ShaderNodeMixRGB"); m1.blend_type = "MIX"; m1.location = (450, a.location.y if hasattr(a, 'location') else 0)
        links.new(gw, m1.inputs["Fac"])
        links.new(a.outputs["Color"], m1.inputs[1])
        links.new(b.outputs["Color"], m1.inputs[2])
        m2 = nodes.new("ShaderNodeMixRGB"); m2.blend_type = "MIX"; m2.location = (750, 200)
        links.new(rw, m2.inputs["Fac"])
        links.new(m1.outputs["Color"], m2.inputs[1])
        links.new(c.outputs["Color"], m2.inputs[2])
        return m2.outputs["Color"]

    diff_out = mix3(grass[0], dry[0], rock[0])

    # 绿色增强：提高整体饱和度，再按草权重(1-rw)叠一层绿色 tint，
    # 让"绿化"观感更浓；岩石区(高 rw)不受影响，保留裸岩质感。
    hue = nodes.new("ShaderNodeHueSaturation"); hue.location = (900, 500)
    hue.inputs["Saturation"].default_value = 1.45
    links.new(diff_out, hue.inputs["Color"])
    green_tint = nodes.new("ShaderNodeMixRGB"); green_tint.blend_type = "MULTIPLY"
    green_tint.location = (1050, 500)
    green_tint.inputs[2].default_value = (0.62, 0.92, 0.55, 1.0)  # 偏绿增益
    inv_rw = nodes.new("ShaderNodeMath"); inv_rw.operation = "SUBTRACT"
    inv_rw.location = (900, 350); inv_rw.inputs[0].default_value = 1.0
    links.new(rw, inv_rw.inputs[1])
    tint_fac = nodes.new("ShaderNodeMath"); tint_fac.operation = "MULTIPLY"
    tint_fac.location = (1000, 350); tint_fac.inputs[1].default_value = 0.65
    links.new(inv_rw.outputs[0], tint_fac.inputs[0])
    links.new(tint_fac.outputs[0], green_tint.inputs["Fac"])
    links.new(hue.outputs["Color"], green_tint.inputs[1])
    links.new(green_tint.outputs["Color"], bsdf.inputs["Base Color"])

    # 法线：三张法线图混合 → NormalMap
    nor_out = mix3(grass[1], dry[1], rock[1])
    nmap = nodes.new("ShaderNodeNormalMap"); nmap.location = (1000, -200)
    nmap.inputs["Strength"].default_value = 0.6
    links.new(nor_out, nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    # 粗糙度：混合 rough 图（近似用 diff 的权重）
    rough_out = mix3(grass[2], dry[2], rock[2])
    rmap = nodes.new("ShaderNodeMapRange"); rmap.location = (1000, -600)
    rmap.inputs["From Min"].default_value = 0.0
    rmap.inputs["From Max"].default_value = 1.0
    rmap.inputs["To Min"].default_value = 0.75
    rmap.inputs["To Max"].default_value = 1.0
    links.new(rough_out, rmap.inputs["Value"])
    links.new(rmap.outputs["Result"], bsdf.inputs["Roughness"])

    print("[green] terrain PBR material ready (realistic)")
    return mat


def build_terrain_material_inkgreen():
    """艺术化「青绿山水」地形材质。

    思路：真实高原贴图远看一片土黄，怎么写实都不好看。改为风格化——
    主色由高程 ColorRamp 决定（谷底翠绿→低山青绿→中山苍绿→高山黛青→山脊淡墨），
    Poly Haven 贴图只取灰度做明暗/纹理扰动（保留质感、去掉土黄本色），
        法线贴图提供起伏，陡坡叠冷青色模拟山石皴法。
    """
    mat = bpy.data.materials.get("MapMat_Terrain") or bpy.data.materials.new("MapMat_Terrain")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    nodes.clear()
    links = mat.node_tree.links

    out = nodes.new("ShaderNodeOutputMaterial"); out.location = (1300, 300)
    bsdf = nodes.new("ShaderNodeBsdfPrincipled"); bsdf.location = (1000, 300)
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.9

    geo = nodes.new("ShaderNodeNewGeometry"); geo.location = (-1800, 400)
    sep = nodes.new("ShaderNodeSeparateXYZ"); sep.location = (-1550, 400)
    links.new(geo.outputs["Position"], sep.inputs["Vector"])

    # UV：世界 XY 按 150m 平铺
    uv = nodes.new("ShaderNodeVectorMath"); uv.operation = "SCALE"
    uv.inputs["Scale"].default_value = 1.0 / 150.0; uv.location = (-1550, 650)
    links.new(geo.outputs["Position"], uv.inputs["Vector"])

    def load_tex(tid, suffix, y, srgb):
        p = os.path.join(ASSETS, "textures", tid, f"{tid}_{suffix}_2k.jpg")
        n = tex_node(nodes, load_img(p, srgb), -1200, y, f"{tid} {suffix}")
        links.new(uv.outputs["Vector"], n.inputs["Vector"])
        return n

    grass_diff = load_tex("leafy_grass", "diffuse", 800, True)
    rock_diff = load_tex("rocky_terrain", "diffuse", 500, True)
    rock_nor = load_tex("rocky_terrain", "nor_gl", 200, False)

    # ---- 主色：高程艺术渐变（青绿山水）----
    # Z 范围约 -6..2009；分段映射到 ColorRamp 0..1
    hmap = nodes.new("ShaderNodeMapRange"); hmap.location = (-1250, -100)
    hmap.inputs["From Min"].default_value = 0.0
    hmap.inputs["From Max"].default_value = 2000.0
    links.new(sep.outputs["Z"], hmap.inputs["Value"])

    ramp = nodes.new("ShaderNodeValToRGB"); ramp.location = (-950, -100)
    cr = ramp.color_ramp
    cr.elements.remove(cr.elements[1])
    # 由低到高：谷底翠绿 → 低山青绿 → 中山苍绿 → 高山黛青 → 山脊淡墨青
    palette = [
        (0.00, (0.035, 0.19, 0.10, 1)),   # 谷底 深翠绿
        (0.16, (0.06,  0.28, 0.15, 1)),   # 低山 翠绿
        (0.34, (0.10,  0.35, 0.25, 1)),   # 中山 青绿
        (0.52, (0.14,  0.33, 0.33, 1)),   # 山腰 苍青
        (0.70, (0.19,  0.30, 0.38, 1)),   # 高山 黛青
        (0.86, (0.27,  0.35, 0.42, 1)),   # 山脊 淡墨
        (1.00, (0.40,  0.46, 0.50, 1)),   # 极高 远山泛白（压深）
    ]
    cr.elements[0].position = palette[0][0]
    cr.elements[0].color = palette[0][1]
    for pos, col in palette[1:]:
        el = cr.elements.new(pos); el.color = col
    links.new(hmap.outputs["Result"], ramp.inputs["Fac"])

    # ---- 贴图纹理扰动：Diffuse 转灰度 → 映射到 0.82~1.15 的明暗乘数 ----
    def gray_multiply(tex, y):
        bw = nodes.new("ShaderNodeRGBToBW"); bw.location = (-700, y)
        links.new(tex.outputs["Color"], bw.inputs["Color"])
        m = nodes.new("ShaderNodeMapRange"); m.location = (-500, y)
        m.inputs["From Min"].default_value = 0.05
        m.inputs["From Max"].default_value = 0.75
        m.inputs["To Min"].default_value = 0.82
        m.inputs["To Max"].default_value = 1.15
        links.new(bw.outputs["Val"], m.inputs["Value"])
        return m.outputs["Result"]

    hdetail = nodes.new("ShaderNodeMath"); hdetail.operation = "MULTIPLY"
    hdetail.location = (-250, 500)
    links.new(gray_multiply(grass_diff, 800), hdetail.inputs[0])
    links.new(gray_multiply(rock_diff, 350), hdetail.inputs[1])

    tint = nodes.new("ShaderNodeMixRGB"); tint.blend_type = "MULTIPLY"
    tint.inputs["Fac"].default_value = 1.0; tint.location = (0, 300)
    links.new(ramp.outputs["Color"], tint.inputs[1])
    links.new(hdetail.outputs[0], tint.inputs[2])

    # ---- 陡坡冷青叠色：法线 Z 越小越陡 → 混入黛青，模拟山石皴法 ----
    nsep = nodes.new("ShaderNodeSeparateXYZ"); nsep.location = (-1550, -400)
    links.new(geo.outputs["Normal"], nsep.inputs["Vector"])
    smap = nodes.new("ShaderNodeMapRange"); smap.location = (-1250, -400)
    smap.inputs["From Min"].default_value = 0.75
    smap.inputs["From Max"].default_value = 0.35
    links.new(nsep.outputs["Z"], smap.inputs["Value"])
    sc = nodes.new("ShaderNodeMixRGB"); sc.blend_type = "MIX"; sc.location = (250, 300)
    sc.inputs[2].default_value = (0.16, 0.28, 0.34, 1)  # 冷青石色
    links.new(smap.outputs["Result"], sc.inputs["Fac"])
    links.new(tint.outputs["Color"], sc.inputs[1])
    links.new(sc.outputs["Color"], bsdf.inputs["Base Color"])

    # ---- 法线：岩石法线弱扰动，保留起伏但不破坏色块 ----
    nmap = nodes.new("ShaderNodeNormalMap"); nmap.location = (650, -100)
    nmap.inputs["Strength"].default_value = 0.35
    links.new(rock_nor.outputs["Color"], nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    print("[green] terrain material: INK-GREEN landscape style")
    return mat


def build_terrain_material():
    style = os.environ.get("BOLUO_STYLE", "inkgreen")
    if style == "realistic":
        return build_terrain_material_realistic()
    return build_terrain_material_inkgreen()


def import_groundcover(mid: str):
    """导入 1k gltf 地被模型，返回其 mesh 对象列表（作为原型，稍后做链接副本）。"""
    gltf = os.path.join(ASSETS, "models", mid, f"{mid}_1k.gltf")
    if not os.path.isfile(gltf):
        print(f"[green] missing model {gltf}")
        return []
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=gltf)
    new = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    print(f"[green] imported {mid}: {len(new)} meshes")
    return new


def scatter_groundcover():
    """沿缓坡、水面以上的河谷/低山散布地被（复制对象、共享 mesh+材质）。"""
    random.seed(20261215)
    protos = []
    for mid in ["grass_bermuda_01", "moss_01", "weed_plant_02"]:
        protos += import_groundcover(mid)
    if not protos:
        print("[green] no groundcover prototypes, skip scatter")
        return 0

    # gltf 导入后 mesh 名是 Plane.xxx，不能靠名字找；直接持有 mesh 数据引用。
    # 每个模型被拆成多个 Plane（叶片），取面数最大的那个作为该模型的代表网格，
    # 这样撒出去的是完整草簇而不是零散小碎片。
    meshes = [o.data for o in protos if o.type == "MESH" and o.data]
    if not meshes:
        print("[green] no groundcover meshes retained, skip")
        return 0
    meshes.sort(key=lambda m: len(m.polygons), reverse=True)
    proto_meshes = meshes[:3]  # 三个模型各取面数最大的代表
    print("[green] groundcover meshes faces:", [len(m.polygons) for m in proto_meshes])

    # 原型对象移出场景；mesh 数据块仍被 proto_meshes 引用着不会丢
    for o in protos:
        bpy.data.objects.remove(o, do_unlink=True)

    spread = 4800.0     # 集中在河谷/低山
    targets = 180       # 实例数（用户要求更密；共享 mesh，面数可控）
    placed, tries = 0, 0
    insts = []
    while placed < targets and tries < targets * 60:
        tries += 1
        x = random.uniform(-spread, spread)
        y = random.uniform(-spread, spread)
        z = sample_z(x, y)
        ny = slope_at(x, y)
        if z < WATER_Z + 8 or z > 1250 or ny < 0.58:
            continue
        insts.append((x, y, z, ny, random.random()))
        placed += 1

    coll = bpy.data.collections.get("GroundCover") or bpy.data.collections.new("GroundCover")
    if coll.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(coll)

    for idx, (x, y, z, ny, r) in enumerate(insts):
        me = random.choice(proto_meshes)
        obj = bpy.data.objects.new(f"GC_{idx:03d}", me)
        coll.objects.link(obj)
        s = 0.7 + r * 0.8
        obj.scale = (s, s, s * (0.8 + 0.4 * r))
        obj.rotation_euler = (0, 0, random.uniform(0, 2 * math.pi))
        obj.location = (x, y, z + 1.5)
    print(f"[green] scattered {len(insts)} groundcover instances")
    return len(insts)


def setup_hdri():
    """世界环境 HDRI：默认 kloppenheim_06 黄昏天空（用户认可的那张），直接做背景+IBL。

    BOLUO_HDRI 可覆盖；BOLUO_HDRI_BG=0 则改用程序化天空、HDRI 只做照明。
    BOLUO_SKY_STRENGTH 控制天空亮度（4k 黄昏 HDRI 需压到 0.6 左右避免过曝）。
    """
    hdr_name = os.environ.get("BOLUO_HDRI", "kloppenheim_06")
    hdris_dir = os.path.join(ASSETS, "hdris")
    # 优先 4k，再 2k（kloppenheim_06 只有 4k，其余多为 2k）
    hdr = ""
    for res in ("4k", "2k"):
        p = os.path.join(hdris_dir, f"{hdr_name}_{res}.hdr")
        if os.path.isfile(p):
            hdr = p
            break
    world = bpy.data.worlds.get("World") or bpy.data.worlds.new("World")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld"); out.location = (400, 0)
    bg = nt.nodes.new("ShaderNodeBackground"); bg.location = (150, 0)
    show_bg = os.environ.get("BOLUO_HDRI_BG", "1") == "1"
    bg.inputs["Strength"].default_value = float(os.environ.get("BOLUO_SKY_STRENGTH", "0.42" if show_bg else "0.30"))
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    if hdr_name != "none" and hdr:
        env = nt.nodes.new("ShaderNodeTexEnvironment"); env.location = (-350, 100)
        env.image = load_img(hdr, True)
        env.projection = "EQUIRECTANGULAR"
        if show_bg:
            nt.links.new(env.outputs["Color"], bg.inputs["Color"])
            print("[green] HDRI as sky+IBL:", os.path.basename(hdr))
        else:
            sky = nt.nodes.new("ShaderNodeTexSky"); sky.location = (-350, -250)
            try:
                sky.sky_type = "NISHITA"           # Blender 4.x
            except TypeError:
                sky.sky_type = "MULTIPLE_SCATTERING"  # Blender 5.x
            sky.sun_elevation = math.radians(18)
            sky.sun_rotation = math.radians(120)
            sky.air_density = 1.2
            nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
            print("[green] HDRI IBL only:", os.path.basename(hdr), "bg=Nishita sky")
    else:
        bg.inputs["Color"].default_value = (0.62, 0.72, 0.82, 1.0)
        print("[green] HDRI fallback: solid sky")

    # 主照明：中性太阳，角度抬高减少死黑长影；HDRI 只补柔和环境光
    sun = bpy.data.objects.get("Sun")
    if sun and sun.type == "LIGHT":
        sun.data.energy = 0.85
        sun.data.angle = math.radians(14.0)
        sun.rotation_euler = (math.radians(42), 0, math.radians(120))


def render_and_export():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES" if os.environ.get("BOLUO_CYCLES") == "1" else "BLENDER_EEVEE"
    scene.render.resolution_x = 1400
    scene.render.resolution_y = 1000
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = SHOT
    # Standard 保留黄昏暖色；过曝靠降低 HDRI sky strength 控制（AgX 会丢失暖色）
    vt = os.environ.get("BOLUO_VIEW", "Standard")
    try:
        scene.view_settings.view_transform = vt
    except TypeError:
        scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = float(os.environ.get("BOLUO_EXPOSURE", "-0.55"))
    # 机位：默认全景（能看全绿化分布），BOLUO_CAM=close 看近景贴图细节
    cam_mode = os.environ.get("BOLUO_CAM", "hero")
    cam = scene.camera or bpy.data.objects.get("Camera")
    if not cam:
        cam_d = bpy.data.cameras.new("Camera")
        cam = bpy.data.objects.new("Camera", cam_d)
        bpy.context.collection.objects.link(cam)
        scene.camera = cam
    presets = {
        "hero":  ((7200, -8200, 5200), (0, 0, 350), 42),   # 全景：整个 12km 山地+河谷
        "close": ((1500, -2100, 1000), (-300, 300, 220), 58),  # 近景：缓坡草甸/地被细节
        "dam":   ((900, -2400, 900),   (0, 0, 60),   50),   # 坝区
        "valley":((2600, -1200, 900),  (0, 400, 180), 55),  # 河谷：水面+两岸植被
        # 开阔低机位（实测：坡度平缓+前方视野开阔），抬头看远山与黄昏天空
        "ground_a": (-2400, 1800, 0, 45),
        "ground_b": (600, -2400, 300, 48),
        "ground_c": (-4200, -300, 300, 46),
    }
    # all = 一次渲染所有机位；否则单机位
    modes = list(presets.keys()) if cam_mode == "all" else [cam_mode]
    cam.data.clip_end = 40000
    scene.camera = cam
    for m in modes:
        spec = presets.get(m, presets["hero"])
        if len(spec) == 4:  # 低机位：(x,y,朝向角°,焦距)
            px, py, deg, focal = spec
            a = math.radians(deg)
            pz = sample_z(px, py) + 8
            tx, ty = px + math.cos(a) * 2200, py + math.sin(a) * 2200
            tz = pz + 2200 * 0.10
            loc, tgt = (px, py, pz), (tx, ty, tz)
        else:              # 普通机位：(loc, tgt, focal)
            loc, tgt, focal = spec
        cam.location = loc
        cam.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        cam.data.lens = focal
        scene.render.filepath = SHOT.replace(".png", f"_{m}.png")
        bpy.ops.render.render(write_still=True)
        print(f"[green] rendered {m} -> {scene.render.filepath}")
    # 单机位时保持主文件名也有一份，方便工具默认取图
    if cam_mode == "hero":
        scene.render.filepath = SHOT

    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
    # GLB 导出放到独立 bridge 调用执行：open_mainfile 后本上下文无 window，
    # gltf 导出器 cursor_set 会报 NoneType。绿化脚本只负责材质/地被/HDRI/渲染/存盘。
    print("[green] blend saved; GLB export deferred to separate bridge call")


def main():
    print("[green] start greening ...")
    # 从存档加载白膜场景，保证可复现（存档由 build_boluo_blender.py 生成）
    if os.path.isfile(BLEND.replace("_green.blend", ".blend")):
        base_blend = BLEND.replace("_green.blend", ".blend")
        bpy.ops.wm.open_mainfile(filepath=base_blend)
        print("[green] loaded base blend:", base_blend)
    terrain = bpy.data.objects.get("Terrain")
    if not terrain:
        print("[green] ERROR: no Terrain object in scene; run build_boluo_blender.py first")
        return
    mat = build_terrain_material()
    if mat.name not in [m.name for m in terrain.data.materials]:
        terrain.data.materials.clear()
        terrain.data.materials.append(mat)
    else:
        terrain.data.materials.clear()
        terrain.data.materials.append(mat)
    scatter_groundcover()
    setup_hdri()
    render_and_export()
    print("[green] done.")


if __name__ == "__main__":
    main()
