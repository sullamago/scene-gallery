"""量一下校门墙体轴与行政楼长轴的真实夹角"""
import json
import math

import bpy

# 门：取四根柱子的世界坐标，算相邻柱连线方向
piers = []
for i in range(4):
    obj = bpy.data.objects.get(f"Landmark_MainGate_Pier{i}")
    if obj:
        piers.append((obj.matrix_world.translation.x, obj.matrix_world.translation.y))
piers.sort()

for i in range(len(piers) - 1):
    a, b = piers[i], piers[i + 1]
    ang = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])) % 180
    print(f"柱{i}->{i+1} 方向 {ang:.2f}°  长 {math.hypot(b[0]-a[0], b[1]-a[1]):.2f}m")

# 门体整体 bbox（只看地标集合里带 MainGate 的）
xs, ys = [], []
for o in bpy.data.objects:
    if o.name.startswith("Landmark_MainGate") and o.type == "MESH":
        for v in o.bound_box:
            w = o.matrix_world @ bpy.app.driver_namespace.get("V", None).__class__ if False else None
        mw = o.matrix_world
        for corner in o.bound_box:
            from mathutils import Vector
            p = mw @ Vector(corner)
            xs.append(p.x)
            ys.append(p.y)
print("门体 bbox x", round(min(xs), 1), round(max(xs), 1), "y", round(min(ys), 1), round(max(ys), 1))

# 行政楼
villa = bpy.data.objects.get("osm173043921_行政楼")
if villa is None:
    cand = [o for o in bpy.data.objects if "行政楼" in o.name]
    villa = cand[0] if cand else None
if villa:
    from mathutils import Vector
    ring = [(villa.matrix_world @ v.co) for v in villa.data.vertices]
    # 用最长边方向近似长轴
    best = (0, None)
    for i, p in enumerate(ring):
        q = ring[(i + 1) % len(ring)]
        L = (q - p).length
        if L > best[0]:
            best = (L, (p, q))
    p, q = best[1]
    ang = math.degrees(math.atan2(q.y - p.y, q.x - p.x)) % 180
    print(f"行政楼 最长边 {best[0]:.2f}m 方向 {ang:.2f}°")
    print(f"门与楼的夹角 = {abs(((ang - (math.degrees(math.atan2(piers[1][1]-piers[0][1], piers[1][0]-piers[0][0])) % 180)) + 90) % 180 - 90):.2f}°")
else:
    print("找不到行政楼对象")
