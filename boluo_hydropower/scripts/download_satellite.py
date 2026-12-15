#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""下载波罗水电站区域的 Esri World Imagery 卫星瓦片，拼接成正射影像。

投影关系（与 boluo_data/boluo_terrain.json 一致）：
  地形局部米制坐标 = (lon-lon0)*kx, (lat-lat0)*ky  （等距圆柱 @ origin）
  影像用 Web Mercator 瓦片；本脚本记录拼接大图的精确 Web Mercator 像素范围，
  供网页端把地形顶点 (x,y) → 经纬度 → 影像像素 → UV。

输出：boluo_viewer/assets/sat/boluo_sat.jpg + meta.json
"""
from __future__ import annotations

import json
import math
import os
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
UA = {"User-Agent": "Mozilla/5.0"}
OUT_DIR = os.path.join(ROOT, "boluo_viewer", "assets", "sat")

DATA = json.load(open(os.path.join(ROOT, "boluo_data", "boluo_terrain.json"), encoding="utf-8"))
LAT0, LON0 = DATA["meta"]["origin_wgs84"]
HALF = DATA["meta"]["half_m"]
R = 6378137.0
KX = R * math.cos(math.radians(LAT0)) * math.pi / 180
KY = R * math.pi / 180
ZOOM = 14

TILE = 256


def lonlat_to_tile(lat: float, lon: float, z: int):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def main():
    from PIL import Image

    os.makedirs(OUT_DIR, exist_ok=True)
    # 地形四角经纬度
    lon_min, lon_max = LON0 - HALF / KX, LON0 + HALF / KX
    lat_min, lat_max = LAT0 - HALF / KY, LAT0 + HALF / KY
    x0, y0 = lonlat_to_tile(lat_max, lon_min, ZOOM)  # 影像左上
    x1, y1 = lonlat_to_tile(lat_min, lon_max, ZOOM)  # 影像右下
    tx0, ty0, tx1, ty1 = int(x0), int(y0), int(x1), int(y1)
    cols, rows = tx1 - tx0 + 1, ty1 - ty0 + 1
    print(f"z{ZOOM}: {cols}×{rows} 瓦片, 范围 x{tx0}-{tx1} y{ty0}-{ty1}")

    canvas = Image.new("RGB", (cols * TILE, rows * TILE))
    for r, ty in enumerate(range(ty0, ty1 + 1)):
        for c, tx in enumerate(range(tx0, tx1 + 1)):
            url = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{ZOOM}/{ty}/{tx}"
            dest = os.path.join(OUT_DIR, f"z{ZOOM}_{tx}_{ty}.jpg")
            if os.path.isfile(dest) and os.path.getsize(dest) > 0:
                im = Image.open(dest).convert("RGB")
            else:
                data = None
                for attempt in range(4):
                    try:
                        req = urllib.request.Request(url, headers=UA)
                        with urllib.request.urlopen(req, timeout=25) as resp:
                            data = resp.read()
                        break
                    except Exception as e:  # noqa: BLE001
                        print(f"    retry {attempt+1} tile {tx},{ty}: {type(e).__name__}")
                if data is None:
                    # 下载失败：用灰色占位，避免整批失败
                    print(f"    FAIL tile {tx},{ty}, using placeholder")
                    im = Image.new("RGB", (TILE, TILE), (128, 128, 128))
                else:
                    open(dest, "wb").write(data)
                    im = Image.open(dest).convert("RGB")
            canvas.paste(im, (c * TILE, r * TILE))
        print(f"  row {r+1}/{rows} done")

    out_img = os.path.join(OUT_DIR, "boluo_sat.jpg")
    canvas.save(out_img, quality=90, optimize=True)
    print(f"saved {out_img} {canvas.size} ({os.path.getsize(out_img)//1024} KB)")

    # 元数据：Web Mercator 归一化坐标范围（0..1），网页端据此算 UV
    meta = {
        "zoom": ZOOM,
        "image_size": list(canvas.size),
        "tile_size": TILE,
        "tile_x0": tx0, "tile_y0": ty0,
        "tile_x1": tx1, "tile_y1": ty1,
        # 影像左/右边缘对应的归一化 Web Mercator X，上/下边缘对应 Y
        "u_left": tx0 / (2 ** ZOOM),
        "u_right": (tx1 + 1) / (2 ** ZOOM),
        "v_top": ty0 / (2 ** ZOOM),
        "v_bottom": (ty1 + 1) / (2 ** ZOOM),
        "origin_wgs84": [LAT0, LON0],
        "half_m": HALF,
        "kx": KX, "ky": KY,
        "attribution": "Esri World Imagery",
    }
    with open(os.path.join(OUT_DIR, "boluo_sat_meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    print("saved meta.json")
    print(json.dumps(meta, ensure_ascii=False)[:400])


if __name__ == "__main__":
    main()
