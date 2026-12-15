#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""波罗水电站 · 真实感低机位场景（对照 Poly Haven kloppenheim_06 的观感）。

与前作区别：
  - 机位贴地平视（不是航拍俯瞰）
  - 地形用真实草地贴图 leafy_grass + 岩石 rocky_terrain，无强制绿 tint
  - 天空直接用 kloppenheim_06 黄昏 HDRI（同用户参考图）
  - 撒真实散落岩石模型（namaqualand_stones_01 / boulder_01 / rock_07）

素材 D:\\boluo\\polyhaven_dl\\assets；输入 D:\\boluo\\boluo_terrain.blend
输出 D:\\boluo\\real_*.png + 场景存 D:\\boluo\\real_scene.blend（GLB 由独立调用导出）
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
BASE_BLEND = os.path.join(OUT, "boluo_terrain.blend")
SAVE_BLEND = os.path.join(OUT, "real_scene.blend")
DATA = os.path.join(OUT, "boluo_terrain.json")
SHOT = os.path.join(OUT, "real_shot.png")

with open(DATA, "r", encoding="utf-8") as f:
    D = json.load(f)
N = D["grid"]["n"]
STEP = D["grid"]["step"]
HALF = D["meta"]["half_m"]
Z = D["grid"]["z_local"]
WATER_Z = D["meta"]["normal_pool_z"]


def grid_z(i, j):
    i = min(max(i, 0), N - 1); j = min(max(j, 0), N - 1)
    return float(Z[j * N + i])


def sample_z(x, y):
    fi = (x + HALF) / STEP; fj = (y + HALF) / STEP
    i0 = min(max(int(math.floor(fi)), 0), N - 2)
    j0 = min(max(int(math.floor(fj)), 0), N - 2)
    tx, ty = fi - i0, fj - j0
    return (grid_z(i0, j0) * (1 - tx) * (1 - ty) + grid_z(i0 + 1, j0) * tx * (1 - ty)
            + grid_z(i0, j0 + 1) * (1 - tx) * ty + grid_z(i0 + 1, j0 + 1) * tx * ty)


def slope_at(x, y):
    d = STEP
    zx = (sample_z(x + d, y) - sample_z(x - d, y)) / (2 * d)
    zy = (sample_z(x, y + d) - sample_z(x, y - d)) / (2 * d)
    return 1.0 / math.sqrt(1 + zx * zx + zy * zy)


def load_img(path, srgb):
    img = bpy.data.images.load(path, check_existing=True)
    try:
        img.colorspace_settings.name = "sRGB" if srgb else "Non-Color"
    except Exception:  # noqa: BLE001
        pass
    return img


def tex(nodes, links, path, x, y, srgb, uv):
    n = nodes.new("ShaderNodeTexImage")
    n.image = load_img(path, srgb); n.location = (x, y)
    links.new(uv.outputs["Vector"], n.inputs["Vector"])
    return n


def build_natural_terrain():
    """真实草地地形：leafy_grass(绿草) / grass_ground(枯草) / rocky_terrain(岩) 按高程坡度混合，无强制 tint。"""
    mat = bpy.data.materials.get("MapMat_Terrain") or bpy.data.materials.new("MapMat_Terrain")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes; nodes.clear()
    links = mat.node_tree.links

    out = nodes.new("ShaderNodeOutputMaterial"); out.location = (1400, 300)
    bsdf = nodes.new("ShaderNodeBsdfPrincipled"); bsdf.location = (1100, 300)
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Metallic"].default_value = 0.0

    geo = nodes.new("ShaderNodeNewGeometry"); geo.location = (-1800, 500)
    sep = nodes.new("ShaderNodeSeparateXYZ"); sep.location = (-1550, 500)
    links.new(geo.outputs["Position"], sep.inputs["Vector"])
    uv = nodes.new("ShaderNodeVectorMath"); uv.operation = "SCALE"
    uv.inputs["Scale"].default_value = 1.0 / 55.0; uv.location = (-1550, 700)  # 55m 平铺，近景细节
    links.new(geo.outputs["Position"], uv.inputs["Vector"])

    def tex_set(tid, x, y):
        base = os.path.join(ASSETS, "textures", tid)
        d = tex(nodes, links, os.path.join(base, f"{tid}_diffuse_2k.jpg"), x, y, True, uv)
        n = tex(nodes, links, os.path.join(base, f"{tid}_nor_gl_2k.jpg"), x, y - 240, False, uv)
        r = tex(nodes, links, os.path.join(base, f"{tid}_rough_2k.jpg"), x, y - 480, False, uv)
        return d, n, r

    grass = tex_set("leafy_grass", -1200, 800)
    dry = tex_set("grass_ground", -800, 800)
    rock = tex_set("rocky_terrain", -400, 800)

    # 岩权重：高海拔 + 陡坡
    zr = nodes.new("ShaderNodeMapRange"); zr.location = (-1200, -100)
    zr.inputs["From Min"].default_value = 950; zr.inputs["From Max"].default_value = 1700
    links.new(sep.outputs["Z"], zr.inputs["Value"])
    nsep = nodes.new("ShaderNodeSeparateXYZ"); nsep.location = (-1550, -300)
    links.new(geo.outputs["Normal"], nsep.inputs["Vector"])
    sr = nodes.new("ShaderNodeMapRange"); sr.location = (-1200, -350)
    sr.inputs["From Min"].default_value = 0.62; sr.inputs["From Max"].default_value = 0.32
    links.new(nsep.outputs["Z"], sr.inputs["Value"])
    mx = nodes.new("ShaderNodeMath"); mx.operation = "MAXIMUM"; mx.location = (-900, -200)
    links.new(zr.outputs["Result"], mx.inputs[0]); links.new(sr.outputs["Result"], mx.inputs[1])
    cl = nodes.new("ShaderNodeClamp"); cl.location = (-700, -200)
    links.new(mx.outputs[0], cl.inputs["Value"])
    rw = cl.outputs["Result"]

    # 旱草权重：中海拔偏枯草
    dr = nodes.new("ShaderNodeMapRange"); dr.location = (-1200, -650)
    dr.inputs["From Min"].default_value = 350; dr.inputs["From Max"].default_value = 1050
    links.new(sep.outputs["Z"], dr.inputs["Value"])
    inv = nodes.new("ShaderNodeMath"); inv.operation = "SUBTRACT"; inv.location = (-700, -500)
    inv.inputs[0].default_value = 1.0; links.new(rw, inv.inputs[1])
    gw = nodes.new("ShaderNodeMath"); gw.operation = "MULTIPLY"; gw.location = (-450, -550)
    links.new(dr.outputs["Result"], gw.inputs[0]); links.new(inv.outputs[0], gw.inputs[1])

    def mix3(a, b, c, y):
        m1 = nodes.new("ShaderNodeMixRGB"); m1.blend_type = "MIX"; m1.location = (450, y)
        links.new(gw.outputs[0], m1.inputs["Fac"])
        links.new(a.outputs["Color"], m1.inputs[1]); links.new(b.outputs["Color"], m1.inputs[2])
        m2 = nodes.new("ShaderNodeMixRGB"); m2.blend_type = "MIX"; m2.location = (700, y)
        links.new(rw, m2.inputs["Fac"])
        links.new(m1.outputs["Color"], m2.inputs[1]); links.new(c.outputs["Color"], m2.inputs[2])
        return m2.outputs["Color"]

    links.new(mix3(grass[0], dry[0], rock[0], 300), bsdf.inputs["Base Color"])
    nmap = nodes.new("ShaderNodeNormalMap"); nmap.location = (850, -200)
    nmap.inputs["Strength"].default_value = 0.7
    links.new(mix3(grass[1], dry[1], rock[1], -400), nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    bsdf.inputs["Roughness"].default_value = 0.92
    print("[real] natural terrain material ready")
    return mat


def import_rocks():
    protos = []
    for mid in ["namaqualand_stones_01", "boulder_01", "rock_07"]:
        p = os.path.join(ASSETS, "models", mid, f"{mid}_1k.gltf")
        if not os.path.isfile(p):
            print("[real] missing", p); continue
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=p)
        new = [o for o in bpy.data.objects if o not in before and o.type == "MESH" and o.data]
        protos += new
        print(f"[real] imported {mid}: {len(new)} meshes")
    return protos


def scatter_rocks():
    random.seed(61206)
    protos = import_rocks()
    if not protos:
        print("[real] no rocks, skip"); return 0
    meshes = [o.data for o in protos]
    for o in protos:
        bpy.data.objects.remove(o, do_unlink=True)

    coll = bpy.data.collections.get("Rocks") or bpy.data.collections.new("Rocks")
    if coll.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(coll)
    # 先在 4 个机位前方 300~1200m 集中撒（保证近景看得到石块）
    cam_anchors = [(-2400, 1800, 0), (600, -2400, 300), (-4200, -300, 300), (2700, 1800, 180)]
    spots = []
    for cx, cy, deg in cam_anchors:
        a = math.radians(deg)
        for _ in range(35):
            dist = random.uniform(300, 1300)
            off = random.uniform(-400, 400)
            x = cx + math.cos(a) * dist - math.sin(a) * off
            y = cy + math.sin(a) * dist + math.cos(a) * off
            spots.append((x, y))
    # 再全域随机补一批
    for _ in range(60):
        spots.append((random.uniform(-5000, 5000), random.uniform(-5000, 5000)))

    placed = 0
    for x, y in spots:
        if abs(x) > 5600 or abs(y) > 5600:
            continue
        z = sample_z(x, y); ny = slope_at(x, y)
        if z < WATER_Z + 6 or z > 1400 or ny < 0.5:
            continue
        me = random.choice(meshes)
        obj = bpy.data.objects.new(f"Rock_{placed:03d}", me)
        coll.objects.link(obj)
        s = 0.5 + random.random() * 1.2
        obj.scale = (s, s, s * (0.6 + random.random() * 0.5))
        obj.rotation_euler = (0, 0, random.random() * math.tau)
        obj.location = (x, y, z - 0.3)
        placed += 1
    print(f"[real] scattered {placed} rocks")
    return placed


def setup_sunset():
    hdr = os.path.join(ASSETS, "hdris", "kloppenheim_06_4k.hdr")
    world = bpy.data.worlds.get("World") or bpy.data.worlds.new("World")
    bpy.context.scene.world = world; world.use_nodes = True
    nt = world.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld"); out.location = (300, 0)
    bg = nt.nodes.new("ShaderNodeBackground"); bg.location = (100, 0)
    bg.inputs["Strength"].default_value = 0.6
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    if os.path.isfile(hdr):
        env = nt.nodes.new("ShaderNodeTexEnvironment"); env.location = (-200, 0)
        env.image = load_img(hdr, True)
        env.projection = "EQUIRECTANGULAR"
        nt.links.new(env.outputs["Color"], bg.inputs["Color"])
        print("[real] HDRI background:", os.path.basename(hdr))
    # 极弱太阳补一点地形方向感（主光来自 HDRI）
    sun = bpy.data.objects.get("Sun")
    if sun and sun.type == "LIGHT":
        sun.data.energy = 0.35
        sun.data.angle = math.radians(15)
        sun.rotation_euler = (math.radians(20), 0, math.radians(105))


def _cam_from(px, py, deg, focal=45, eye=8, pitch=0.0):
    """由位置+朝向角生成机位：相机贴地(地表+eye)，target 沿朝向延伸，略微抬头(pitch)。"""
    a = math.radians(deg)
    dx, dy = math.cos(a), math.sin(a)
    pz = sample_z(px, py)
    tx, ty = px + dx * 2200, py + dy * 2200
    tz = pz + eye + 2200 * (0.09 + pitch)  # 视线略微上扬，看远山天空
    return ((px, py), (tx, ty), pz + eye, tz, focal)


# 机位由地形数据实测筛选（坡度平缓 + 前方视野开阔），避免视线撞进山坡
CAMS = {
    "ground_a": _cam_from(-2400, 1800, 0, 45),      # 朝北开阔
    "ground_b": _cam_from(600, -2400, 300, 48),     # 朝西北
    "valley":   _cam_from(-4200, -300, 300, 46),    # 朝西北开阔
    "ridge":    _cam_from(2700, 1800, 180, 45),     # 朝南
}


def set_cam(scene, key):
    (px, py), (tx, ty), pz, tz, focal = CAMS[key]
    cam = scene.camera or bpy.data.objects.get("Camera")
    if not cam:
        cd = bpy.data.cameras.new("Camera"); cam = bpy.data.objects.new("Camera", cd)
        bpy.context.collection.objects.link(cam); scene.camera = cam
    cam.location = (px, py, pz)
    cam.rotation_euler = (Vector((tx, ty, tz)) - Vector((px, py, pz))).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = focal
    cam.data.clip_end = 40000
    scene.camera = cam


def main():
    if os.path.isfile(BASE_BLEND):
        bpy.ops.wm.open_mainfile(filepath=BASE_BLEND)
        print("[real] loaded base blend")
    terrain = bpy.data.objects.get("Terrain")
    if not terrain:
        print("[real] ERROR no Terrain"); return

    mat = build_natural_terrain()
    terrain.data.materials.clear(); terrain.data.materials.append(mat)
    scatter_rocks()
    setup_sunset()

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1400; scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = -0.7

    cam_mode = os.environ.get("BOLUO_CAM", "ground_a")
    keys = list(CAMS.keys()) if cam_mode == "all" else [cam_mode]
    for k in keys:
        set_cam(scene, k)
        scene.render.filepath = os.path.join(OUT, f"real_{k}.png")
        bpy.ops.render.render(write_still=True)
        print(f"[real] rendered {k} -> {scene.render.filepath}")

    bpy.ops.wm.save_as_mainfile(filepath=SAVE_BLEND)
    print("[real] done, saved", SAVE_BLEND)


if __name__ == "__main__":
    main()
