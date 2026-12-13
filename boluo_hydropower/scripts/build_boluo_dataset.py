#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
波罗水电站 ② 数据层：SRTM DEM + OSM -> 坝址局部米制地形数据集

输入
  N31E098.tif        SRTM GL1（1″，约 30m 格网，WGS-84 / EGM96）
  boluo_data/osm_raw.json   Overpass 抓的金沙江/藏曲/道路/土地利用

输出
  boluo_data/boluo_terrain.json   规则格网 + 矢量，供 Blender 建地形
                                  含两套格网：grid（中心 12km@30m）+ outer（48km@120m）
  boluo_shots/dem_check.png       山体阴影校验图

两套格网的分工（LOD 环）
  中心 ±6km  @ 30m   -- 401²，保留全部精度，参与植被/水面/坝体
  外圈 ±24km @ 120m  -- 401²，只补山势；中心区域不建模，边界顶点直接取中心格网值
  两者同源、同投影、同基准，接缝处顶点高程一致，不会错位或色差。

坐标约定
  原点 = 坝址（31.215427N, 98.621605E, WGS-84）
  X 向东、Y 向北、Z 向上，单位米
  Z=0 = 坝址河床（工程高程 2860m，由坝顶 2994 - 坝高 134 反推）
  正常蓄水位 2989m -> 局部 Z = +129m；坝顶 2994m -> Z = +134m

用法
  python scripts/build_boluo_dataset.py
"""
from __future__ import annotations

import json
import math
import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEM_PATH = os.path.join(ROOT, "N31E098.tif")
OSM_PATH = os.path.join(ROOT, "boluo_data", "osm_raw.json")
OUT_JSON = os.path.join(ROOT, "boluo_data", "boluo_terrain.json")
OUT_PNG = os.path.join(ROOT, "boluo_shots", "dem_check.png")

DAM_LAT, DAM_LON = 31.215427, 98.621605
R_EARTH = 6378137.0
DEG2RAD = math.pi / 180.0
HALF = 6000.0          # 半幅 6km -> 12x12km（中心高精度区）
STEP = 30.0            # 采样间距 m（贴近 SRTM 原生 ~30m）
OUTER_HALF = 24000.0   # 外圈半幅 24km -> 48x48km（只补山势，不建中心区）
OUTER_STEP = 120.0     # 外圈步长 m（30m 的 4 倍；24km/120m=200 便于与 6km 对齐）
VOID = -32768

# 工程高程（1956 黄海）——来自环审〔2024〕82 号 / 长江委批复
DAM_CREST = 2994.0
DAM_HEIGHT = 134.0
NORMAL_POOL = 2989.0
DAM_BASE = DAM_CREST - DAM_HEIGHT   # 2860.0


def load_dem() -> Image.Image:
    im = Image.open(DEM_PATH)
    if im.mode != "I":
        im = im.convert("I")
    return im


def dem_sampler(im: Image.Image):
    """SRTM GeoTIFF：左上角 tiepoint (98.0,32.0)，像素 1/3600 度"""
    w, h = im.size

    def sample(lat: float, lon: float):
        col = int(round((lon - 98.0) * 3600))
        row = int(round((32.0 - lat) * 3600))
        if col < 0 or row < 0 or col >= w or row >= h:
            return None
        v = im.getpixel((col, row))
        return None if v == VOID else float(v)

    return sample


def to_xy(lat: float, lon: float) -> tuple[float, float]:
    kx = R_EARTH * math.cos(DAM_LAT * DEG2RAD) * DEG2RAD
    ky = R_EARTH * DEG2RAD
    return (lon - DAM_LON) * kx, (lat - DAM_LAT) * ky


def to_latlon(x: float, y: float) -> tuple[float, float]:
    kx = R_EARTH * math.cos(DAM_LAT * DEG2RAD) * DEG2RAD
    ky = R_EARTH * DEG2RAD
    return DAM_LAT + y / ky, DAM_LON + x / kx


def build_grid(im: Image.Image) -> dict:
    sample = dem_sampler(im)
    n = int(round(2 * HALF / STEP)) + 1     # 201
    raw: list[list[float | None]] = []
    for j in range(n):                       # 南 -> 北
        y = -HALF + j * STEP
        row = []
        for i in range(n):                   # 西 -> 东
            x = -HALF + i * STEP
            lat, lon = to_latlon(x, y)
            row.append(sample(lat, lon))
        raw.append(row)

    # 补洞：用最近的合法值填充（先扫一遍统计）
    voids = sum(1 for r in raw for v in r if v is None)
    if voids:
        valid_avg = sum(v for r in raw for v in r if v is not None) / max(1, n * n - voids)
        for j in range(n):
            for i in range(n):
                if raw[j][i] is None:
                    # 就近搜索（环形扩展，最多 30 步 ≈ 900m）
                    found = None
                    for rad in range(1, 31):
                        for dj in range(-rad, rad + 1):
                            for di in range(-rad, rad + 1):
                                if max(abs(dj), abs(di)) != rad:
                                    continue
                                jj, ii = j + dj, i + di
                                if 0 <= jj < n and 0 <= ii < n and raw[jj][ii] is not None:
                                    found = raw[jj][ii]
                                    break
                            if found is not None:
                                break
                        if found is not None:
                            break
                    raw[j][i] = found if found is not None else valid_avg

    flat = [v for r in raw for v in r]
    return {
        "n": n,
        "step": STEP,
        "half": HALF,
        "voids_filled": voids,
        "z_srtm": [round(v) for v in flat],
        "min": min(flat), "max": max(flat),
    }


def destripe(grid: dict) -> dict:
    """SRTM 竖向条带去噪：每列相对邻域中位数的系统偏差减掉，保留真实地形"""
    n, z = grid["n"], grid["z_srtm"]
    col_mean = [sum(z[j * n + i] for j in range(n)) / n for i in range(n)]
    win = 9
    delta = []
    for i in range(n):
        lo, hi = max(0, i - win), min(n, i + win + 1)
        neigh = sorted(col_mean[k] for k in range(lo, hi) if k != i)
        med = neigh[len(neigh) // 2]
        delta.append(col_mean[i] - med)
    # 只削掉明显的条带（>2m），避免抹平真实地形
    delta = [d if abs(d) > 2.0 else 0.0 for d in delta]
    out = [z[j * n + i] - delta[i] for j in range(n) for i in range(n)]
    grid["z_srtm"] = [round(v) for v in out]
    grid["destripe_max"] = round(max(abs(d) for d in delta), 1)
    grid["min"], grid["max"] = min(out), max(out)
    return grid


def build_osm() -> dict:
    with open(OSM_PATH, "r", encoding="utf-8") as f:
        data = json.load(f)

    rivers, roads, areas = [], [], []
    for e in data.get("elements", []):
        tags = e.get("tags", {})
        geom = e.get("geometry") or []
        if not geom:
            continue
        pts = [to_xy(p["lat"], p["lon"]) for p in geom]
        pts = [[round(x, 1), round(y, 1)] for x, y in pts]

        if "waterway" in tags:
            rivers.append({"kind": tags["waterway"], "name": tags.get("name", ""),
                           "width_tag": tags.get("width", ""), "pts": pts})
        elif "highway" in tags:
            roads.append({"kind": tags["highway"], "name": tags.get("name", ""),
                          "ref": tags.get("ref", ""), "pts": pts})
        elif "landuse" in tags or "natural" in tags:
            areas.append({"kind": tags.get("landuse") or tags.get("natural", ""),
                          "pts": pts})
    return {"rivers": rivers, "roads": roads, "areas": areas}


def smooth_grid(grid: dict, passes: int = 1) -> dict:
    """3x3 加权平滑（中心 4/角 1/边 2），压掉 SRTM 残余条带，保留山形"""
    n, z = grid["n"], grid["z_srtm"]
    for _ in range(passes):
        out = [0.0] * (n * n)
        for j in range(n):
            for i in range(n):
                s = w = 0.0
                for dj, wy in ((-1, 1), (0, 2), (1, 1)):
                    for di, wx in ((-1, 1), (0, 2), (1, 1)):
                        jj = min(max(j + dj, 0), n - 1)
                        ii = min(max(i + di, 0), n - 1)
                        k = wy * wx
                        s += z[jj * n + ii] * k
                        w += k
                out[j * n + i] = s / w
        z = out
    grid["z_srtm"] = [round(v) for v in z]
    grid["min"], grid["max"] = min(z), max(z)
    grid["smoothed"] = passes
    return grid


def build_outer_grid(im: Image.Image, center: dict) -> dict:
    """外圈 ±24km @120m：只用于补远景山势，不追求细节。

    两个关键处理：
    1) 中心 12km 范围内的顶点**直接取中心格网的双线性插值**，不重新采 DEM。
       这样接缝顶点与中心网格完全同值（同源、同去条带、同平滑），
       两套 mesh 在边界上严丝合缝，不会裂缝或错台。
    2) 去条带与平滑沿用中心那套参数，保证外圈与中心观感一致。
    """
    sample = dem_sampler(im)
    n = int(round(2 * OUTER_HALF / OUTER_STEP)) + 1

    raw: list[list[float | None]] = []
    for j in range(n):
        y = -OUTER_HALF + j * OUTER_STEP
        row = []
        for i in range(n):
            x = -OUTER_HALF + i * OUTER_STEP
            lat, lon = to_latlon(x, y)
            row.append(sample(lat, lon))
        raw.append(row)

    voids = sum(1 for r in raw for v in r if v is None)
    if voids:
        valid = [v for r in raw for v in r if v is not None]
        avg = sum(valid) / max(1, len(valid))
        for j in range(n):
            for i in range(n):
                if raw[j][i] is not None:
                    continue
                found = None
                for rad in range(1, 9):          # 120m 格网，最多扩 960m
                    for dj in range(-rad, rad + 1):
                        for di in range(-rad, rad + 1):
                            if max(abs(dj), abs(di)) != rad:
                                continue
                            jj, ii = j + dj, i + di
                            if 0 <= jj < n and 0 <= ii < n and raw[jj][ii] is not None:
                                found = raw[jj][ii]
                                break
                        if found is not None:
                            break
                    if found is not None:
                        break
                raw[j][i] = found if found is not None else avg

    grid = {
        "n": n,
        "step": OUTER_STEP,
        "half": OUTER_HALF,
        "voids_filled": voids,
        "z_srtm": [round(v) for r in raw for v in r],
    }
    grid["min"], grid["max"] = min(grid["z_srtm"]), max(grid["z_srtm"])
    grid = destripe(grid)
    grid = smooth_grid(grid, 1)

    # 中心区顶点回填为中心格网插值 -> 接缝同值
    cn, cstep, chalf, cz = center["n"], center["step"], center["half"], center["z_srtm"]

    def center_at(x: float, y: float) -> float:
        fi = (x + chalf) / cstep
        fj = (y + chalf) / cstep
        i0 = min(max(int(math.floor(fi)), 0), cn - 2)
        j0 = min(max(int(math.floor(fj)), 0), cn - 2)
        tx, ty = fi - i0, fj - j0

        def g(i: int, j: int) -> float:
            return cz[min(max(j, 0), cn - 1) * cn + min(max(i, 0), cn - 1)]

        return (g(i0, j0) * (1 - tx) * (1 - ty) + g(i0 + 1, j0) * tx * (1 - ty)
                + g(i0, j0 + 1) * (1 - tx) * ty + g(i0 + 1, j0 + 1) * tx * ty)

    z = grid["z_srtm"][:]
    matched = 0
    for j in range(n):
        y = -OUTER_HALF + j * OUTER_STEP
        if abs(y) > chalf + 1e-6:
            continue
        for i in range(n):
            x = -OUTER_HALF + i * OUTER_STEP
            if abs(x) <= chalf + 1e-6:
                z[j * n + i] = round(center_at(x, y))
                matched += 1
    grid["z_srtm"] = z
    grid["min"], grid["max"] = min(z), max(z)
    grid["center_matched"] = matched
    return grid


def snap_channel(grid: dict, osm: dict) -> list[list[float]]:
    """把 OSM 河道中心线吸附到 DEM 谷底（thalweg）。
    OSM 在高原区多由影像目视描出，实测偏离谷底中位数 20m、最大 105m，
    吸附后水面/坝轴才与地形自洽。"""
    n, step, half, z = grid["n"], grid["step"], grid["half"], grid["z_srtm"]

    def samp(x, y):
        fi = (x + half) / step
        fj = (y + half) / step
        i0, j0 = int(fi), int(fj)
        tx, ty = fi - i0, fj - j0

        def g(i, j):
            i = min(max(i, 0), n - 1)
            j = min(max(j, 0), n - 1)
            return z[j * n + i]

        return (g(i0, j0) * (1 - tx) * (1 - ty) + g(i0 + 1, j0) * tx * (1 - ty)
                + g(i0, j0 + 1) * (1 - tx) * ty + g(i0 + 1, j0 + 1) * tx * ty)

    pts = None
    for r in osm["rivers"]:
        if "金沙江" in r.get("name", ""):
            pts = [(x, y) for (x, y) in r["pts"]
                   if abs(x) < half - 150 and abs(y) < half - 150]
            break
    if not pts or len(pts) < 4:
        return []

    snapped = []
    for k in range(len(pts)):
        x, y = pts[k]
        k1, k2 = max(0, k - 1), min(len(pts) - 1, k + 1)
        dx = pts[k2][0] - pts[k1][0]
        dy = pts[k2][1] - pts[k1][1]
        ln = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / ln, dx / ln
        best_z, best_t = 1e18, 0.0
        for t in range(-90, 91, 3):
            v = samp(x + nx * t, y + ny * t)
            if v < best_z:
                best_z, best_t = v, t
        snapped.append([x + nx * best_t, y + ny * best_t, best_z])

    # 3 点加权平滑（抑制吸附抖动）
    sm = []
    for k in range(len(snapped)):
        a = snapped[max(0, k - 1)]
        b = snapped[k]
        c = snapped[min(len(snapped) - 1, k + 1)]
        sm.append([(a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4, b[2]])

    # 沿程单调：下游（-Y 方向）不得抬升，用运行最小值保证水面自洽
    out = [sm[0][:]]
    for k in range(1, len(sm)):
        zz = min(sm[k][2], out[-1][2])
        out.append([round(sm[k][0], 1), round(sm[k][1], 1), round(zz)])
    out[0] = [round(out[0][0], 1), round(out[0][1], 1), round(out[0][2])]

    # 加密到约 40m 一点：河道水带需要连续，否则长直线段会被地形切掉
    dense = []
    for k in range(len(out) - 1):
        a, b = out[k], out[k + 1]
        seg = math.hypot(b[0] - a[0], b[1] - a[1])
        steps = max(1, int(round(seg / 40.0)))
        for t in range(steps):
            f = t / steps
            x = a[0] + (b[0] - a[0]) * f
            y = a[1] + (b[1] - a[1]) * f
            dense.append([round(x, 1), round(y, 1), round(a[2] + (b[2] - a[2]) * f)])
    dense.append(out[-1])
    return dense


def hillshade_png(grid: dict, path: str) -> None:
    """LDRI 简易山体阴影，用来目视校验地形是否正确"""
    n, step, z = grid["n"], grid["step"], grid["z_srtm"]
    lo, hi = grid["min"], grid["max"]
    px = 3
    im = Image.new("L", (n * px, n * px))
    light_az, light_alt = math.radians(315), math.radians(45)
    lx, ly, lz = (math.cos(light_alt) * math.sin(light_az),
                  math.cos(light_alt) * math.cos(light_az),
                  math.sin(light_alt))
    img = Image.new("L", (n * px, n * px))
    pixels = img.load()
    for j in range(n):
        for i in range(n):
            def g(jj, ii):
                jj = min(max(jj, 0), n - 1)
                ii = min(max(ii, 0), n - 1)
                return z[jj * n + ii]
            dzdx = (g(j, i + 1) - g(j, i - 1)) / (2 * step)
            dzdy = (g(j + 1, i) - g(j - 1, i)) / (2 * step)
            nlen = math.sqrt(dzdx * dzdx + dzdy * dzdy + 1)
            shade = (-dzdx * lx - dzdy * ly + lz) / nlen
            val = int(max(0, min(255, 30 + 190 * max(0, shade))))
            for dy in range(px):
                for dx in range(px):
                    pixels[i * px + dx, (n - 1 - j) * px + dy] = val
    img.save(path)


def main() -> None:
    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    os.makedirs(os.path.dirname(OUT_PNG), exist_ok=True)

    im = load_dem()
    grid = build_grid(im)
    grid = destripe(grid)
    grid = smooth_grid(grid, 1)
    outer = build_outer_grid(im, grid)
    osm = build_osm()
    channel = snap_channel(grid, osm)

    # 高程基准处理：
    #   几何保持 SRTM 原样（不做整体平移，避免河谷被压到 Z=0 以下）；
    #   Z=0 定在坝址河床（去条带后格网中坝址附近最低点），水面/坝顶按相对高差放：
    #     正常蓄水位 2989 - 坝基 2860 = +129 m
    #     坝顶    2994 - 2860 = +134 m（= 最大坝高）
    n = grid["n"]
    near = []
    for j in range(n):
        for i in range(n):
            x = -HALF + i * STEP
            y = -HALF + j * STEP
            if abs(x) <= 150 and abs(y) <= 150:
                near.append(grid["z_srtm"][j * n + i])
    srtm_bed = min(near) if near else grid["min"]

    # 局部 Z：以坝址河床为 0（几何不平移）
    z_local = [round(v - srtm_bed) for v in grid["z_srtm"]]
    outer_z_local = [round(v - srtm_bed) for v in outer["z_srtm"]]

    # 工程高程与 SRTM 的系统差（仅用于说明/校核，不用于变形地形）
    datum_offset = DAM_BASE - srtm_bed

    water_z = NORMAL_POOL - DAM_BASE       # +129
    crest_z = DAM_CREST - DAM_BASE         # +134

    out = {
        "meta": {
            "site": "波罗水电站（金沙江上游第6级）",
            "origin_wgs84": [DAM_LAT, DAM_LON],
            "origin_gcj02": [31.212890, 98.621894],
            "projection": "equirectangular @ origin",
            "half_m": HALF, "step_m": STEP, "grid_n": grid["n"],
            "outer_half_m": OUTER_HALF, "outer_step_m": OUTER_STEP,
            "outer_grid_n": outer["n"], "outer_voids_filled": outer["voids_filled"],
            "unit": "meter, X east Y north Z up, Z=0 at dam riverbed",
            "srtm_bed": srtm_bed,
            "datum_offset_m": round(datum_offset, 1),
            "datum_note": "SRTM(EGM96) 与工程高程(1956黄海)系统差，仅记录不用于变形",
            "dam_base_m": DAM_BASE, "dam_crest_m": DAM_CREST,
            "dam_height_m": DAM_HEIGHT, "normal_pool_m": NORMAL_POOL,
            "normal_pool_z": water_z, "crest_z": crest_z,
            "grid_srtm_range": [grid["min"], grid["max"]],
            "voids_filled": grid["voids_filled"],
        },
        "grid": {"n": grid["n"], "step": STEP, "z_local": z_local},
        "outer": {
            "n": outer["n"], "step": OUTER_STEP, "half": OUTER_HALF,
            "z_local": outer_z_local,
            "note": "仅建 |x|>6000 或 |y|>6000 的外圈；中心区由 grid 覆盖，"
                    "边界顶点已与 grid 同值",
        },
        "channel": channel,
        "osm": osm,
    }
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))

    hillshade_png(grid, OUT_PNG)

    print("grid", grid["n"], "x", grid["n"], "step", STEP)
    print("outer grid", outer["n"], "x", outer["n"], "step", OUTER_STEP,
          "half", OUTER_HALF / 1000, "km  voids filled", outer["voids_filled"])
    print("outer SRTM range", outer["min"], "-", outer["max"])

    # 接缝自检：外圈在 ±6km 边界顶点 vs 中心格网同点值，应完全相等
    seam_max, seam_n = 0.0, 0
    on = outer["n"]
    for j in range(on):
        y = -OUTER_HALF + j * OUTER_STEP
        if abs(y) > HALF + 1e-6:
            continue
        for i in range(on):
            x = -OUTER_HALF + i * OUTER_STEP
            if abs(x) > HALF + 1e-6:
                continue
            if not (abs(abs(x) - HALF) < 1e-6 or abs(abs(y) - HALF) < 1e-6):
                continue
            ic = int(round((x + HALF) / STEP))
            jc = int(round((y + HALF) / STEP))
            d = abs(outer_z_local[j * on + i] - z_local[jc * grid["n"] + ic])
            seam_max = max(seam_max, d)
            seam_n += 1
    print("seam check:", seam_n, "边界顶点, 最大高差", round(seam_max, 3), "m")

    print("SRTM range", grid["min"], "-", grid["max"], "voids filled", grid["voids_filled"])
    print("srtm riverbed", srtm_bed, "datum offset", round(datum_offset, 1), "m")
    print("local Z range", min(z_local), "-", max(z_local))
    print("normal pool z", water_z, "crest z", crest_z)
    print("osm:", len(osm["rivers"]), "rivers,", len(osm["roads"]), "roads,", len(osm["areas"]), "areas")
    print("channel snapped points:", len(channel))
    print("json KB", round(os.path.getsize(OUT_JSON) / 1024))
    print("check png", OUT_PNG)


if __name__ == "__main__":
    main()
