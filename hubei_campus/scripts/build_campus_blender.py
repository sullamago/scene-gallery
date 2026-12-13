# -*- coding: utf-8 -*-
"""
③ Blender bpy 挤出白膜：湖北大学校区

数据源 campus_data/hubei_university_campus.json（② 的产物，已投影为局部米制坐标）
两种跑法：
  A. 本机： blender --background --python scripts/build_campus_blender.py
  B. 远端： python tools/remote_build.py   （经 BlenderMCP 把本脚本+数据送到 .108 执行）

环境变量：
  CAMPUS_DATASET  数据 json 路径（默认与脚本同级的 campus_data/…）
  CAMPUS_OUT      输出目录（默认 = 数据所在目录 /out）
  CAMPUS_FORCE_CLEAR  1 = 无论场景里有什么都清空重建
  CAMPUS_RENDER   1 = 额外渲一张 EEVEE 预览图
"""
from __future__ import annotations

import json
import math
import os
import re
import time

import bmesh
import bpy
import mathutils
from mathutils import Vector

# ------------------------------------------------------------------ 配置

DEFAULT_OBJECTS = {"Cube", "Light", "Camera"}

CATEGORY_COLLECTION = {
    "library": "04_Library",
    "teaching": "05_Teaching",
    "academic": "06_Academic",
    "sports": "07_Sports_Buildings",
    "dormitory": "08_Dormitory",
    "residential": "09_Residential",
    "dining": "10_Dining",
    "admin_service": "11_Admin_Service",
    "other": "12_Other",
}

# 材质名是 Blender -> 网页端的契约，改名要同步改 web viewer
MATERIAL_SPEC = {
    # name: (base_color, roughness)
    "MapMat_GroundBase": ((0.52, 0.55, 0.50, 1.0), 0.95),
    "MapMat_CampusPad": ((0.66, 0.69, 0.65, 1.0), 0.90),
    "MapMat_RoadMajor": ((0.25, 0.27, 0.30, 1.0), 0.80),
    "MapMat_RoadMinor": ((0.42, 0.44, 0.47, 1.0), 0.85),
    "MapMat_Green": ((0.33, 0.55, 0.34, 1.0), 0.92),
    "MapMat_Track": ((0.76, 0.34, 0.22, 1.0), 0.82),
    "MapMat_Basketball": ((0.24, 0.48, 0.76, 1.0), 0.75),
    "MapMat_Tennis": ((0.36, 0.62, 0.40, 1.0), 0.82),
    "MapMat_Volleyball": ((0.78, 0.66, 0.42, 1.0), 0.82),
    "MapMat_SportsGround": ((0.36, 0.68, 0.62, 1.0), 0.82),
    "MapMat_Library": ((0.86, 0.45, 0.20, 1.0), 0.58),
    "MapMat_Teaching": ((0.26, 0.52, 0.82, 1.0), 0.62),
    "MapMat_Academic": ((0.50, 0.38, 0.76, 1.0), 0.62),
    "MapMat_SportsBld": ((0.16, 0.64, 0.62, 1.0), 0.55),
    "MapMat_Dormitory": ((0.54, 0.58, 0.64, 1.0), 0.68),
    "MapMat_Residential": ((0.72, 0.68, 0.62, 1.0), 0.70),
    "MapMat_Dining": ((0.88, 0.56, 0.24, 1.0), 0.65),
    "MapMat_AdminService": ((0.68, 0.64, 0.78, 1.0), 0.70),
    "MapMat_Other": ((0.74, 0.75, 0.76, 1.0), 0.72),
    "MapMat_GateStone": ((0.74, 0.72, 0.68, 1.0), 0.86),
    "MapMat_GateStoneDark": ((0.56, 0.54, 0.51, 1.0), 0.88),
    "MapMat_GateInscription": ((0.58, 0.14, 0.11, 1.0), 0.52),
    "MapMat_GateMetal": ((0.15, 0.16, 0.17, 1.0), 0.45),
    "MapMat_Lantern": ((0.78, 0.11, 0.09, 1.0), 0.38),
    "MapMat_AdminStone": ((0.82, 0.81, 0.77, 1.0), 0.80),
    "MapMat_AdminStoneDark": ((0.56, 0.55, 0.53, 1.0), 0.84),
    "MapMat_AdminLouver": ((0.55, 0.55, 0.53, 1.0), 0.74),
    "MapMat_AdminGranite": ((0.40, 0.29, 0.27, 1.0), 0.62),
    "MapMat_BackGlass": ((0.33, 0.39, 0.45, 1.0), 0.22),
    "MapMat_RoofTile": ((0.33, 0.34, 0.36, 1.0), 0.66),
    "MapMat_TeachTile": ((0.89, 0.88, 0.85, 1.0), 0.78),
    "MapMat_TeachBand": ((0.40, 0.40, 0.41, 1.0), 0.74),
    "MapMat_AdminGlass": ((0.22, 0.26, 0.30, 1.0), 0.28),
    "MapMat_SteelDark": ((0.30, 0.31, 0.33, 1.0), 0.52),
    "MapMat_AdminName": ((0.62, 0.15, 0.12, 1.0), 0.50),
    "MapMat_MissingMarker": ((0.64, 0.22, 0.88, 0.8), 0.40),
    "MapMat_GateMarker": ((0.84, 0.18, 0.18, 1.0), 0.45),
}

CATEGORY_MATERIAL = {
    "library": "MapMat_Library",
    "teaching": "MapMat_Teaching",
    "academic": "MapMat_Academic",
    "sports": "MapMat_SportsBld",
    "dormitory": "MapMat_Dormitory",
    "residential": "MapMat_Residential",
    "dining": "MapMat_Dining",
    "admin_service": "MapMat_AdminService",
    "other": "MapMat_Other",
}


# ------------------------------------------------------------------ 工具


def log(msg: str) -> None:
    print(f"[campus] {msg}", flush=True)


def resolve_paths() -> tuple[str, str]:
    here = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.getcwd()
    dataset = os.environ.get("CAMPUS_DATASET") or os.path.join(here, "..", "campus_data", "hubei_university_campus.json")
    dataset = os.path.abspath(dataset)
    out_dir = os.environ.get("CAMPUS_OUT") or os.path.join(os.path.dirname(dataset), "out")
    return dataset, os.path.abspath(out_dir)


def clear_scene(force: bool = False) -> None:
    names = {o.name for o in bpy.data.objects}
    unexpected = names - DEFAULT_OBJECTS
    if unexpected and not force:
        raise RuntimeError(
            f"场景里有 {len(unexpected)} 个非默认对象（例：{sorted(unexpected)[:5]}），"
            "为防误删已中止。确认可清空请设置 CAMPUS_FORCE_CLEAR=1。"
        )
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)
    for block in (bpy.data.meshes, bpy.data.curves, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for item in list(block):
            if item.users == 0:
                block.remove(item)
    # 兜底：把仍挂在场景主集合里的子集合清掉
    scene = bpy.context.scene
    for child in list(scene.collection.children):
        scene.collection.children.unlink(child)
    log("场景已清空")


def ensure_collection(name: str):
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
    return col


def make_material(name: str, color, roughness: float = 0.72):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        nt.nodes.clear()
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    return mat


def create_materials() -> dict:
    return {name: make_material(name, color, rough) for name, (color, rough) in MATERIAL_SPEC.items()}


def dedup_ring(ring, eps: float = 0.01):
    out = []
    for p in ring:
        if not out or abs(p[0] - out[-1][0]) > eps or abs(p[1] - out[-1][1]) > eps:
            out.append([p[0], p[1]])
    if len(out) >= 2 and abs(out[0][0] - out[-1][0]) <= eps and abs(out[0][1] - out[-1][1]) <= eps:
        out.pop()
    return out


def extruded_polygon(name: str, outer_xy, inner_rings_xy, height_m: float, z_base: float, mat, collection):
    """二维多边形（支持孔洞）沿 Z 拉伸 —— 用 2D 曲线填充后转 mesh，孔洞由 fill_mode 处理"""
    rings = [dedup_ring(outer_xy)] + [dedup_ring(r) for r in (inner_rings_xy or [])]
    rings = [r for r in rings if len(r) >= 3]
    if not rings:
        return None

    curve = bpy.data.curves.new(name + "_curve", type="CURVE")
    curve.dimensions = "2D"
    curve.fill_mode = "BOTH"
    curve.extrude = max(height_m * 0.5, 0.005)

    for ring in rings:
        sp = curve.splines.new("POLY")
        sp.points.add(len(ring) - 1)
        for i, (x, y) in enumerate(ring):
            sp.points[i].co = (x, y, 0.0, 1.0)
        sp.use_cyclic_u = True

    tmp = bpy.data.objects.new(name + "_tmp", curve)
    collection.objects.link(tmp)
    bpy.context.view_layer.update()

    depsgraph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(tmp.evaluated_get(depsgraph))

    collection.objects.unlink(tmp)
    bpy.data.objects.remove(tmp, do_unlink=True)
    bpy.data.curves.remove(curve)

    if len(mesh.vertices) == 0:
        bpy.data.meshes.remove(mesh)
        return None

    mesh.name = name + "_mesh"
    obj = bpy.data.objects.new(name, mesh)
    obj.location = (0.0, 0.0, z_base + height_m * 0.5)
    if mat is not None:
        obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def road_ribbon(name: str, coords_xy, width_m: float, z_base: float, mat, collection):
    if len(coords_xy) < 2:
        return None
    bm = bmesh.new()
    half = width_m * 0.5
    pts = [Vector((p[0], p[1], z_base)) for p in coords_xy]
    prev_l = prev_r = None
    for i, p in enumerate(pts):
        if i == 0:
            tangent = pts[1] - pts[0]
        elif i == len(pts) - 1:
            tangent = pts[-1] - pts[-2]
        else:
            t1 = (pts[i] - pts[i - 1])
            t2 = (pts[i + 1] - pts[i])
            t1 = t1.normalized() if t1.length > 1e-4 else Vector((0, 0, 0))
            t2 = t2.normalized() if t2.length > 1e-4 else Vector((0, 0, 0))
            tangent = t1 + t2
        if tangent.length < 1e-4:
            continue
        tangent.normalize()
        normal = Vector((-tangent.y, tangent.x, 0.0)) * half
        vl = bm.verts.new(p + normal)
        vr = bm.verts.new(p - normal)
        if prev_l is not None:
            try:
                bm.faces.new((prev_l, prev_r, vr, vl))
            except ValueError:
                pass
        prev_l, prev_r = vl, vr

    if not bm.faces:
        bm.free()
        return None
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def box_marker(name: str, x: float, y: float, size: float, height: float, mat, collection):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.scale = (size, size, height)
    obj.location = (x, y, height * 0.5)
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def sanitize(name: str) -> str:
    return re.sub(r'[\\/:*?"<>|\s]+', "_", name or "unnamed").strip("_") or "unnamed"


# ------------------------------------------------------------------ ④ 精模：主校门


def nearest_road_angle(dataset: dict, ax: float, ay: float) -> float:
    """取离锚点最近的线段方向，作为校门墙体的轴向（让门跟门前马路平行）"""
    best = None
    for road in dataset.get("roads", []):
        pts = road["coords_xy"]
        for i in range(len(pts) - 1):
            (x1, y1), (x2, y2) = pts[i], pts[i + 1]
            dx, dy = x2 - x1, y2 - y1
            l2 = dx * dx + dy * dy
            if l2 < 1e-6:
                continue
            t = max(0.0, min(1.0, ((ax - x1) * dx + (ay - y1) * dy) / l2))
            d = math.hypot(ax - (x1 + t * dx), ay - (y1 + t * dy))
            if best is None or d < best[0]:
                best = (d, math.atan2(dy, dx))
    return best[1] if best else 0.0


def add_local_box(name, origin, ang, lx, ly, lz, sx, sy, sz, mat, collection):
    """在「门体局部坐标系」里放一个盒子：lx 沿墙、ly 朝外、lz 高度"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.scale = (sx, sy, sz)
    ca, sa = math.cos(ang), math.sin(ang)
    obj.location = (origin[0] + lx * ca - ly * sa, origin[1] + lx * sa + ly * ca, lz)
    obj.rotation_euler = (0.0, 0.0, ang)
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


FONT_CANDIDATES = [
    r"C:\Windows\Fonts\simhei.ttf",
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simsun.ttc",
    r"C:\Windows\Fonts\simkai.ttf",
]


def add_text_sign(name, text, origin, ang, lx, ly, lz, size, mat, collection, extrude=0.08):
    """立体校名（曲线文字转 mesh，避免 GLB 里丢汉字）"""
    curve = bpy.data.curves.new(name + "_font", type="FONT")
    curve.body = text
    curve.size = size
    curve.extrude = extrude
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.space_character = 1.18
    for fp in FONT_CANDIDATES:
        if os.path.exists(fp):
            try:
                curve.font = bpy.data.fonts.load(fp, check_existing=True)
                break
            except Exception:
                continue

    tmp = bpy.data.objects.new(name + "_tmp", curve)
    ca, sa = math.cos(ang), math.sin(ang)
    tmp.location = (origin[0] + lx * ca - ly * sa, origin[1] + lx * sa + ly * ca, lz)
    tmp.rotation_euler = (math.radians(90.0), 0.0, ang)
    tmp.scale = (-1.0, 1.0, 1.0)  # 面向校外（+Y 局部）时修正镜像
    collection.objects.link(tmp)
    bpy.context.view_layer.update()

    dg = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    mesh.name = name + "_mesh"
    obj = bpy.data.objects.new(name, mesh)
    obj.matrix_world = tmp.matrix_world.copy()
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    bpy.data.objects.remove(tmp, do_unlink=True)
    bpy.data.curves.remove(curve)
    return obj


def add_local_sphere(name, origin, ang, lx, ly, lz, radius, mat, collection, seg=16):
    """局部坐标下的球（灯笼用）"""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=12, radius=radius)
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    ca, sa = math.cos(ang), math.sin(ang)
    obj.location = (origin[0] + lx * ca - ly * sa, origin[1] + lx * sa + ly * ca, lz)
    obj.rotation_euler = (0.0, 0.0, ang)
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def local_grid_axis(dataset: dict, ax: float, ay: float, radius: float = 130.0) -> float | None:
    """周边建筑主边的加权圆均值（取模 180° 的双角平均），得到本地建筑/街道网格轴向。

    校门一定平行于它面对的那条街，而这一带的建筑主轴实测都在 43~48°，
    比"最近道路线段"稳（门口是多条路的交汇点）。
    """
    sx = sy = 0.0
    for b in dataset.get("buildings", []):
        c = b["centroid_xy"]
        if math.hypot(c[0] - ax, c[1] - ay) > radius:
            continue
        ring = b["outer_ring_xy"]
        for i in range(len(ring)):
            (x1, y1), (x2, y2) = ring[i], ring[(i + 1) % len(ring)]
            length = math.hypot(x2 - x1, y2 - y1)
            if length < 5.0:
                continue
            a = math.atan2(y2 - y1, x2 - x1)
            sx += length * math.cos(2 * a)
            sy += length * math.sin(2 * a)
    if abs(sx) < 1e-9 and abs(sy) < 1e-9:
        return None
    return 0.5 * math.atan2(sy, sx)


def building_axis(b: dict) -> float | None:
    """建筑轮廓主边的加权圆均值（模 180° 的双角平均），即这栋楼的长轴 / 正立面方向"""
    sx = sy = 0.0
    ring = b["outer_ring_xy"]
    for i in range(len(ring)):
        (x1, y1), (x2, y2) = ring[i], ring[(i + 1) % len(ring)]
        length = math.hypot(x2 - x1, y2 - y1)
        if length < 5.0:
            continue
        a = math.atan2(y2 - y1, x2 - x1)
        sx += length * math.cos(2 * a)
        sy += length * math.sin(2 * a)
    if abs(sx) < 1e-9 and abs(sy) < 1e-9:
        return None
    return 0.5 * math.atan2(sy, sx)


def add_local_frustum(name, origin, ang, lx, ly, z0, w0, d0, w1, d1, h, mat, collection):
    """局部坐标下的四坡顶（底大顶小的棱台），门房的中式屋顶用它"""
    bm = bmesh.new()
    corners = ((-1, -1), (1, -1), (1, 1), (-1, 1))
    bot = [bm.verts.new((lx + sx * w0 * 0.5, ly + sy * d0 * 0.5, z0)) for sx, sy in corners]
    top = [bm.verts.new((lx + sx * w1 * 0.5, ly + sy * d1 * 0.5, z0 + h)) for sx, sy in corners]
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new([bot[i], bot[j], top[j], top[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = (origin[0], origin[1], 0.0)
    obj.rotation_euler = (0.0, 0.0, ang)
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def build_main_gate(dataset, mats, site_col, landmark_col) -> dict:
    """主校门（牌坊式，4 柱 3 洞 + 校名墙 + 两侧矮墙）。

    尺寸依据对照片的目测比例：以身后行政楼（9F≈35m）为标尺，
    门体总高约 13m、总宽约 60m，中洞净宽 10m（车行），侧洞净宽 7m。
    """
    poi = next((p for p in dataset.get("missing_footprint_pois", [])
                if p.get("name") == "湖北大学正门" and "xy" in p), None)
    if poi is None:
        return {}

    ax, ay = poi["xy"]

    # 朝向：门脸朝校区外侧。用「背离校区质心」这个全局信号——
    # 局部信号都不可靠：门口是多路交汇点（最近线段方向会变），最近建筑也未必在门后。
    # 校验：这样得到的法向 ~143°，与门前街道轴 45° 的垂直方向一致。
    # 对齐目标：门后那栋 9 层大楼（照片里门正后方的高楼）= 行政楼。
    # 用「最近建筑」会选错（一号教学楼更近但偏在一侧），这里按名字指定，
    # 找不到再退回本地网格轴。
    ALIGN_NAMES = ("行政楼", "主楼", "综合楼")
    target = next((b for b in dataset["buildings"] if b["display_name"] in ALIGN_NAMES), None)

    axis = (building_axis(target) if target else None) or local_grid_axis(dataset, ax, ay)
    if axis is None:                             # 兜底：背离质心
        n = math.hypot(ax, ay) or 1.0
        axis = math.atan2(-ax / n, -ay / n) + math.pi
        axis = 0.5 * axis
    # 局部 +Y 必须朝校外：(-sin a, cos a) 与“背离质心”同向
    ex, ey = -math.sin(axis), math.cos(axis)
    ang = axis if (ex * ax + ey * ay) > 0 else axis + math.pi
    # OSM 的「正门」节点常标在门体一端，不在门中心。按用户要求把门体中线与
    # 门后那栋楼的中线对齐：沿墙轴平移，让门中心投影到楼中心所在的法线上。
    nb = target or min(dataset["buildings"],
                       key=lambda b: math.hypot(b["centroid_xy"][0] - ax, b["centroid_xy"][1] - ay))
    axis_ux, axis_uy = math.cos(ang), math.sin(ang)
    dx, dy = nb["centroid_xy"][0] - ax, nb["centroid_xy"][1] - ay
    shift = dx * axis_ux + dy * axis_uy       # 需要沿墙轴平移的距离
    origin = (ax + axis_ux * shift, ay + axis_uy * shift)

    # 沿墙轴的横向微调：让两侧车行道压在两条马路上
    lateral = float(os.environ.get("GATE_LATERAL", "0"))
    if abs(lateral) > 1e-6:
        origin = (origin[0] + axis_ux * lateral, origin[1] + axis_uy * lateral)
        log(f"门组沿墙轴平移 {lateral:+.1f} m")

    # 再把门心吸附到最近的道路中线上，让那条路从中间门洞穿过去。
    # 注意：这会与「楼中心对齐」冲突（两者差约 15m），以「落在路上」为准。
    best = None
    if os.environ.get("CAMPUS_GATE_SNAP_ROAD", "0") == "1":
        for road in dataset.get("roads", []):
            pts = road["coords_xy"]
            for i in range(len(pts) - 1):
                (x1, y1), (x2, y2) = pts[i], pts[i + 1]
                vx, vy = x2 - x1, y2 - y1
                l2 = vx * vx + vy * vy
                if l2 < 1e-6:
                    continue
                t = max(0.0, min(1.0, ((origin[0] - x1) * vx + (origin[1] - y1) * vy) / l2))
                px, py = x1 + t * vx, y1 + t * vy
                d = math.hypot(origin[0] - px, origin[1] - py)
                if best is None or d < best[0]:
                    best = (d, px, py)
        if best:
            log(f"门心吸附到道路中线：偏移 {best[0]:.1f} m -> ({best[1]:.1f}, {best[2]:.1f})")
            origin = (best[1], best[2])
    stone = mats["MapMat_GateStone"]
    stone_dark = mats["MapMat_GateStoneDark"]
    metal = mats["MapMat_GateMetal"]

    # 门前广场平台 + 台阶
    add_local_box("Landmark_MainGate_Plaza", origin, ang, 0.0, 3.6, 0.16, 56.0, 7.2, 0.32, stone_dark, site_col)
    add_local_box("Landmark_MainGate_Step", origin, ang, 0.0, 10.2, 0.10, 44.0, 1.4, 0.20, stone_dark, site_col)

    # 4 根主柱：(中心 lx, 柱宽, 柱厚, 柱高) —— 中柱高、边柱次之，符合照片里的层次
    piers = [(-16.0, 3.0, 2.7, 11.8), (-7.0, 3.0, 2.7, 14.2),
             (7.0, 3.0, 2.7, 14.2), (16.0, 3.0, 2.7, 11.8)]
    for i, (lx, w, d, h) in enumerate(piers):
        add_local_box(f"Landmark_MainGate_Pier{i}", origin, ang, lx, 0.0, h * 0.5, w, d, h, stone, landmark_col)
        add_local_box(f"Landmark_MainGate_PierCap{i}", origin, ang, lx, 0.0, h + 0.25, w + 0.8, d + 0.8, 0.5, stone_dark, landmark_col)
        add_local_box(f"Landmark_MainGate_PierBase{i}", origin, ang, lx, 0.0, 0.4, w + 0.6, d + 0.6, 0.8, stone_dark, landmark_col)

    # 两端柱 + 侧翼矮墙
    for sx in (-1.0, 1.0):
        # 实景里大门两侧到门房之间是完全敞开的车行道（能一眼看到校内建筑），
        # 所以这里不砌墙、不立端柱，只留道闸和护栏。
        for i in range(3):
            add_local_box(f"Landmark_MainGate_Rail{sx:+.0f}_{i}", origin, ang,
                          sx * (18.6 + i * 2.0), -0.9, 0.55, 0.16, 0.16, 1.1, stone_dark, landmark_col)

    # 中洞上方校名墙：墙 + 凹进的黑底匾托 +「湖北大学」四字
    add_local_box("Landmark_MainGate_Screen", origin, ang, 0.0, 0.0, 12.1, 16.0, 1.4, 4.6, stone, landmark_col)
    add_local_box("Landmark_MainGate_ScreenCap", origin, ang, 0.0, 0.0, 14.65, 16.8, 1.8, 0.5, stone_dark, landmark_col)
    add_local_box("Landmark_MainGate_Plaque", origin, ang, 0.0, 0.74, 12.05, 9.4, 0.16, 2.6, stone_dark, landmark_col)
    add_text_sign("Landmark_MainGate_Name", "湖北大学", origin, ang, 0.0, 0.88, 12.05,
                  1.75, mats["MapMat_GateInscription"], landmark_col)

    # 侧洞上方过梁
    for sx in (-1.0, 1.0):
        add_local_box(f"Landmark_MainGate_Lintel{sx:+.0f}", origin, ang, sx * 11.5, 0.0, 7.35, 6.0, 1.4, 1.1, stone, landmark_col)

    # 门扇：照片里是深色金属栅门（闭合），用竖栅+上下横档表现，不挡视线
    def grille(tag, cx, width, height, bars):
        y = -0.3
        add_local_box(f"{tag}_RailTop", origin, ang, cx, y, height - 0.35, width, 0.14, 0.22, metal, landmark_col)
        add_local_box(f"{tag}_RailBot", origin, ang, cx, y, 0.55, width, 0.14, 0.22, metal, landmark_col)
        add_local_box(f"{tag}_RailMid", origin, ang, cx, y, height * 0.52, width, 0.12, 0.14, metal, landmark_col)
        step = width / (bars + 1)
        for k in range(bars):
            bx = cx - width * 0.5 + step * (k + 1)
            add_local_box(f"{tag}_Bar{k:02d}", origin, ang, bx, y, height * 0.5, 0.13, 0.13, height, metal, landmark_col)

    grille("Landmark_MainGate_DoorC", 0.0, 10.6, 9.4, 16)
    for sx in (-1.0, 1.0):
        grille(f"Landmark_MainGate_Door{sx:+.0f}", sx * 11.5, 5.6, 6.6, 8)

    # 红灯笼（球体，夜景自发光）
    for i, (lx, lz, r) in enumerate(((-7.0, 6.4, 0.62), (7.0, 6.4, 0.62),
                                     (-16.0, 5.4, 0.52), (16.0, 5.4, 0.52))):
        add_local_sphere(f"Landmark_MainGate_Lantern{i}", origin, ang, lx, 1.75, lz, r,
                         mats["MapMat_Lantern"], landmark_col)
        hang = 9.8 if lz > 6.0 else 7.35  # 中洞吊在校名墙底、侧洞吊在过梁底
        add_local_box(f"Landmark_MainGate_LanternCord{i}", origin, ang, lx, 1.75,
                      (lz + r + hang) * 0.5, 0.05, 0.05, max(0.2, hang - lz - r),
                      mats["MapMat_GateMetal"], landmark_col)

    # 门房：与大门的矮墙连成一体，中间留 7m 车行口（照片里车就从这里进出）
    wall_mat = mats["MapMat_AdminStone"]
    wtile = mats["MapMat_RoofTile"]
    for side, gx_ in (("L", -28.5), ("R", 28.5)):
        tag = f"Landmark_MainGate_Guard{side}"
        add_local_box(f"{tag}_Plaza", origin, ang, gx_, 0.0, 0.22, 9.4, 9.4, 0.44, stone_dark, landmark_col)
        add_local_box(f"{tag}_Body", origin, ang, gx_, 0.0, 0.44 + 2.1, 7.4, 7.4, 4.2, wall_mat, landmark_col)
        add_local_box(f"{tag}_WindowBand", origin, ang, gx_, 0.0, 2.9, 7.52, 7.52, 1.3,
                      mats["MapMat_AdminGlass"], landmark_col)
        for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            add_local_box(f"{tag}_Col{sx}{sy}", origin, ang, gx_ + sx * 3.55, sy * 3.55, 2.5,
                          0.46, 0.46, 4.2, stone_dark, landmark_col)
        add_local_box(f"{tag}_Eave", origin, ang, gx_, 0.0, 4.98, 10.2, 10.2, 0.4, stone_dark, landmark_col)
        add_local_frustum(f"{tag}_Roof", origin, ang, gx_, 0.0, 5.2, 9.8, 9.8, 2.8, 2.8, 2.4, wtile, landmark_col)
        add_local_box(f"{tag}_Ridge", origin, ang, gx_, 0.0, 7.72, 3.2, 0.8, 0.3, stone_dark, landmark_col)
        # 朝街的小雨棚
        add_local_box(f"{tag}_Canopy", origin, ang, gx_, 4.2, 3.5, 3.6, 2.4, 0.26, stone_dark, landmark_col)
        for sx in (-1, 1):
            add_local_box(f"{tag}_CanopyPost{sx}", origin, ang, gx_ + sx * 1.6, 5.1, 1.75,
                          0.18, 0.18, 3.4, stone_dark, landmark_col)
        # 门房外侧再连一小段墙 + 端柱，把整段收住
        add_local_box(f"{tag}_TailWall", origin, ang, gx_ + (4.6 if gx_ > 0 else -4.6) * 1.0, 0.0,
                      3.0, 4.4, 1.5, 6.0, wall_mat, landmark_col)
        add_local_box(f"{tag}_TailPier", origin, ang, gx_ + (7.6 if gx_ > 0 else -7.6), 0.0,
                      3.6, 1.8, 1.8, 7.2, stone_dark, landmark_col)
        # 车行口的道闸（黄黑横杆 + 立柱）
        lane_x = 21.4 * (1 if gx_ > 0 else -1)
        add_local_box(f"{tag}_Boom", origin, ang, lane_x, 1.6, 1.15, 5.6, 0.14, 0.16,
                      mats["MapMat_Lantern"], landmark_col)
        add_local_box(f"{tag}_BoomPost", origin, ang, lane_x, 1.6, 0.95, 0.26, 0.26, 1.9, stone_dark, landmark_col)

    # 把原来的占位标记删掉（防重复的 handled_ids 记录）
    handled = ["湖北大学正门"]
    removed = 0
    for obj in list(bpy.data.objects):
        if obj.name.startswith("MissingFootprint_湖北大学正门") or obj.name.startswith("Gate_湖北大学正门"):
            bpy.data.objects.remove(obj, do_unlink=True)
            removed += 1

    spec = {"anchor": [round(origin[0], 1), round(origin[1], 1)],
            "osm_node": [round(ax, 1), round(ay, 1)],
            "align_shift_m": round(shift, 1),
            "snap_to_road_offset_m": round(best[0], 1) if best else 0.0,
            "angle_deg": round(math.degrees(ang), 1),
            "facing": [round(-math.sin(ang), 3), round(math.cos(ang), 3)],
            "behind": nb["display_name"],
            "handled_ids": handled, "removed_markers": removed}
    try:
        spec_dir = os.path.dirname(os.path.abspath(__file__))
        with open(os.path.join(spec_dir, "gate_spec.json"), "w", encoding="utf-8") as f:
            json.dump(spec, f, ensure_ascii=False, indent=2)
    except Exception:
        pass
    return spec



def batched_boxes(name, origin, ang, specs, mat, collection):
    """把大量小盒合并进一个 mesh（立面楼层线、窗套这类重复构件），避免对象爆炸"""
    bm = bmesh.new()
    for (lx, ly, lz, sx, sy, sz) in specs:
        res = bmesh.ops.create_cube(bm, size=1.0)
        verts = res["verts"]
        bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=verts)
        bmesh.ops.translate(bm, vec=(lx, ly, lz), verts=verts)
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = (origin[0], origin[1], 0.0)
    obj.rotation_euler = (0.0, 0.0, ang)
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def build_admin_building(dataset, mats, landmark_col) -> dict:
    """行政楼（主楼）精模：10 层板楼 + 水平分层 + 满面空调机位盒 + 四柱三开间门廊
    + 屋顶悬挑钢构架 + 架顶红字「湖北大学」。参考实景照片，2026-12-09。"""
    b = next((x for x in dataset["buildings"] if x["display_name"] == "行政楼"), None)
    if b is None:
        return {}

    ang = building_axis(b) or 0.0
    cx, cy = b["centroid_xy"]
    ax, ay = math.cos(ang), math.sin(ang)
    nx, ny = -math.sin(ang), math.cos(ang)

    # 在建筑局部坐标系里量外包尺寸（+Y 面向大门）
    us, vs = [], []
    for x, y in b["outer_ring_xy"]:
        dx, dy = x - cx, y - cy
        us.append(dx * ax + dy * ay)
        vs.append(dx * nx + dy * ny)
    u0, u1, v0, v1 = min(us), max(us), min(vs), max(vs)
    L = u1 - u0                      # 长边
    D = v1 - v0                      # 进深
    off_u = 0.5 * (u0 + u1)          # 局部原点对齐楼心
    off_v = 0.5 * (v0 + v1)

    FLOORS, FH = 10, 3.6             # 照片实数是 10 层窗
    H = FLOORS * FH

    stone = mats["MapMat_AdminStone"]
    stone_d = mats["MapMat_AdminStoneDark"]
    louver = mats["MapMat_AdminLouver"]
    glass = mats["MapMat_AdminGlass"]
    steel = mats["MapMat_SteelDark"]

    # 删掉原来的白膜盒子，换成精模
    base_name = f"{b['id']}_{sanitize(b['display_name'])}"
    if bpy.data.objects.get(base_name):
        bpy.data.objects.remove(bpy.data.objects[base_name], do_unlink=True)

    # 裙台 + 主体 + 顶部檐口
    batched_boxes("Landmark_Admin_Podium", (cx, cy), ang,
                  [(off_u, off_v, 0.6, L + 3.0, D + 3.0, 1.2)], stone_d, landmark_col)
    batched_boxes("Landmark_Admin_Slab", (cx, cy), ang,
                  [(off_u, off_v, H * 0.5, L, D, H)], stone, landmark_col)
    batched_boxes("Landmark_Admin_Cornice", (cx, cy), ang,
                  [(off_u, off_v, H + 0.45, L + 1.4, D + 1.4, 0.9)], stone_d, landmark_col)

    # 每个楼层一道横向腰线（照片里最强的立面节奏）
    bands = []
    for k in range(1, FLOORS + 1):
        z = k * FH
        if z < 9.6:
            # 入口高度内的腰线要断开，否则会横穿门洞（挖空也带不走它）
            seg = (L * 0.5 - 16.0)
            if seg > 1.0:
                bands.append((off_u - (16.0 + seg * 0.5), off_v, z, seg, D + 0.35, 0.24))
                bands.append((off_u + (16.0 + seg * 0.5), off_v, z, seg, D + 0.35, 0.24))
        else:
            bands.append((off_u, off_v, z, L + 0.35, D + 0.35, 0.24))
    batched_boxes("Landmark_Admin_Bands", (cx, cy), ang, bands, stone_d, landmark_col)

    # 窗套 / 空调机位盒：四个立面都排，合并成一个 mesh
    win = []
    cols_long = max(6, int(L // 3.4))
    step_u = L / cols_long
    porch_half = 16.0        # 门廊占的横向范围（稍大于柱阵，避免边缘残留）
    # 正面（+Y）排窗套盒；背面（-Y）实景是横向连续窗带，改用长条玻璃带
    ly_front = off_v + (D * 0.5 + 0.28)
    for k in range(FLOORS):
        z = k * FH + FH * 0.62
        for i in range(cols_long):
            lx = off_u - L * 0.5 + step_u * (i + 0.5)
            # 正立面首三层、门廊范围内不排窗套（那里要挖空）
            if k < 3 and abs(lx - off_u) < porch_half:
                continue
            win.append((lx, ly_front, z, step_u * 0.62, 0.62, FH * 0.52))
    ribbons = [(off_u, off_v - (D * 0.5 + 0.14), k * FH + FH * 0.60, L - 3.0, 0.28, FH * 0.46)
               for k in range(FLOORS)]
    cols_short = max(3, int(D // 3.6))
    step_v = D / cols_short
    for face_sign in (1, -1):
        lx = off_u + face_sign * (L * 0.5 + 0.28)
        for k in range(FLOORS):
            z = k * FH + FH * 0.62
            for i in range(cols_short):
                ly = off_v - D * 0.5 + step_v * (i + 0.5)
                win.append((lx, ly, z, 0.62, step_v * 0.56, FH * 0.5))
    batched_boxes("Landmark_Admin_WindowBoxes", (cx, cy), ang, win, louver, landmark_col)
    batched_boxes("Landmark_Admin_BackRibbons", (cx, cy), ang, ribbons,
                  mats["MapMat_BackGlass"], landmark_col)

    # ---- 入口门廊（照片里最重的一块）：4 根深色花岗岩柱 + 3 个等宽洞口 + 厚石梁 + 大台阶
    granite = mats["MapMat_AdminGranite"]
    pier_w, pier_d = 3.4, 3.6
    open_w = 5.6
    porch_h = 7.8            # 柱高（两层）
    lintel_h = 3.6           # 上方石梁厚度
    glass_inset = -0.15      # 玻璃贴在立面外侧一点：柱阵深 3.6m，洞口处自然形成内退感
    pier_cx = [-(open_w * 1.5 + pier_w * 1.5), -(open_w * 0.5 + pier_w * 0.5),
               (open_w * 0.5 + pier_w * 0.5), (open_w * 1.5 + pier_w * 1.5)]

    for i, px in enumerate(pier_cx):
        batched_boxes(f"Landmark_Admin_PorchPier{i}", (cx, cy), ang,
                      [(off_u + px, off_v + D * 0.5 + 1.0, porch_h * 0.5 + 1.5,
                        pier_w, pier_d, porch_h)], granite, landmark_col)

    span = pier_cx[-1] - pier_cx[0] + pier_w + 2.4
    batched_boxes("Landmark_Admin_PorchLintel", (cx, cy), ang,
                  [(off_u, off_v + D * 0.5 + 1.0, porch_h + 1.5 + lintel_h * 0.5,
                    span, pier_d + 1.2, lintel_h)], granite, landmark_col)

    # 石梁顶的压顶带
    batched_boxes("Landmark_Admin_PorchCap", (cx, cy), ang,
                  [(off_u, off_v + D * 0.5 + 1.2, porch_h + 1.5 + lintel_h + 0.35,
                    span + 1.6, pier_d + 1.8, 0.7)], stone_d, landmark_col)

    # ---- 真挖空：三个洞口在楼体上做布尔差集，挖 7m 深，玻璃放在洞底
    # 三个洞口的中心：中洞在 0，侧洞在 ±(open_w + pier_w)，
    # 注意别写成 ±(open_w+pier_w)/2 —— 那是柱心，会把洞开到柱子里
    door_centers = [-(open_w + pier_w), 0.0, (open_w + pier_w)]
    cut_depth, door_h = 7.0, 6.9
    slab = bpy.data.objects.get("Landmark_Admin_Slab")
    if slab is not None:
        for i, px in enumerate(door_centers):
            cutter = add_local_box(f"Landmark_Admin_Cut{i}", (cx, cy), ang,
                                   off_u + px, off_v + D * 0.5 - cut_depth * 0.5,
                                   1.5 + door_h * 0.5, open_w, cut_depth, door_h, None, landmark_col)
            try:
                mod = slab.modifiers.new(name=f"cut{i}", type="BOOLEAN")
                mod.operation = "DIFFERENCE"
                mod.object = cutter
                bpy.context.view_layer.objects.active = slab
                bpy.ops.object.modifier_apply(modifier=mod.name)
            except Exception as e:  # 布尔失败就退回贴面方案
                log(f"布尔挖洞失败（{e}），改用贴面玻璃")
            bpy.data.objects.remove(cutter, do_unlink=True)

    # 洞底玻璃幕 + 门
    batched_boxes("Landmark_Admin_PorchGlass", (cx, cy), ang,
                  [(off_u, off_v + D * 0.5 - cut_depth + 0.35, 1.5 + door_h * 0.5,
                    pier_cx[-1] - pier_cx[0] - pier_w + 1.2, 0.4, door_h)], glass, landmark_col)
    for i, px in enumerate(door_centers):
        batched_boxes(f"Landmark_Admin_PorchDoor{i}", (cx, cy), ang,
                      [(off_u + px, off_v + D * 0.5 - cut_depth + 0.75, 1.5 + 2.0,
                        open_w - 1.2, 0.25, 4.0)], steel, landmark_col)

    # 门前平台（高 1.5m，比柱阵略宽）+ 五级台阶
    batched_boxes("Landmark_Admin_Terrace", (cx, cy), ang,
                  [(off_u, off_v + D * 0.5 + 2.8, 0.75, span + 7.0, 9.6, 1.5)], stone_d, landmark_col)
    for i in range(5):
        h = 1.5 - (i + 1) * 0.28
        batched_boxes(f"Landmark_Admin_Step{i}", (cx, cy), ang,
                      [(off_u, off_v + D * 0.5 + 7.4 + i * 0.58, h * 0.5,
                        span + 8.0, 0.64, h)], stone, landmark_col)

    # ---- 背面门厅（按实景特写重做）：带倒角的石材体量 + 一道横向窗带 + 深凹入口 + 大台阶
    ca, sa = math.cos(ang), math.sin(ang)
    bay_w, bay_d = 24.0, 6.0
    bay_ly = off_v - (D * 0.5 + bay_d * 0.4)        # 体量中心（局部 y）
    half = bay_w * 0.5
    cham = 3.4                                      # 前角倒角
    Z_SOFFIT, Z_TOP_BAY = 4.6, 9.4                  # 凹口底 / 体量顶

    # 六边形平面（前脸朝 -y），带两个 45° 倒角
    hexa = [(-half, 3.0), (half, 3.0), (half, -3.0 + cham), (half - cham, -3.0),
            (-half + cham, -3.0), (-half, -3.0 + cham)]
    ring_world = []
    for lx, ly in hexa:
        lxw, lyw = off_u + lx, bay_ly + ly
        ring_world.append([cx + ca * lxw - sa * lyw, cy + sa * lxw + ca * lyw])

    def _local_to_world(lx, ly):
        lxw, lyw = off_u + lx, bay_ly + ly
        return (cx + ca * lxw - sa * lyw, cy + sa * lxw + ca * lyw)

    # 上部体量（悬在入口之上，底面就是门厅的顶）
    extruded_polygon("Landmark_Admin_BackMass", ring_world, [], Z_TOP_BAY - Z_SOFFIT, Z_SOFFIT,
                     mats["MapMat_AdminGranite"], landmark_col)
    # 顶盖一圈压顶
    capline = []
    for lx, ly in hexa:
        capline.append((_local_to_world(lx, ly), lx, ly))
    batched_boxes("Landmark_Admin_BackCap", (cx, cy), ang,
                  [(off_u, bay_ly, Z_TOP_BAY + 0.18, bay_w + 0.6, bay_d + 0.6, 0.36)],
                  stone_d, landmark_col)

    # 两侧落地石垛（体量只在中间悬空）
    for sgn in (-1, 1):
        px, py = _local_to_world(sgn * (half - 3.2), 0.0)
        batched_boxes_oriented(f"Landmark_Admin_BackPier{sgn:+d}", [
            (px, py, Z_SOFFIT * 0.5, 6.4, bay_d, Z_SOFFIT, ang)], mats["MapMat_AdminGranite"], landmark_col)

    # 横向窗带：正面 + 两个倒角面各一段（照片里它绕过转角）
    band_z0, band_z1 = 6.1, 7.5
    batched_boxes_oriented("Landmark_Admin_BackBandF", [
        (_local_to_world(0.0, -3.06)[0], _local_to_world(0.0, -3.06)[1],
         (band_z0 + band_z1) * 0.5, bay_w - cham * 2, 0.30, band_z1 - band_z0, ang)],
        mats["MapMat_AdminGlass"], landmark_col)
    for sgn in (-1, 1):
        cx_l, cy_l = _local_to_world(sgn * (half - cham * 0.5), -3.06 + cham * 0.5)
        batched_boxes_oriented(f"Landmark_Admin_BackBand{sgn:+d}", [
            (cx_l, cy_l, (band_z0 + band_z1) * 0.5, cham * 1.414, 0.30, band_z1 - band_z0,
             ang + sgn * math.pi * 0.25)], mats["MapMat_AdminGlass"], landmark_col)

    # 深凹入口：正面中间再挖进去一层（贴一块深色玻璃当门厅内壁）
    batched_boxes_oriented("Landmark_Admin_BackDoor", [
        (_local_to_world(0.0, -1.4)[0], _local_to_world(0.0, -1.4)[1],
         2.2, 11.0, 0.3, 4.2, ang)], mats["MapMat_BackGlass"], landmark_col)

    # 大台阶：7 级，通宽
    # 入口平台 + 7 级台阶（通宽，才像照片里那跑大台阶）
    ptx, pty = _local_to_world(0.0, -4.2)
    batched_boxes_oriented("Landmark_Admin_BackTerrace", [
        (ptx, pty, 0.42, bay_w + 9.0, 5.0, 0.84, ang)], stone_d, landmark_col)
    for i in range(7):
        h = 1.26 - i * 0.18
        px, py = _local_to_world(0.0, -6.7 - i * 0.62)
        batched_boxes_oriented(f"Landmark_Admin_BackStep{i}", [
            (px, py, h * 0.5, bay_w + 10.0, 0.70, h, ang)], stone_d, landmark_col)

    # 屋顶悬挑钢构架：两排立柱 + 环梁 + 横梁
    roof_z = H + 0.9
    col_h = 3.6
    cols = []
    for row_sign in (1, -1):
        ly = off_v + row_sign * (D * 0.5 - 1.6)
        n_cols = 8
        for i in range(n_cols):
            lx = off_u - (L * 0.5 - 3.0) + (L - 6.0) * i / (n_cols - 1)
            cols.append((lx, ly, roof_z + col_h * 0.5, 0.55, 0.55, col_h))
    # 端部立柱（构架四角），照片里构架比楼体更宽
    for sx in (-1, 1):
        for sy in (-1, 1):
            cols.append((off_u + sx * (L * 0.5 + 2.2), off_v + sy * (D * 0.5 + 3.0),
                         roof_z + col_h * 0.5, 0.55, 0.55, col_h))
    batched_boxes("Landmark_Admin_CrownCols", (cx, cy), ang, cols, steel, landmark_col)

    beam_z = roof_z + col_h + 0.35
    beams = [
        (off_u, off_v + (D * 0.5 + 4.2), beam_z, L + 11.0, 0.8, 1.5),
        (off_u, off_v - (D * 0.5 + 4.2), beam_z, L + 11.0, 0.8, 1.5),
        (off_u + (L * 0.5 + 5.4), off_v, beam_z, 0.8, D + 9.4, 1.5),
        (off_u - (L * 0.5 + 5.4), off_v, beam_z, 0.8, D + 9.4, 1.5),
    ]
    n_cross = 11
    for i in range(n_cross):
        lx = off_u - (L + 10.0) * 0.5 + (L + 10.0) * i / (n_cross - 1)
        beams.append((lx, off_v, beam_z, 0.30, D + 9.4, 0.7))
    batched_boxes("Landmark_Admin_CrownBeams", (cx, cy), ang, beams, steel, landmark_col)

    # 封檐：四边一圈实心板，厚 1.9m，比梁更"重"
    fascia_z = beam_z + 0.15
    batched_boxes("Landmark_Admin_CrownFascia", (cx, cy), ang, [
        (off_u, off_v + (D * 0.5 + 4.5), fascia_z, L + 11.8, 1.0, 1.9),
        (off_u, off_v - (D * 0.5 + 4.5), fascia_z, L + 11.8, 1.0, 1.9),
        (off_u + (L * 0.5 + 5.7), off_v, fascia_z, 1.0, D + 10.2, 1.9),
        (off_u - (L * 0.5 + 5.7), off_v, fascia_z, 1.0, D + 10.2, 1.9),
    ], stone, landmark_col)

    # 顶板：从下面看不出穿，构架才有一片"屋面"的感觉
    batched_boxes("Landmark_Admin_CrownRoof", (cx, cy), ang,
                  [(off_u, off_v, fascia_z + 1.1, L + 11.4, D + 10.0, 0.35)], stone_d, landmark_col)

    # 次级弦杆（在立柱中段拉一道水平杆，像桁架）
    batched_boxes("Landmark_Admin_CrownChord", (cx, cy), ang, [
        (off_u, off_v + (D * 0.5 - 1.6), roof_z + 1.7, L - 4.0, 0.35, 0.45),
        (off_u, off_v - (D * 0.5 - 1.6), roof_z + 1.7, L - 4.0, 0.35, 0.45),
    ], steel, landmark_col)

    # 架下横向百叶带（照片里构架下方那一条）
    batched_boxes("Landmark_Admin_CrownLouver", (cx, cy), ang,
                  [(off_u, off_v + D * 0.5 + 2.9, roof_z + 1.2, L + 11.0, 0.5, 2.2)],
                  louver, landmark_col)

    # 架顶红字
    # 红字立在檐口前沿（照片里是从街上一眼能看到的那排大字），别藏在封檐后面
    add_text_sign("Landmark_Admin_Name", "湖北大学", (cx, cy), ang, off_u,
                  off_v + D * 0.5 + 2.6, beam_z + 4.6, 6.2, mats["MapMat_AdminName"], landmark_col)

    return {"handled_ids": [b["id"]], "floors": FLOORS, "height_m": round(H, 1),
            "size_m": [round(L, 1), round(D, 1)], "angle_deg": round(math.degrees(ang), 1)}



def _signed_area(ring):
    s = 0.0
    for i in range(len(ring)):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % len(ring)]
        s += x1 * y2 - x2 * y1
    return s * 0.5


def batched_boxes_oriented(name, specs, mat, collection):
    """每个盒子带独立朝向：(x, y, z, sx, sy, sz, angle) —— 异形平面的立面靠它逐边生成"""
    bm = bmesh.new()
    for (x, y, z, sx, sy, sz, a) in specs:
        res = bmesh.ops.create_cube(bm, size=1.0)
        vs = res["verts"]
        bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=vs)
        rot = mathutils.Matrix.Rotation(a, 4, "Z")
        bmesh.ops.rotate(bm, cent=(0.0, 0.0, 0.0), matrix=rot.to_3x3(), verts=vs)
        bmesh.ops.translate(bm, vec=(x, y, z), verts=vs)
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def build_teaching_twin(dataset, mats, landmark_col, name="二号教学楼", tag="teach2") -> dict:
    """教学楼精模（一号/二号共用一套逻辑）：异形轮廓逐边做水平腰线 + 窗套，
    临街正面中部一条深色玻璃楼梯间，底层入口雨棚与台阶。参考实景照片，2026-12-10。"""
    b = next((x for x in dataset["buildings"] if x["display_name"] == name), None)
    if b is None:
        return {}

    ring = [list(p) for p in b["outer_ring_xy"]]
    if _signed_area(ring) < 0:
        ring.reverse()                        # 统一成逆时针，外法线=边向转 90°

    FLOORS, FH = 5, 4.2
    H = FLOORS * FH
    tile = mats["MapMat_TeachTile"]
    band = mats["MapMat_TeachBand"]
    glass = mats["MapMat_AdminGlass"]
    stone_d = mats["MapMat_AdminStoneDark"]

    base_name = f"{b['id']}_{sanitize(b['display_name'])}"
    if bpy.data.objects.get(base_name):
        bpy.data.objects.remove(bpy.data.objects[base_name], do_unlink=True)

    slab = extruded_polygon(f"Landmark_{tag}_Slab", ring, [], H, 0.0, tile, landmark_col)
    if slab is None:
        return {}

    # 逐边建：腰线 + 窗下机位盒
    edges = []
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        L = math.hypot(x2 - x1, y2 - y1)
        if L < 5.0:
            continue
        a = math.atan2(y2 - y1, x2 - x1)
        # 逆时针多边形的外法线是 (sin a, -cos a)；写成 (-sin, cos) 会指向楼内
        nx_, ny_ = math.sin(a), -math.cos(a)
        edges.append((L, a, nx_, ny_, (x1 + x2) * 0.5, (y1 + y2) * 0.5))

    # 先定正面（临街那条边），这样正面中部可以让开楼梯间
    def _seg_dist(p, a_, c_):
        (x1, y1), (x2, y2) = a_, c_
        vx, vy = x2 - x1, y2 - y1
        l2 = vx * vx + vy * vy
        t = 0.0 if l2 == 0 else max(0.0, min(1.0, ((p[0] - x1) * vx + (p[1] - y1) * vy) / l2))
        return math.hypot(p[0] - (x1 + t * vx), p[1] - (y1 + t * vy))

    road_segs = [(r["coords_xy"][i], r["coords_xy"][i + 1])
                 for r in dataset.get("roads", []) for i in range(len(r["coords_xy"]) - 1)]
    other_rings = [o["outer_ring_xy"] for o in dataset["buildings"] if o["id"] != b["id"]]

    def street_score(e):
        L_, a_, nx2, ny2, mx2, my2 = e
        probe = (mx2 + nx2 * 15.0, my2 + ny2 * 15.0)
        droad = min((_seg_dist(probe, s0, s1) for s0, s1 in road_segs), default=999.0)
        clear = min((min(math.hypot(x - probe[0], y - probe[1]) for x, y in ring_)
                     for ring_ in other_rings), default=999.0)
        return (droad if clear > 15.0 else 999.0, -clear)

    cand = [e for e in edges if e[0] >= 18.0] or edges
    front = min(cand, key=street_score)
    SLOT_W = 8.4

    bands, wins = [], []
    for (L, a, nx_, ny_, mx, my) in edges:
        is_front = (abs(L - front[0]) < 1e-6 and abs(mx - front[4]) < 1e-6)
        for k in range(1, FLOORS + 1):
            bands.append((mx + nx_ * 0.12, my + ny_ * 0.12, k * FH, L, 0.26, 0.30, a))
        cnt = max(1, int(L // 3.4))
        step = L / cnt
        for k in range(FLOORS):
            z = k * FH + 1.0
            for i in range(cnt):
                u0 = -L * 0.5 + step * (i + 0.5)
                if is_front and abs(u0) < SLOT_W * 0.5 + 0.6:
                    continue                      # 楼梯间玻璃处不排窗套
                px = mx + nx_ * 0.34 + math.cos(a) * u0
                py = my + ny_ * 0.34 + math.sin(a) * u0
                wins.append((px, py, z, step * 0.58, 0.46, 1.5, a))
    batched_boxes_oriented(f"Landmark_{tag}_Bands", bands, band, landmark_col)
    batched_boxes_oriented(f"Landmark_{tag}_Windows", wins, mats["MapMat_AdminLouver"], landmark_col)

    L, a, nx_, ny_, mx, my = front

    slot_w = 8.4
    batched_boxes_oriented(f"Landmark_{tag}_StairGlass", [
        (mx + nx_ * 0.06, my + ny_ * 0.06, 0.4 + (H - 0.8) * 0.5,
         slot_w, 0.16, H - 0.8, a)], glass, landmark_col)
    frames = []
    for sgn in (-1, 1):
        cx_ = mx + nx_ * 0.18 + math.cos(a) * sgn * (slot_w * 0.5 + 0.35)
        cy_ = my + ny_ * 0.18 + math.sin(a) * sgn * (slot_w * 0.5 + 0.35)
        frames.append((cx_, cy_, H * 0.5, 0.7, 0.36, H, a))
    batched_boxes_oriented(f"Landmark_{tag}_StairFrame", frames, band, landmark_col)

    # 入口：雨棚 + 深色门厅 + 台阶（放在正面偏一侧，避开楼梯间）
    off = -L * 0.28
    ex = mx + nx_ * 1.7 + math.cos(a) * off
    ey = my + ny_ * 1.7 + math.sin(a) * off
    batched_boxes_oriented(f"Landmark_{tag}_Canopy", [
        (ex, ey, 4.5, 11.0, 3.6, 0.45, a)], stone_d, landmark_col)
    batched_boxes_oriented(f"Landmark_{tag}_Lobby", [
        (mx + nx_ * 0.05 + math.cos(a) * off, my + ny_ * 0.05 + math.sin(a) * off,
         2.1, 9.0, 0.3, 3.8, a)], glass, landmark_col)
    for i in range(3):
        h = 0.45 - i * 0.15
        batched_boxes_oriented(f"Landmark_{tag}_Step{i}", [
            (mx + nx_ * (3.0 + i * 0.6) + math.cos(a) * off,
             my + ny_ * (3.0 + i * 0.6) + math.sin(a) * off, h * 0.5,
             12.0, 0.6, h, a)], stone_d, landmark_col)

    spec = {"handled_ids": [b["id"]], "floors": FLOORS, "height_m": round(H, 1),
            "front_len_m": round(L, 1), "angle_deg": round(math.degrees(a), 1),
            "mid": [round(mx, 1), round(my, 1)], "normal": [round(nx_, 3), round(ny_, 3)]}
    try:
        spec_dir = os.path.dirname(os.path.abspath(__file__))
        with open(os.path.join(spec_dir, tag + "_spec.json"), "w", encoding="utf-8") as f:
            json.dump(spec, f, ensure_ascii=False, indent=2)
    except Exception:
        pass
    return spec



def build_connector(dataset, mats, landmark_col, name_a="行政楼", name_b="二号教学楼", tag="Connector1") -> dict:
    """行政楼与二号教学楼之间的连廊：二层以上横跨，下面留过街门洞，身上一排小方窗。
    两端位置由两栋楼的轮廓最近点算出，不手填。"""
    A = next((x for x in dataset["buildings"] if x["display_name"] == name_a), None)
    B = next((x for x in dataset["buildings"] if x["display_name"] == name_b), None)
    if A is None or B is None:
        return {}

    # 找「行政楼正对二号教学楼的那面山墙」，垂直跨过去——不要用两栋轮廓的最近点，
    # 那往往落在转角上，连廊就会斜着跨院子，看起来像硬塞的一栋。
    def _edges(ring, min_len=12.0):
        out = []
        n_ = len(ring)
        for i in range(n_):
            x1, y1 = ring[i]
            x2, y2 = ring[(i + 1) % n_]
            L_ = math.hypot(x2 - x1, y2 - y1)
            if L_ < min_len:
                continue
            out.append((L_, math.atan2(y2 - y1, x2 - x1), (x1 + x2) * 0.5, (y1 + y2) * 0.5))
        return out

    def _dist_to_ring(pt, ring):
        best_d = 1e9
        n_ = len(ring)
        for i in range(n_):
            x1, y1 = ring[i]
            x2, y2 = ring[(i + 1) % n_]
            vx, vy = x2 - x1, y2 - y1
            l2 = vx * vx + vy * vy
            t = 0.0 if l2 == 0 else max(0.0, min(1.0, ((pt[0] - x1) * vx + (pt[1] - y1) * vy) / l2))
            best_d = min(best_d, math.hypot(pt[0] - (x1 + t * vx), pt[1] - (y1 + t * vy)))
        return best_d

    bcx, bcy = B["centroid_xy"]
    cand = [e for e in _edges(A["outer_ring_xy"], 15.0) if e[0] < 32.0] or _edges(A["outer_ring_xy"])
    L_a, a_a, mx, my = min(cand, key=lambda e: _dist_to_ring((e[2], e[3]), B["outer_ring_xy"]))

    nxu, nyu = -math.sin(a_a), math.cos(a_a)      # 山墙法向
    if (nxu * (bcx - mx) + nyu * (bcy - my)) < 0:
        nxu, nyu = -nxu, -nyu

    # 沿法向打一条射线，量到二号教学楼的距离
    gap = None
    bring = B["outer_ring_xy"]
    for i in range(len(bring)):
        x1, y1 = bring[i]
        x2, y2 = bring[(i + 1) % len(bring)]
        ex, ey = x2 - x1, y2 - y1
        den = nxu * ey - nyu * ex
        if abs(den) < 1e-9:
            continue
        t = ((x1 - mx) * ey - (y1 - my) * ex) / den
        u = ((x1 - mx) * nyu - (y1 - my) * nxu) / den
        if t > 0 and 0.0 <= u <= 1.0 and (gap is None or t < gap):
            gap = t
    if not gap:
        return {}

    ang = math.atan2(nyu, nxu)               # 连廊轴向 = 山墙法向
    L = gap + 1.2                            # 跨过去，两端各搭 0.6m
    W = 7.0                                  # 沿街方向的宽度（通道进深）
    cx = mx + nxu * gap * 0.5
    cy = my + nyu * gap * 0.5
    p1, p2 = (mx, my), (mx + nxu * gap, my + nyu * gap)

    stone = mats["MapMat_AdminStone"]
    stone_d = mats["MapMat_AdminStoneDark"]
    glass = mats["MapMat_AdminGlass"]

    # 它是一道"落地石墙开洞"的通道：两侧实墙 + 门洞石框 + 上部带一排小方窗
    Z_TOP = 8.8
    portal_w = min(10.0, L - 7.0)     # 门洞净宽
    portal_h = 4.6
    pier_w = (L - portal_w) * 0.5     # 两侧墙垛宽度
    frame_t = 0.7                     # 门洞石框厚度

    bodies = []
    for sgn in (-1, 1):
        # 侧墙垛：落地到顶
        bodies.append((cx + math.cos(ang) * sgn * (L * 0.5 - pier_w * 0.5),
                       cy + math.sin(ang) * sgn * (L * 0.5 - pier_w * 0.5),
                       Z_TOP * 0.5, pier_w, W, Z_TOP, ang))
    # 上部墙体（门洞上方）
    bodies.append((cx, cy, (portal_h + Z_TOP) * 0.5, portal_w + frame_t * 2, W, Z_TOP - portal_h, ang))
    batched_boxes_oriented(f"Landmark_{tag}_Body", bodies, stone, landmark_col)

    # 门洞石框（浅色一圈，比墙面略出挑）
    batched_boxes_oriented(f"Landmark_{tag}_FrameTop", [
        (cx, cy, portal_h + frame_t * 0.5, portal_w + frame_t * 2, W + 0.08, frame_t, ang)], stone_d, landmark_col)
    for sgn in (-1, 1):
        batched_boxes_oriented(f"Landmark_{tag}_FrameSide{sgn:+d}", [
            (cx + math.cos(ang) * sgn * (portal_w * 0.5 + frame_t * 0.5),
             cy + math.sin(ang) * sgn * (portal_w * 0.5 + frame_t * 0.5),
             portal_h * 0.5, frame_t, W + 0.08, portal_h, ang)], stone_d, landmark_col)

    # 上部一排六个小方窗（照片里就是 6 个）
    wins = []
    n_win = 6
    span = portal_w + frame_t
    for i in range(n_win):
        u = -span * 0.5 + span * i / (n_win - 1)
        for side in (-1, 1):
            nxu, nyu = math.cos(ang + math.pi * 0.5), math.sin(ang + math.pi * 0.5)
            wins.append((cx + math.cos(ang) * u + nxu * (W * 0.5 + 0.05) * side,
                         cy + math.sin(ang) * u + nyu * (W * 0.5 + 0.05) * side,
                         Z_TOP - 1.5, 0.95, 0.22, 0.95, ang))
    batched_boxes_oriented(f"Landmark_{tag}_Windows", wins, glass, landmark_col)

    # 两侧墙垛上的窄竖缝
    slots = []
    for sgn in (-1, 1):
        u = L * 0.5 - pier_w * 0.5
        for side in (-1, 1):
            nxu, nyu = math.cos(ang + math.pi * 0.5), math.sin(ang + math.pi * 0.5)
            slots.append((cx + math.cos(ang) * sgn * u + nxu * (W * 0.5 + 0.05) * side,
                          cy + math.sin(ang) * sgn * u + nyu * (W * 0.5 + 0.05) * side,
                          3.6, 0.65, 0.22, 2.4, ang))
    batched_boxes_oriented(f"Landmark_{tag}_Slots", slots, glass, landmark_col)

    # 顶部压顶
    batched_boxes_oriented(f"Landmark_{tag}_Cap", [
        (cx, cy, Z_TOP + 0.18, L, W + 0.05, 0.36, ang)], stone_d, landmark_col)

    return {"gap_m": round(gap, 1), "length_m": round(L, 1),
            "center": [round(cx, 1), round(cy, 1)], "angle_deg": round(math.degrees(ang), 1)}


# ------------------------------------------------------------------ 主流程


def build(dataset: dict, out_dir: str) -> dict:
    t0 = time.time()
    force = os.environ.get("CAMPUS_FORCE_CLEAR") == "1"
    clear_scene(force=force)
    mats = create_materials()

    site = ensure_collection("00_Site")
    roads_col = ensure_collection("01_Roads")
    green_col = ensure_collection("02_Green")
    sports_col = ensure_collection("03_Sports")
    marker_col = ensure_collection("13_POI_Markers")

    bounds = dataset["meta"]["bounds_xy_m"]
    cx = 0.5 * (bounds["min_x"] + bounds["max_x"])
    cy = 0.5 * (bounds["min_y"] + bounds["max_y"])
    w = bounds["width_ew_m"] + 400.0
    d = bounds["depth_ns_m"] + 400.0

    # 底盘：做成有厚度的「沙盘台座」，边缘立起来才有模型感
    plinth_t = 16.0
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    mesh = bpy.data.meshes.new("Ground_Base_mesh")
    bm.to_mesh(mesh)
    bm.free()
    base = bpy.data.objects.new("Ground_Base", mesh)
    base.scale = (w * 1.12, d * 1.12, plinth_t)
    base.location = (cx, cy, -plinth_t * 0.5 - 0.05)
    base.data.materials.append(mats["MapMat_GroundBase"])
    site.objects.link(base)

    extruded_polygon("Campus_Boundary_Pad", dataset["campus_boundary_xy"], [], 0.04, -0.02,
                     mats["MapMat_CampusPad"], site)

    stats = {"buildings": 0, "roads": 0, "greens": 0, "sports": 0, "markers": 0}

    for i, g in enumerate(dataset["greens"]):
        if extruded_polygon(f"Green_{i:03d}", g["outer_ring_xy"], g.get("inner_rings_xy"), 0.05, 0.02,
                            mats["MapMat_Green"], green_col):
            stats["greens"] += 1

    sport_mat = {
        "basketball": "MapMat_Basketball",
        "tennis": "MapMat_Tennis",
        "volleyball": "MapMat_Volleyball",
        "athletics": "MapMat_Track",
        "running": "MapMat_Track",
        "soccer": "MapMat_SportsGround",
        "fitness": "MapMat_SportsGround",
    }
    for i, s in enumerate(dataset["sports"]):
        key = (s.get("sport") or "").lower()
        m = mats[sport_mat.get(key, "MapMat_SportsGround")]
        if extruded_polygon(f"Sports_{i:03d}_{key or 'ground'}", s["outer_ring_xy"], s.get("inner_rings_xy"),
                            0.07, 0.03, m, sports_col):
            stats["sports"] += 1

    for w_item in dataset.get("waters", []):
        extruded_polygon(f"Water_{w_item['id']}", w_item["outer_ring_xy"], w_item.get("inner_rings_xy"),
                         0.06, 0.01, mats["MapMat_Green"], green_col)

    for i, r in enumerate(dataset["roads"]):
        hw = r["highway"]
        if hw in ("primary", "secondary", "tertiary", "trunk", "primary_link"):
            rw, mname = 9.0, "MapMat_RoadMajor"
        elif hw in ("unclassified", "residential", "service", "living_street"):
            rw, mname = 5.5, "MapMat_RoadMajor"
        else:
            rw, mname = 2.2, "MapMat_RoadMinor"
        if road_ribbon(f"Road_{i:03d}", r["coords_xy"], rw, 0.06, mats[mname], roads_col):
            stats["roads"] += 1

    for b in dataset["buildings"]:
        col = ensure_collection(CATEGORY_COLLECTION.get(b["category"], "12_Other"))
        mat = mats[CATEGORY_MATERIAL.get(b["category"], "MapMat_Other")]
        obj_name = f"{b['id']}_{sanitize(b['display_name'])}"[:60]
        if extruded_polygon(obj_name, b["outer_ring_xy"], b.get("inner_rings_xy"),
                            float(b["height_m"]), 0.0, mat, col):
            stats["buildings"] += 1

    for p in dataset.get("pois", []):
        if p.get("name", "").find("门") >= 0:
            box_marker(f"Gate_{sanitize(p['name'])}"[:50], p["xy"][0], p["xy"][1], 4.0, 5.0,
                       mats["MapMat_GateMarker"], marker_col)
            stats["markers"] += 1

    for p in dataset.get("missing_footprint_pois", []):
        if "xy" not in p:
            continue
        box_marker(f"MissingFootprint_{sanitize(p.get('name') or p.get('osm_id'))}"[:50],
                   p["xy"][0], p["xy"][1], 12.0, 10.0, mats["MapMat_MissingMarker"], marker_col)
        stats["markers"] += 1

    # ④ 精模：替换重点建筑的占位盒
    landmark_col = ensure_collection("14_Landmarks")
    if os.environ.get("CAMPUS_DETAILS", "1") != "0":
        gate = build_main_gate(dataset, mats, site, landmark_col)
        if gate:
            stats["gate"] = gate
            stats["markers"] -= gate.get("removed_markers", 0)
        for _name, _tag in (("二号教学楼", "teach2"), ("一号教学楼", "teach1")):
            _r = build_teaching_twin(dataset, mats, landmark_col, _name, _tag)
            if _r:
                stats[_tag] = _r
                stats["buildings"] -= 1
        for _tag, _b in (("Connector1", "二号教学楼"), ("Connector2", "一号教学楼")):
            conn = build_connector(dataset, mats, landmark_col, "行政楼", _b, _tag)
            if conn:
                stats[_tag.lower()] = conn
        admin = build_admin_building(dataset, mats, landmark_col)
        if admin:
            stats["admin"] = admin
            stats["buildings"] -= 1  # 白膜那栋已被精模替换

    setup_lighting_camera(bounds)

    # 「待补轮廓 / 校门」标记：模型里不再保留方块，只把名字 + 位置写成 json，
    # 交给网页端渲染成纯文字标签（方块会被误认成建筑，用户已明确要求去掉）。
    marker_rows = []
    for o in [x for x in bpy.data.objects
              if x.name.startswith("MissingFootprint_") or x.name.startswith("Gate_")]:
        if o.name.startswith("MissingFootprint_"):
            label, kind, top = o.name[len("MissingFootprint_"):], "missing", 10.0
        else:
            label, kind, top = o.name[len("Gate_"):], "gate", 5.0
        marker_rows.append({
            "name": label,
            "kind": kind,
            "xy": [round(o.location.x, 2), round(o.location.y, 2)],
            "top": top,
        })
    marker_rows.sort(key=lambda r: r["name"])
    deleted = 0
    for o in [x for x in bpy.data.objects
              if x.name.startswith("MissingFootprint_") or x.name.startswith("Gate_")]:
        bpy.data.objects.remove(o, do_unlink=True)
        deleted += 1
    stats["markers_deleted"] = deleted
    stats["marker_names"] = len(marker_rows)

    os.makedirs(out_dir, exist_ok=True)
    blend_path = os.path.join(out_dir, "hubei_campus_base.blend")
    glb_path = os.path.join(out_dir, "hubei_campus_base.glb")
    markers_path = os.path.join(out_dir, "campus_markers.json")
    with open(markers_path, "w", encoding="utf-8") as f:
        json.dump(marker_rows, f, ensure_ascii=False, indent=1)

    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    bpy.ops.export_scene.gltf(filepath=glb_path, export_format="GLB", export_apply=True,
                              export_lights=False, export_cameras=False)
    stats.update({
        "blend": blend_path,
        "glb": glb_path,
        "markers_json": markers_path,
        "glb_mb": round(os.path.getsize(glb_path) / 1e6, 2) if os.path.exists(glb_path) else 0,
        "objects": len(bpy.data.objects),
        "seconds": round(time.time() - t0, 1),
    })

    if os.environ.get("CAMPUS_RENDER") == "1":
        scene = bpy.context.scene
        scene.render.resolution_x, scene.render.resolution_y = 1280, 960
        png = os.path.join(out_dir, "preview_aerial.png")
        scene.render.filepath = png
        bpy.ops.render.render(write_still=True)
        stats["render"] = png

    log(f"完成 {stats}")
    return stats


def setup_lighting_camera(bounds: dict) -> None:
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    try:
        scene.eevee.taa_render_samples = 24
    except Exception:
        pass
    for vt in ("AgX", "Filmic"):
        try:
            scene.view_settings.view_transform = vt
            break
        except Exception:
            continue
    for look in ("AgX - Medium High Contrast", "AgX - Punchy", "Medium High Contrast"):
        try:
            scene.view_settings.look = look
            break
        except Exception:
            continue

    world = scene.world or bpy.data.worlds.new("CampusWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = next((n for n in nt.nodes if n.type == "BACKGROUND"), None)
    if bg is None:
        nt.nodes.clear()
        bg = nt.nodes.new("ShaderNodeBackground")
        out = nt.nodes.new("ShaderNodeOutputWorld")
        nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    bg.inputs["Color"].default_value = (0.62, 0.76, 0.95, 1.0)
    bg.inputs["Strength"].default_value = 0.45

    col = ensure_collection("00_Site")
    sun_data = bpy.data.lights.new("Campus_Sun", type="SUN")
    sun_data.color = (1.0, 0.96, 0.90)
    sun_data.energy = 3.4
    sun_data.angle = math.radians(2.0)
    sun = bpy.data.objects.new("Campus_Sun", sun_data)
    sun.rotation_euler = (math.radians(46.0), math.radians(15.0), math.radians(-38.0))
    col.objects.link(sun)

    cx = 0.5 * (bounds["min_x"] + bounds["max_x"])
    cy = 0.5 * (bounds["min_y"] + bounds["max_y"])
    span = max(bounds["width_ew_m"], bounds["depth_ns_m"])

    target = bpy.data.objects.new("Camera_Target", None)
    target.location = (cx, cy, 12.0)
    col.objects.link(target)

    cam_data = bpy.data.cameras.new("Aerial_Camera")
    cam_data.lens = 32.0
    cam_data.clip_start = 1.0
    cam_data.clip_end = 12000.0
    cam = bpy.data.objects.new("Aerial_Camera", cam_data)
    cam.location = (cx + span * 0.38, cy - span * 0.58, span * 0.66)
    track = cam.constraints.new(type="TRACK_TO")
    track.target = target
    track.track_axis = "TRACK_NEGATIVE_Z"
    track.up_axis = "UP_Y"
    col.objects.link(cam)
    scene.camera = cam


def main() -> None:
    dataset_path, out_dir = resolve_paths()
    log(f"数据 {dataset_path}")
    log(f"输出 {out_dir}")
    with open(dataset_path, "r", encoding="utf-8") as f:
        dataset = json.load(f)
    build(dataset, out_dir)


if __name__ == "__main__":
    main()
