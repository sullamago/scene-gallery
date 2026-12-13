#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
波罗水电站 ③ 白模：地形网格 + 水库水面 + 河道 + 碾压混凝土重力坝

输入  boluo_data/boluo_terrain.json
输出  D:\\boluo\\boluo_terrain.blend / boluo_terrain.glb / shot.png

坐标：X 东、Y 北、Z 上，米；Z=0 = 坝址河床；水面 +129；坝顶 +134

用法（远端）：python scripts/build_boluo_blender.py
"""
from __future__ import annotations

import json
import math
import os

import bpy
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.environ.get("BOLUO_DATASET", os.path.join(ROOT, "boluo_data", "boluo_terrain.json"))
OUT = os.environ.get("BOLUO_OUT", r"D:\boluo")
FORCE_CLEAR = os.environ.get("BOLUO_FORCE_CLEAR", "1") == "1"
RENDER = os.environ.get("BOLUO_RENDER", "1") == "1"

with open(DATA, "r", encoding="utf-8") as f:
    D = json.load(f)

META = D["meta"]
N = D["grid"]["n"]
STEP = D["grid"]["step"]
HALF = META["half_m"]
Z = D["grid"]["z_local"]
WATER_Z = META["normal_pool_z"]
CREST_Z = META["crest_z"]
DAM_H = META["dam_height_m"]
CREST_L = 320.0   # 坝顶 235m + 两端嵌入岸坡
CREST_W = 15.0


def grid_z(i: int, j: int) -> float:
    i = min(max(i, 0), N - 1)
    j = min(max(j, 0), N - 1)
    return float(Z[j * N + i])


def world_xy(i: int, j: int) -> tuple[float, float]:
    return (-HALF + i * STEP, -HALF + j * STEP)


def sample_z(x: float, y: float) -> float:
    """双线性插值取地形高程"""
    fi = (x + HALF) / STEP
    fj = (y + HALF) / STEP
    i0, j0 = int(math.floor(fi)), int(math.floor(fj))
    tx, ty = fi - i0, fj - j0
    return (grid_z(i0, j0) * (1 - tx) * (1 - ty) + grid_z(i0 + 1, j0) * tx * (1 - ty)
            + grid_z(i0, j0 + 1) * (1 - tx) * ty + grid_z(i0 + 1, j0 + 1) * tx * ty)


def _bsdf(mat):
    """按类型取 Principled BSDF（Blender 中文界面节点名是「原理化 BSDF」，不能按名字找）"""
    if not mat.use_nodes:
        mat.use_nodes = True
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    return None


def new_material(name: str, color, rough=0.85, metallic=0.0, spec=0.5):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    bsdf = _bsdf(mat)
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metallic
        for key in ("Specular IOR Level", "Specular"):
            if key in bsdf.inputs:
                bsdf.inputs[key].default_value = spec
                break
    return mat


def clear_scene():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.cameras, bpy.data.lights):
        for item in list(block):
            if item.users == 0:
                block.remove(item)


def build_terrain():
    verts = []
    for j in range(N):
        for i in range(N):
            x, y = world_xy(i, j)
            verts.append((x, y, grid_z(i, j)))
    faces = []
    for j in range(N - 1):
        for i in range(N - 1):
            a = j * N + i
            faces.append((a, a + 1, a + 1 + N, a + N))
    me = bpy.data.meshes.new("TerrainMesh")
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    for p in me.polygons:
        p.use_smooth = True   # 30m 格网下平滑着色比平直更能读出坡面
    obj = bpy.data.objects.new("Terrain", me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(new_material("MapMat_Terrain", (0.44, 0.43, 0.40), 0.95, 0.0, 0.25))
    return obj


def build_skirt():
    """四周薄底座：只比地形边缘低 260m，模拟实体沙盘的侧壁。
    原来固定垂到 -180m，山脊处会有近 1700m 高的侧壁，
    低角度看就是一块巨大的黑板子。"""
    DEPTH = 260.0
    verts, faces = [], []
    loop = []
    for i in range(N):
        loop.append((i, 0))
    for j in range(1, N):
        loop.append((N - 1, j))
    for i in range(N - 2, -1, -1):
        loop.append((i, N - 1))
    for j in range(N - 2, 0, -1):
        loop.append((0, j))

    for idx, (i, j) in enumerate(loop):
        x, y = world_xy(i, j)
        z = grid_z(i, j)
        zb = z - DEPTH
        nxt = loop[(idx + 1) % len(loop)]
        x2, y2 = world_xy(*nxt)
        z2 = grid_z(*nxt)
        zb2 = z2 - DEPTH
        a = len(verts)
        verts.extend([(x, y, z), (x, y, zb), (x2, y2, z2), (x2, y2, zb2)])
        faces.append((a, a + 2, a + 3, a + 1))

    me = bpy.data.meshes.new("SkirtMesh")
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    obj = bpy.data.objects.new("TerrainSkirt", me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(new_material("MapMat_Skirt", (0.10, 0.11, 0.10), 1.0))
    return obj


def river_polyline(name_kw="金沙江"):
    """优先用吸附到 DEM 谷底的中心线（channel），否则退回 OSM 原始折线"""
    ch = D.get("channel") or []
    if name_kw == "金沙江" and len(ch) >= 4:
        return [[p[0], p[1]] for p in ch]
    for r in D["osm"]["rivers"]:
        if name_kw in r.get("name", ""):
            return r["pts"]
    return []


def dist_to_polyline(x, y, pts) -> float:
    best = 1e18
    for k in range(len(pts) - 1):
        ax, ay = pts[k]
        bx, by = pts[k + 1]
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy
        if seg2 < 1e-9:
            t = 0.0
        else:
            t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / seg2))
        px, py = ax + t * dx, ay + t * dy
        d = (x - px) ** 2 + (y - py) ** 2
        if d < best:
            best = d
    return math.sqrt(best)


def sample_z_smooth(x: float, y: float) -> float:
    """双三次（Catmull-Rom）插值，供水面岸线使用：比双线性平滑，岸线不出折角"""
    fi = (x + HALF) / STEP
    fj = (y + HALF) / STEP
    i0, j0 = int(math.floor(fi)), int(math.floor(fj))
    tx, ty = fi - i0, fj - j0

    def cr(p0, p1, p2, p3, t):
        return 0.5 * ((2 * p1) + (-p0 + p2) * t
                      + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                      + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t)

    cols = []
    for dj in (-1, 0, 1, 2):
        row = [grid_z(i0 + di, j0 + dj) for di in (-1, 0, 1, 2)]
        cols.append(cr(*row, tx))
    return cr(*cols, ty)


def corridor_mask(main, corridor):
    """沿河道中心线把 corridor 范围内的格标出来。
    逐格调 dist_to_polyline 在 401x401 尺度上是几千万次运算，必须先降维。"""
    r = int(corridor / STEP) + 1
    mask = set()
    for k in range(len(main) - 1):
        ax, ay = main[k]
        bx, by = main[k + 1]
        seg = math.hypot(bx - ax, by - ay)
        steps = max(1, int(seg / (STEP * 0.7)))
        for st in range(steps + 1):
            t = st / steps
            px = ax + (bx - ax) * t
            py = ay + (by - ay) * t
            i0 = int((px + HALF) / STEP)
            j0 = int((py + HALF) / STEP)
            for dj in range(-r, r + 1):
                for di in range(-r, r + 1):
                    if di * di + dj * dj > r * r:
                        continue
                    ii, jj = i0 + di, j0 + dj
                    if 0 <= ii < N - 1 and 0 <= jj < N - 1:
                        mask.add((ii, jj))
    return mask


def build_water():
    """水库水面：距主河道 700m 内 + 低于水位 + 与坝前连通（BFS），
    每格 8x8 细分，岸线更细。"""
    SUB = 10
    corridor = 700.0
    main = river_polyline("金沙江")

    near = corridor_mask(main, corridor)

    wet = set()
    stack = []
    for (i, j) in near:
        x, y = world_xy(i, j)
        if is_upstream(x, y) and y < 600:
            zc = min(grid_z(i, j), grid_z(i + 1, j), grid_z(i, j + 1), grid_z(i + 1, j + 1))
            if zc < WATER_Z:
                stack.append((i, j))

    while stack:
        i, j = stack.pop()
        if (i, j) in wet or not (0 <= i < N - 1 and 0 <= j < N - 1):
            continue
        x, y = world_xy(i, j)
        if not is_upstream(x, y):
            continue
        zc = min(grid_z(i, j), grid_z(i + 1, j), grid_z(i, j + 1), grid_z(i + 1, j + 1))
        if zc >= WATER_Z:
            continue
        if (i, j) not in near:
            continue
        wet.add((i, j))
        stack.extend(((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)))

    verts, faces, index = [], [], {}

    def vkey(x, y):
        key = (round(x, 1), round(y, 1))
        if key not in index:
            index[key] = len(verts)
            verts.append((x, y, WATER_Z))
        return index[key]

    # 把 wet 外扩一圈，让岸线在边界格内也能沿真实等高线走，避免 30m 台阶
    cand = set()
    R = 3
    for (i, j) in wet:
        for dj in range(-R, R + 1):
            for di in range(-R, R + 1):
                ii, jj = i + di, j + dj
                if 0 <= ii < N - 1 and 0 <= jj < N - 1:
                    cand.add((ii, jj))

    for (i, j) in cand:
        for sj in range(SUB):
            for si in range(SUB):
                corners, ok = [], True
                for (fi, fj) in ((si, sj), (si + 1, sj), (si + 1, sj + 1), (si, sj + 1)):
                    x = -HALF + (i + fi / SUB) * STEP
                    y = -HALF + (j + fj / SUB) * STEP
                    if sample_z_smooth(x, y) >= WATER_Z or not is_upstream(x, y):
                        ok = False
                        break
                    corners.append((x, y))
                if ok:
                    faces.append(tuple(vkey(x, y) for (x, y) in corners))

    me = bpy.data.meshes.new("WaterMesh")
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    obj = bpy.data.objects.new("Reservoir", me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(new_material("MapMat_Water", (0.07, 0.22, 0.30), 0.45, 0.0, 0.2))
    return obj, len(faces)


def river_tangent():
    """坝址附近的水流方向：优先用吸附后的谷底线，否则退回 OSM 折线"""
    ch = D.get("channel") or []
    if len(ch) >= 4:
        pts = [(p[0], p[1]) for p in ch]
    else:
        pts = None
        for r in D["osm"]["rivers"]:
            if r.get("name") and "金沙江" in r["name"]:
                pts = r["pts"]
                break
    if not pts:
        return Vector((0, 1))
    near = [Vector((p[0], p[1])) for p in pts if math.hypot(p[0], p[1]) < 900]
    if len(near) < 2:
        return Vector((0, 1))
    d = near[-1] - near[0]
    if d.length < 1e-6:
        return Vector((0, 1))
    return d.normalized()


def build_dam():
    """碾压混凝土重力坝：沿坝轴分段，坝基随地形嵌入河谷。
    坝顶 134m、坝顶宽 15m、下游坡 1:0.75；坝轴垂直于吸附后的河道。
    关键：坝顶长度按“地形低于坝顶”的连续区段裁剪，两端止于坝肩，
    否则超出河谷宽度的部分会伸到山体外面。"""
    flow = river_tangent()
    axis = Vector((-flow.y, flow.x)).normalized()
    down = flow
    slope = 0.75
    SEG = 64
    half_l = CREST_L / 2

    # 1) 先测每一站的地面高程，找出“地面低于坝顶”的连续区间
    def ground_at(t):
        o = axis * t
        return sample_z(o.x, o.y)

    ok = [ground_at(-half_l + CREST_L * s / SEG) < DAM_H - 1.5 for s in range(SEG + 1)]

    center = SEG // 2
    if not ok[center]:
        # 坝址中心被地形卡住时，就近找一个开口
        for d in range(1, center + 1):
            if ok[center - d]:
                center -= d
                break
            if ok[center + d]:
                center += d
                break

    lo = center
    while lo - 1 >= 0 and ok[lo - 1]:
        lo -= 1
    hi = center
    while hi + 1 <= SEG and ok[hi + 1]:
        hi += 1

    # 两端各嵌入岸坡一站，保证与山体接得住
    lo = max(0, lo - 1)
    hi = min(SEG, hi + 1)

    ts = [-half_l + CREST_L * s / SEG for s in range(lo, hi + 1)]
    n = len(ts)

    verts, faces = [], []
    cap_verts, cap_faces = [], []

    for t in ts:
        o = axis * t
        ground = ground_at(t)
        base = min(0.0, ground) if ground < WATER_Z else max(0.0, ground - 2.0)
        base_w = CREST_W + slope * (DAM_H - base)
        prof = [(0.0, base), (0.0, DAM_H), (CREST_W, DAM_H), (base_w, base)]
        for (v, z) in prof:
            verts.append((o.x + down.x * v, o.y + down.y * v, z))
        for (v, z) in ((0.0, DAM_H), (CREST_W, DAM_H), (CREST_W, DAM_H + 1.5), (0.0, DAM_H + 1.5)):
            cap_verts.append((o.x + down.x * v, o.y + down.y * v, z))

    for s in range(n - 1):
        a = s * 4
        b = (s + 1) * 4
        faces.append((a, b, b + 1, a + 1))
        faces.append((a + 1, b + 1, b + 2, a + 2))
        faces.append((a + 2, b + 2, b + 3, a + 3))
        faces.append((a + 3, b + 3, b, a))
        c = s * 4
        d = (s + 1) * 4
        cap_faces.append((c, d, d + 1, c + 1))
        cap_faces.append((c + 1, d + 1, d + 2, c + 2))
        cap_faces.append((c + 2, d + 2, d + 3, c + 3))
        cap_faces.append((c + 3, d + 3, d, c))

    faces.append((0, 1, 2, 3))
    last = (n - 1) * 4
    faces.append((last + 3, last + 2, last + 1, last))

    me = bpy.data.meshes.new("DamMesh")
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    obj = bpy.data.objects.new("Dam_Body", me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(new_material("MapMat_DamConcrete", (0.62, 0.60, 0.57), 0.8))

    me2 = bpy.data.meshes.new("DamCapMesh")
    me2.from_pydata(cap_verts, [], cap_faces)
    me2.validate()
    me2.update()
    cap = bpy.data.objects.new("Dam_Crest", me2)
    bpy.context.collection.objects.link(cap)
    cap.data.materials.append(new_material("MapMat_DamCap", (0.35, 0.34, 0.33), 0.7))

    span = ts[-1] - ts[0]
    print("[boluo] 坝顶裁剪后长度 %.1f m（设计 235 m，含两端嵌坡）" % span)
    return obj, math.degrees(math.atan2(axis.y, axis.x))


_FLOW = None


def build_tributaries():
    """支沟水带：OSM 里有藏曲和一条无名 stream，但之前只给主河道铺了水带。

    做法与主河道一致但更轻：逐个支流按"框内连续段"切分，每个点沿法线
    ±60m 找地形最低处（支流窄，搜太远会串到别的沟里），3 点平滑后按等级铺
    26m（river）/ 18m（stream）宽水带，贴地形 +3m。支流水面不做泛洪，避免与库区水面打架。
    """
    verts, faces = [], []
    built = []

    for r in D["osm"]["rivers"]:
        if "金沙江" in (r.get("name") or ""):
            continue
        pts = [(x, y) for (x, y) in r["pts"]
               if abs(x) <= HALF - 60 and abs(y) <= HALF - 60]
        if len(pts) < 6:
            continue

        runs, cur = [], []
        for k, (x, y) in enumerate(pts):
            gap = 900.0 if k == 0 else math.hypot(x - pts[k - 1][0], y - pts[k - 1][1])
            if gap <= 900.0:
                cur.append((x, y))
            else:
                if len(cur) >= 4:
                    runs.append(cur)
                cur = [(x, y)]
        if len(cur) >= 4:
            runs.append(cur)

        width = 26.0 if r.get("kind") == "river" else 18.0
        for seg in runs:
            snapped = []
            for k, (x, y) in enumerate(seg):
                k1, k2 = max(0, k - 1), min(len(seg) - 1, k + 1)
                dx = seg[k2][0] - seg[k1][0]
                dy = seg[k2][1] - seg[k1][1]
                ln = math.hypot(dx, dy) or 1.0
                nx, ny = -dy / ln, dx / ln
                best_z, best_t = 1e18, 0.0
                for t in range(-60, 61, 5):
                    v = sample_z(x + nx * t, y + ny * t)
                    if v < best_z:
                        best_z, best_t = v, t
                snapped.append((x + nx * best_t, y + ny * best_t))

            sm = []
            for k in range(len(snapped)):
                a = snapped[max(0, k - 1)]
                b = snapped[k]
                c = snapped[min(len(snapped) - 1, k + 1)]
                sm.append(((a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4))

            start = len(verts)
            for k, (x, y) in enumerate(sm):
                k1, k2 = max(0, k - 1), min(len(sm) - 1, k + 1)
                dx = sm[k2][0] - sm[k1][0]
                dy = sm[k2][1] - sm[k1][1]
                ln = math.hypot(dx, dy) or 1.0
                nx, ny = -dy / ln, dx / ln
                zz = sample_z(x, y) + 3.0
                verts.append((x + nx * width / 2, y + ny * width / 2, zz))
                verts.append((x - nx * width / 2, y - ny * width / 2, zz))
            cnt = (len(verts) - start) // 2
            for k in range(cnt - 1):
                a = start + k * 2
                faces.append((a, a + 1, a + 3, a + 2))
        built.append(f"{r.get('name') or 'stream'}({r.get('kind')})")

    if not faces:
        return None
    me = bpy.data.meshes.new("TributaryMesh")
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    for poly in me.polygons:
        poly.use_smooth = True
    obj = bpy.data.objects.new("TributaryWater", me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(new_material("MapMat_River", (0.12, 0.32, 0.42), 0.5, 0.0, 0.15))
    print(f"[boluo] tributaries {len(built)}: {', '.join(built)}  verts {len(verts)}")
    return obj


def dam_flow():
    global _FLOW
    if _FLOW is None:
        _FLOW = river_tangent()
    return _FLOW


def is_upstream(x: float, y: float) -> bool:
    """点是否在坝轴上游（水面贴到坝上游面）"""
    f = dam_flow()
    return (x * f.x + y * f.y) < -3.0


def _ribbon_from_points(pts, width, ribbon_verts, ribbon_faces):
    """把折线切成连续内段，各自成带，避免跨断点拉飞线"""
    runs, cur = [], []
    for (x, y) in pts:
        inside = (y <= -40 and abs(x) <= HALF - 60 and abs(y) <= HALF - 60)
        if inside:
            cur.append((x, y))
        else:
            if len(cur) >= 3:
                runs.append(cur)
            cur = []
    if len(cur) >= 3:
        runs.append(cur)

    for seg in runs:
        start = len(ribbon_verts)
        for k, (x, y) in enumerate(seg):
            k2 = min(k + 1, len(seg) - 1)
            k1 = max(k - 1, 0)
            dx = seg[k2][0] - seg[k1][0]
            dy = seg[k2][1] - seg[k1][1]
            ln = math.hypot(dx, dy) or 1.0
            nx, ny = -dy / ln, dx / ln
            zz = sample_z(x, y) + 7.0
            ribbon_verts.append((x + nx * width / 2, y + ny * width / 2, zz))
            ribbon_verts.append((x - nx * width / 2, y - ny * width / 2, zz))
        cnt = (len(ribbon_verts) - start) // 2
        for k in range(cnt - 1):
            a = start + k * 2
            ribbon_faces.append((a, a + 1, a + 3, a + 2))


def build_river_ribbon():
    """坝下游河道水带，沿吸附后的谷底线，宽 40m，贴着河床铺"""
    ribbon_verts, ribbon_faces = [], []
    ch = D.get("channel") or []
    if len(ch) >= 4:
        _ribbon_from_points([(p[0], p[1]) for p in ch], 40.0, ribbon_verts, ribbon_faces)
        if not ribbon_faces:
            return None
        me = bpy.data.meshes.new("RiverMesh")
        me.from_pydata(ribbon_verts, [], ribbon_faces)
        me.validate()
        me.update()
        for poly in me.polygons:
            poly.use_smooth = True      # 平直着色会在弯道上明暗跳变，看着像虚线
        obj = bpy.data.objects.new("RiverWater", me)
        bpy.context.collection.objects.link(obj)
        obj.data.materials.append(new_material("MapMat_River", (0.12, 0.32, 0.42), 0.5, 0.0, 0.15))
        return obj
    for r in D["osm"]["rivers"]:
        if not ("金沙江" in r.get("name", "") or "藏曲" in r.get("name", "")):
            continue
        pts = r["pts"]
        if len(pts) < 2:
            continue
        width = 40.0 if "金沙江" in r["name"] else 25.0
        # 按“连续内段”切分，避免跨断点拉出飞线
        runs, cur = [], []
        for (x, y) in pts:
            inside = (y <= -40 and abs(x) <= HALF - 60 and abs(y) <= HALF - 60)
            if inside:
                cur.append((x, y))
            else:
                if len(cur) >= 3:
                    runs.append(cur)
                cur = []
        if len(cur) >= 3:
            runs.append(cur)

        for seg in runs:
            start = len(ribbon_verts)
            for k, (x, y) in enumerate(seg):
                k2 = min(k + 1, len(seg) - 1)
                k1 = max(k - 1, 0)
                dx = seg[k2][0] - seg[k1][0]
                dy = seg[k2][1] - seg[k1][1]
                ln = math.hypot(dx, dy) or 1.0
                nx, ny = -dy / ln, dx / ln
                zz = sample_z(x, y) + 7.0
                ribbon_verts.append((x + nx * width / 2, y + ny * width / 2, zz))
                ribbon_verts.append((x - nx * width / 2, y - ny * width / 2, zz))
            cnt = (len(ribbon_verts) - start) // 2
            for k in range(cnt - 1):
                a = start + k * 2
                ribbon_faces.append((a, a + 1, a + 3, a + 2))
    if not ribbon_faces:
        return None
    me = bpy.data.meshes.new("RiverMesh")
    me.from_pydata(ribbon_verts, [], ribbon_faces)
    me.validate()
    me.update()
    for poly in me.polygons:
        poly.use_smooth = True      # 同上：避免弯道上明暗跳变成"虚线"
    obj = bpy.data.objects.new("RiverWater", me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(new_material("MapMat_River", (0.12, 0.32, 0.42), 0.5, 0.0, 0.15))
    return obj


def setup_lighting_camera():
    scene = bpy.context.scene
    for eng in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = eng
            break
        except TypeError:
            continue
    scene.view_settings.view_transform = "Standard"
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 1000
    scene.render.film_transparent = False
    scene.view_settings.exposure = -0.35

    world = bpy.data.worlds.get("World") or bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.55, 0.60, 0.66, 1.0)
        bg.inputs[1].default_value = 0.45

    sun_data = bpy.data.lights.new("Sun", "SUN")
    sun_data.energy = 2.2
    sun_data.angle = math.radians(6.0)
    sun = bpy.data.objects.new("Sun", sun_data)
    bpy.context.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(52), 0, math.radians(145))

    cam_data = bpy.data.cameras.new("Camera")
    cam_data.lens = 55
    cam_data.clip_end = 30000
    cam = bpy.data.objects.new("Camera", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam
    loc = Vector((2100, -3000, 1650))
    target = Vector((-150, 500, 200))
    cam.location = loc
    cam.rotation_euler = (target - loc).to_track_quat("-Z", "Y").to_euler()
    return cam


def main():
    os.makedirs(OUT, exist_ok=True)
    if FORCE_CLEAR:
        clear_scene()

    terrain = build_terrain()
    build_skirt()
    water, water_cells = build_water()
    dam, axis_deg = build_dam()
    river = build_river_ribbon()
    trib = build_tributaries()
    setup_lighting_camera()

    objs = [o for o in bpy.data.objects if o.type == "MESH"]
    tris = sum(len(o.data.polygons) for o in objs)
    print(f"[boluo] terrain {N}x{N} step {STEP} m, objects {len(bpy.data.objects)}, faces {tris}")
    print(f"[boluo] water cells {water_cells}, dam axis {axis_deg:.1f}deg, river ribbon {bool(river)}, tributaries {bool(trib)}")
    print(f"[boluo] water z {WATER_Z}, crest z {CREST_Z}, dam height {DAM_H}")

    blend = os.path.join(OUT, "boluo_terrain.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    print("[boluo] saved", blend)

    glb = os.path.join(OUT, "boluo_terrain.glb")
    bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB",
                              export_apply=True, use_selection=False)
    print("[boluo] exported", glb)

    if RENDER:
        png = os.path.join(OUT, "shot.png")
        bpy.context.scene.render.filepath = png
        bpy.ops.render.render(write_still=True)
        print("[boluo] render", png)


if __name__ == "__main__":
    main()
