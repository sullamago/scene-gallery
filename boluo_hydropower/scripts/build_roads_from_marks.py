# -*- coding: utf-8 -*-
"""用户手标点 (road_marks.json, page_full.png 8000x4341 px) -> 模型局部坐标路带数据
- 直接用标记点连折线（Catmull-Rom 轻度平滑，不自动描线）
- 高程按道路规划表设计高程线性内插（不贴 SRTM）:
    3#公路 2915 -> 2994 m (表: 左岸永久上坝公路)
    2#公路 按端点 DEM 判读 桥头 ~2915 -> 坝顶 ~2994 m（待核，可改）
  模型 z_local = 设计高程 - 2860
- 输出 boluo_data/roads_2_3_final.json (x,y,z 逐点, 每 ~8m 一点)
"""
import json, math, os, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARKS = os.environ.get("ROAD_MARKS", r"D:/Users/su204/Downloads/road_marks.json")
REG = os.path.join(ROOT, "docs", "registration_pt_to_local.json")
OUT = os.path.join(ROOT, "boluo_data", "roads_2_3_final.json")
S = 8000 / 4394.0
BASE_Z = 2860.0  # 设计高程 -> z_local

# 设计高程 (m): start 端(桥头) -> end 端(坝顶)
DESIGN = {
    "road3": dict(w=7.0, z0=2915.0, z1=2994.0),
    "road2": dict(w=7.0, z0=2915.0, z1=2994.0),
}

def px_to_model(px, py, R, dm):
    m = np.array([px / S * 3.5278, (2384 - py / S) * 3.5278])
    return R @ (m - dm)

def catmull(pts, step=8.0):
    P = np.asarray(pts, dtype=float)
    P = np.vstack([P[0] + (P[0] - P[1]), P, P[-1] + (P[-1] - P[-2])])
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        seg = np.linalg.norm(p2 - p1)
        n = max(2, int(seg / step))
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            q = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
            out.append(q)
    out.append(P[-2])
    return np.array(out)

def main():
    marks = json.load(open(MARKS, encoding="utf-8"))
    reg = json.load(open(REG, encoding="utf-8"))
    R = np.array(reg["R_model_to_drawing"]); dm = np.array(reg["anchor_m_drawing"])
    res = {"meta": {"source": "用户手标 road_marks.json, 直线连线(轻度平滑); 无自动描线",
                    "coord": "模型局部 X东 Y北 Z上, 原点=坝址, 米, z_local=设计高程-2860",
                    "note": "road2 设计高程按端点判读 2915->2994, 待核(规划表 2#公路条目写 2962->2915)"}}
    for key in ("road3", "road2"):
        xy = np.array([px_to_model(px, py, R, dm) for px, py in marks[key]])
        dense = catmull(xy, step=8.0)
        seg = np.linalg.norm(np.diff(dense, axis=0), axis=1)
        cum = np.concatenate([[0], np.cumsum(seg)])
        total = cum[-1]
        frac = cum / max(total, 1e-9)
        d = DESIGN[key]
        z = (d["z0"] - BASE_Z) + ((d["z1"] - d["z0"]) * frac)
        pts = [[round(float(x), 2), round(float(y), 2), round(float(zz), 2)] for (x, y), zz in zip(dense, z)]
        res[key] = {"width_m": d["w"], "length_m": round(float(total), 1),
                    "z0_elev": d["z0"], "z1_elev": d["z1"], "points": pts}
        print(key, "n", len(pts), "len %.0f m" % total, "z %.0f->%.0f" % (z[0], z[-1]))
    json.dump(res, open(OUT, "w", encoding="utf-8"), ensure_ascii=False)
    print("saved", OUT)

if __name__ == "__main__":
    main()
