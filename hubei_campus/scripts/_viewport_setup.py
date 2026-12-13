"""把视口对准整个校区并截图保存到 D:\\hubei_campus\\viewport_top.png"""
import bpy
import math
from mathutils import Euler

OUT = r"D:\hubei_campus\viewport_shot.png"

# 找到 3D 视口
screen = bpy.context.screen
area = next((a for a in screen.areas if a.type == "VIEW_3D"), None)
if area is None:
    print("NO VIEW_3D AREA")
else:
    space = area.spaces.active
    region = next((r for r in area.regions if r.type == "WINDOW"), None)

    # 俯视 + 轻微斜角，视野覆盖整个场景
    for obj in bpy.data.objects:
        obj.select_set(False)

    space.clip_start = 1.0
    space.clip_end = 30000.0

    r3d = space.region_3d
    r3d.view_perspective = "PERSP"
    r3d.view_rotation = Euler((math.radians(52), 0.0, math.radians(35)), "XYZ").to_quaternion()
    r3d.view_location = (0.0, 0.0, 0.0)
    r3d.view_distance = 1600.0
    space.shading.type = "SOLID"
    space.shading.color_type = "MATERIAL"
    space.overlay.show_floor = False
    space.overlay.show_axis_x = False
    space.overlay.show_axis_y = False
    bpy.context.view_layer.update()
    print("VIEW SET", r3d.view_distance, r3d.view_location)
