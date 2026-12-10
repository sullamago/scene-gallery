import bpy

# ===== Parameters (meters) - must match CAD design doc =====
GRID_X = [0, 6, 12, 18, 24, 30]
GRID_Y = [0, 6, 12, 18]
FLOOR_H = 3.6
FLOORS = 20
COL = 0.3
EXT_T = 0.2
INT_T = 0.1
CORE_X = (12, 18)
CORE_Y = (6, 12)
SLAB_T = 0.12
BEAM_W = 0.25
BEAM_H = 0.5


def add_box(verts, faces, x0, y0, z0, x1, y1, z1):
    b = len(verts)
    verts.extend([
        (x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
        (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1),
    ])
    faces.extend([
        (b+0, b+1, b+2, b+3), (b+4, b+5, b+6, b+7),
        (b+0, b+1, b+5, b+4), (b+1, b+2, b+6, b+5),
        (b+2, b+3, b+7, b+6), (b+3, b+0, b+4, b+7),
    ])


def make_object(name, verts, faces, color):
    mesh = bpy.data.meshes.new(name + "_mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    mat = bpy.data.materials.new(name + "_mat")
    mat.diffuse_color = color
    mesh.materials.append(mat)
    obj["category"] = name
    return obj

# Clear default scene without operators (MCP context is not a 3D view)
for _obj in list(bpy.data.objects):
    bpy.data.objects.remove(_obj, do_unlink=True)

stats = {}

# ===== Columns: 24 per floor, 480 total =====
v, f = [], []
for fl in range(FLOORS):
    z0, z1 = fl * FLOOR_H, (fl + 1) * FLOOR_H
    for gx in GRID_X:
        for gy in GRID_Y:
            add_box(v, f, gx-COL/2, gy-COL/2, z0, gx+COL/2, gy+COL/2, z1)
make_object("COLUMNS", v, f, (0.85, 0.25, 0.25, 1))
stats["columns"] = len(GRID_X) * len(GRID_Y) * FLOORS

# ===== Beams along grid lines =====
v, f = [], []
for fl in range(FLOORS):
    zt = (fl + 1) * FLOOR_H
    zb = zt - SLAB_T - BEAM_H
    top = zt - SLAB_T
    for gy in GRID_Y:
        add_box(v, f, 0, gy-BEAM_W/2, zb, GRID_X[-1], gy+BEAM_W/2, top)
    for gx in GRID_X:
        add_box(v, f, gx-BEAM_W/2, 0, zb, gx+BEAM_W/2, GRID_Y[-1], top)
make_object("BEAMS", v, f, (0.25, 0.4, 0.85, 1))
stats["beams"] = (len(GRID_X) + len(GRID_Y)) * FLOORS

# ===== Floor slabs =====
# Lift the slab 20 mm so its top/bottom faces never coincide with the tops of
# columns, walls and the top of the beams (all landed exactly on z=(fl+1)*H,
# which caused z-fighting wherever a member met a slab).
SLAB_LIFT = 0.02
v, f = [], []
for fl in range(FLOORS):
    zt = (fl + 1) * FLOOR_H + SLAB_LIFT
    add_box(v, f, 0, 0, zt-SLAB_T, GRID_X[-1], GRID_Y[-1], zt)
make_object("SLABS", v, f, (0.72, 0.72, 0.74, 1))
stats["slabs"] = FLOORS

# ===== External walls (double line represented as solid wall) =====
v, f = [], []
for fl in range(FLOORS):
    z0, z1 = fl*FLOOR_H, (fl+1)*FLOOR_H
    add_box(v, f, 0, 0, z0, GRID_X[-1], EXT_T, z1)
    add_box(v, f, 0, GRID_Y[-1]-EXT_T, z0, GRID_X[-1], GRID_Y[-1], z1)
    add_box(v, f, 0, EXT_T, z0, EXT_T, GRID_Y[-1]-EXT_T, z1)
    add_box(v, f, GRID_X[-1]-EXT_T, EXT_T, z0, GRID_X[-1], GRID_Y[-1]-EXT_T, z1)
make_object("EXT_WALLS", v, f, (0.82, 0.84, 0.86, 1))
stats["ext_wall_segments"] = 4 * FLOORS

# ===== Core: 6x6m, split into shell / lift shafts / stair / risers =====
# One object per subsystem so the viewer can isolate each (structural layers).
cx0, cx1 = CORE_X
cy0, cy1 = CORE_Y

# --- core perimeter shell (4 walls per floor) ---
v, f = [], []
for fl in range(FLOORS):
    z0, z1 = fl*FLOOR_H, (fl+1)*FLOOR_H
    add_box(v, f, cx0, cy0, z0, cx1, cy0+EXT_T, z1)
    add_box(v, f, cx0, cy1-EXT_T, z0, cx1, cy1, z1)
    add_box(v, f, cx0, cy0+EXT_T, z0, cx0+EXT_T, cy1-EXT_T, z1)
    add_box(v, f, cx1-EXT_T, cy0+EXT_T, z0, cx1, cy1-EXT_T, z1)
make_object("CORE_SHELL", v, f, (0.85, 0.3, 0.75, 1))
stats["core_shell_segments"] = 4 * FLOORS

# --- two lift shafts (partition walls) ---
v, f = [], []
for fl in range(FLOORS):
    z0, z1 = fl*FLOOR_H, (fl+1)*FLOOR_H
    add_box(v, f, 15.3, 6.3, z0, 15.5, 8.5, z1)
    add_box(v, f, 15.3, 8.9, z0, 15.5, 11.1, z1)
make_object("CORE_LIFT", v, f, (0.85, 0.3, 0.75, 1))
stats["lift_segments"] = 2 * FLOORS

# --- stair shaft walls + switchback treads ---
v, f = [], []
for fl in range(FLOORS):
    z0, z1 = fl*FLOOR_H, (fl+1)*FLOOR_H
    add_box(v, f, 15.3, 6.3, z0, 17.7, 6.5, z1)
    add_box(v, f, 15.3, 8.5, z0, 17.7, 8.7, z1)
    add_box(v, f, 15.3, 11.1, z0, 17.7, 11.3, z1)
make_object("CORE_STAIR", v, f, (0.85, 0.3, 0.75, 1))
stats["stair_wall_segments"] = 3 * FLOORS

# treads: 18 steps per floor, rise 0.2 m, run 0.256 m, straight run along y
v, f = [], []
STEP_RISE = FLOOR_H / 18.0
STEP_RUN = 4.6 / 18.0
for fl in range(FLOORS):
    z_b = fl * FLOOR_H
    for i in range(18):
        z0 = z_b + i * STEP_RISE
        add_box(v, f, 15.5, 6.5 + i * STEP_RUN, z0, 17.7, 6.5 + (i + 1) * STEP_RUN, z0 + 0.04)
make_object("CORE_STAIR_TREADS", v, f, (0.75, 0.75, 0.72, 1))
stats["stair_treads"] = 18 * FLOORS

# --- riser / pipe shaft partitions (vertical ducts) ---
v, f = [], []
for fl in range(FLOORS):
    z0, z1 = fl*FLOOR_H, (fl+1)*FLOOR_H
    add_box(v, f, 12.3, 6.3, z0, 12.5, 11.5, z1)
    add_box(v, f, 14.7, 6.3, z0, 14.9, 11.5, z1)
make_object("CORE_RISER", v, f, (0.85, 0.3, 0.75, 1))
stats["riser_segments"] = 2 * FLOORS

# ===== Internal walls by zone =====
def add_int_wall(v, f, x0, y0, x1, y1, z0, z1, t=INT_T):
    add_box(v, f, x0, y0, z0, x1, y1, z1)

v_l, f_l = [], []
for fl in range(3):
    z0, z1 = fl*FLOOR_H, (fl+1)*FLOOR_H
    add_int_wall(v_l, f_l, 9.0, CORE_Y[0], 9.0+INT_T, CORE_Y[0]+2.0, z0, z1)
    add_int_wall(v_l, f_l, 21.0, CORE_Y[0], 21.0+INT_T, CORE_Y[0]+2.0, z0, z1)
make_object("INT_WALLS_LOBBY", v_l, f_l, (0.3, 0.8, 0.4, 1))
stats["lobby_int_walls"] = 2 * 3

v_a, f_a = [], []
for fl in range(3, 15):
    z0, z1 = fl*FLOOR_H, (fl+1)*FLOOR_H
    for x in (6, 12, 18, 24):
        if x in (12, 18):
            add_int_wall(v_a, f_a, x, 0.2, x+INT_T, CORE_Y[0], z0, z1)
            add_int_wall(v_a, f_a, x, CORE_Y[1], x+INT_T, GRID_Y[-1]-0.2, z0, z1)
        else:
            add_int_wall(v_a, f_a, x, 0.2, x+INT_T, 8.4, z0, z1)
            add_int_wall(v_a, f_a, x, 9.6, x+INT_T, GRID_Y[-1]-0.2, z0, z1)
    for y in (8.4, 9.6):
        add_int_wall(v_a, f_a, 0.2, y, CORE_X[0], y+INT_T, z0, z1)
        add_int_wall(v_a, f_a, CORE_X[1], y, GRID_X[-1]-0.2, y+INT_T, z0, z1)
make_object("INT_WALLS_A", v_a, f_a, (0.35, 0.75, 0.45, 1))
stats["A_int_walls"] = 12 * 12

v_b, f_b = [], []
for fl in range(15, 20):
    z0, z1 = fl*FLOOR_H, (fl+1)*FLOOR_H
    for x in (9, 18, 27):
        if x == 18:
            add_int_wall(v_b, f_b, x, 0.2, x+INT_T, CORE_Y[0], z0, z1)
            add_int_wall(v_b, f_b, x, CORE_Y[1], x+INT_T, GRID_Y[-1]-0.2, z0, z1)
        else:
            add_int_wall(v_b, f_b, x, 0.2, x+INT_T, 8.4, z0, z1)
            add_int_wall(v_b, f_b, x, 9.6, x+INT_T, GRID_Y[-1]-0.2, z0, z1)
    add_int_wall(v_b, f_b, 0.2, 8.4, CORE_X[0], 8.4+INT_T, z0, z1)
    add_int_wall(v_b, f_b, CORE_X[1], 9.6, GRID_X[-1]-0.2, 9.6+INT_T, z0, z1)
make_object("INT_WALLS_B", v_b, f_b, (0.4, 0.7, 0.5, 1))
stats["B_int_walls"] = 8 * 5

# Scene metadata
bpy.context.scene["building_floors"] = FLOORS
bpy.context.scene["building_height_m"] = FLOORS * FLOOR_H
bpy.context.scene["zone_lobby"] = "1-3"
bpy.context.scene["zone_A"] = "4-15"
bpy.context.scene["zone_B"] = "16-20"

# Frame view
for obj in bpy.context.selected_objects:
    obj.select_set(False)
bpy.context.view_layer.objects.active = bpy.data.objects.get("COLUMNS")
if bpy.context.view_layer.objects.active:
    bpy.context.view_layer.objects.active.select_set(True)

result = "OK objects=%d verts=%d stats=%s" % (
    len(bpy.data.objects),
    sum(len(o.data.vertices) for o in bpy.data.objects if o.type == 'MESH'),
    str(stats),
)
print(result)
