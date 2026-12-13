#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""测算相机能拉多远而画面里不出现地形边界

原理：对每个候选距离，从相机穿过视锥采样一组视线，逐条在高度场上行进，
求首次命中地面。只要**有任意一条视线命中点在安全区之外**
（|x| > HALF - margin 或 |y| > HALF - margin），就说明画框里会看到边界/底座。

对俯仰角、方位角各取一组样本，取所有工况下的最小安全距离 —— 这是最保守的
"任何方向都不露边"的上限。

用法
  python tools/camera_limit.py                # 默认 fov 50 / 16:9 + 28m 余量
  python tools/camera_limit.py --fov 46
  python tools/camera_limit.py --margin 400 --json boluo_data/boluo_terrain.json
"""
from __future__ import annotations

import argparse
import json
import math
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_field(path: str):
    with open(path, "r", encoding="utf-8") as f:
        d = json.load(f)
    g = d["grid"]
    n, step = g["n"], g["step"]
    half = d["meta"]["half_m"]
    z = g["z_local"]
    return n, step, half, z


def make_sampler(n, step, half, z):
    def h(x, y):
        fi = (x + half) / step
        fj = (y + half) / step
        i0 = min(max(int(math.floor(fi)), 0), n - 2)
        j0 = min(max(int(math.floor(fj)), 0), n - 2)
        tx = min(max(fi - i0, 0.0), 1.0)
        ty = min(max(fj - j0, 0.0), 1.0)

        def g(i, j):
            return z[min(max(j, 0), n - 1) * n + min(max(i, 0), n - 1)]

        return (g(i0, j0) * (1 - tx) * (1 - ty) + g(i0 + 1, j0) * tx * (1 - ty)
                + g(i0, j0 + 1) * (1 - tx) * ty + g(i0 + 1, j0 + 1) * tx * ty)

    return h


def vec_sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def norm(v):
    L = math.sqrt(dot(v, v)) or 1e-9
    return (v[0] / L, v[1] / L, v[2] / L)


def safe_at(d, polar_deg, azim_deg, fov, aspect, target, half, margin, hfun,
            samples=7, far=48000.0, step_m=60.0):
    """返回 (是否不露边, 最远命中半径)"""
    a = math.radians(polar_deg)      # 0 = 相机在正上方（俯视）
    g = math.radians(azim_deg)
    offset = (math.sin(a) * math.sin(g), math.sin(a) * math.cos(g), math.cos(a))
    cam = (target[0] + offset[0] * d, target[1] + offset[1] * d, target[2] + offset[2] * d)

    fwd = norm(vec_sub(target, cam))
    world_up = (0.0, 0.0, 1.0)
    right = norm(cross(fwd, world_up))
    up = cross(right, fwd)

    tan_v = math.tan(math.radians(fov) / 2)
    tan_h = tan_v * aspect

    worst = 0.0
    for iu in range(samples):
        u = (iu / (samples - 1)) * 2 - 1
        for iv in range(samples):
            v = (iv / (samples - 1)) * 2 - 1
            dirv = norm((fwd[0] + u * tan_h * right[0] + v * tan_v * up[0],
                         fwd[1] + u * tan_h * right[1] + v * tan_v * up[1],
                         fwd[2] + u * tan_h * right[2] + v * tan_v * up[2]))
            t = 30.0
            hit = None
            while t < far:
                px = cam[0] + dirv[0] * t
                py = cam[1] + dirv[1] * t
                pz = cam[2] + dirv[2] * t
                if abs(px) > half * 3 or abs(py) > half * 3:
                    hit = (px, py)          # 飞出模型范围，直接算露边
                    break
                if pz <= hfun(px, py):
                    hit = (px, py)
                    break
                t += step_m
            if hit is None:
                # 朝上的视线看到天空是正常的（山脊之上的天）；
                # 朝下的视线打不到地面，说明看到了模型以外的背景 -> 露边
                if dirv[2] < 0:
                    return False, float("inf")
                continue
            r = max(abs(hit[0]), abs(hit[1]))
            worst = max(worst, r)
            if r > half - margin:
                return False, r
    return True, worst


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", default=os.path.join(ROOT, "boluo_data", "boluo_terrain.json"))
    ap.add_argument("--fov", type=float, default=50.0)
    ap.add_argument("--aspect", type=float, default=16 / 9)
    ap.add_argument("--margin", type=float, default=280.0, help="离边界保留多少米安全距离")
    ap.add_argument("--target-z", type=float, default=260.0)
    ap.add_argument("--polar-step", type=float, default=10.0)
    ap.add_argument("--azim-step", type=float, default=45.0)
    args = ap.parse_args()

    n, step, half, z = load_field(args.json)
    hfun = make_sampler(n, step, half, z)
    target = (0.0, 0.0, args.target_z)

    print(f"地形半幅 {half/1000:.1f} km | fov {args.fov} | 宽高比 {args.aspect:.2f} | 余量 {args.margin} m")

    best = None
    rows = []
    polar = args.polar_step
    while polar <= 80.0 + 1e-6:
        azim = 0.0
        lim = 24.0
        while azim < 360.0:
            # 二分找该工况下的最大安全距离
            lo, hi = 2000.0, 24000.0
            ok, _ = safe_at(hi, polar, azim, args.fov, args.aspect, target,
                            half, args.margin, hfun)
            if ok:
                lim = hi
            else:
                for _ in range(9):
                    mid = (lo + hi) / 2
                    ok_mid, _ = safe_at(mid, polar, azim, args.fov, args.aspect,
                                        target, half, args.margin, hfun)
                    if ok_mid:
                        lo = mid
                    else:
                        hi = mid
                lim = lo
            rows.append((polar, azim, lim))
            if best is None or lim < best[2]:
                best = (polar, azim, lim)
            azim += args.azim_step
        polar += args.polar_step

    print()
    print(f"{'俯仰':>6}{'方位':>7}{'最大不露边距离':>16}")
    for polar, azim, lim in rows:
        print(f"{polar:6.0f}{azim:7.0f}{lim/1000:13.2f} km")
    print()
    print(f"最严格工况：俯仰 {best[0]:.0f}° / 方位 {best[1]:.0f}° -> {best[2]/1000:.2f} km")
    print(f"建议 controls.maxDistance = {int(best[2]*0.95)} (取 95% 留余量)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
