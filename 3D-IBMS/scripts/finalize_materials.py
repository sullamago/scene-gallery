import bpy

def get_bsdf(mat):
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    return None


def set_pbr(mat, base, metallic, roughness, alpha=1.0,
            emission=None, emission_strength=0.0, blend=False):
    mat.use_nodes = True
    nt = mat.node_tree
    for nd in list(nt.nodes):
        if nd.type not in ("BSDF_PRINCIPLED", "OUTPUT_MATERIAL"):
            nt.nodes.remove(nd)
    b = get_bsdf(mat)
    b.inputs["Base Color"].default_value = (base[0], base[1], base[2], 1.0)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = roughness
    b.inputs["Alpha"].default_value = alpha
    if emission is not None:
        if "Emission Color" in b.inputs:
            b.inputs["Emission Color"].default_value = (emission[0], emission[1], emission[2], 1.0)
        if "Emission Strength" in b.inputs:
            b.inputs["Emission Strength"].default_value = emission_strength
    if blend:
        try:
            mat.blend_method = 'BLEND'
        except Exception:
            pass
        try:
            mat.surface_render_method = 'BLENDED'
        except Exception:
            pass
    mat.diffuse_color = (base[0], base[1], base[2], alpha)
    return mat


# ---- remove old versions so material names stay clean ----
for _nm in ("M_Frame_Grey", "M_Glass_Blue", "M_Slab_Blue", "M_TopLight",
            "M_Roof_Grey", "M_Roof_Dark"):
    for _m in list(bpy.data.materials):
        if _m.name == _nm or _m.name.startswith(_nm + "."):
            bpy.data.materials.remove(_m)

# ---- materials (values baked into glTF) ----
mat_frame = bpy.data.materials.new("M_Frame_Grey")
set_pbr(mat_frame, (0.300, 0.330, 0.370), 0.05, 0.62, 1.0,
        (0.140, 0.163, 0.190), 0.5)
# apply PBR values after node reset so exporter sees them
_b = get_bsdf(mat_frame)
_b.inputs["Metallic"].default_value = 0.05
_b.inputs["Roughness"].default_value = 0.62

mat_glass = bpy.data.materials.new("M_Glass_Blue")
set_pbr(mat_glass, (0.071, 0.227, 0.447), 0.10, 0.15, 0.72,
        (0.227, 0.608, 0.961), 1.8, blend=True)

mat_slab = bpy.data.materials.new("M_Slab_Blue")
set_pbr(mat_slab, (0.106, 0.290, 0.525), 0.08, 0.18, 0.55,
        (0.290, 0.686, 1.0), 2.2, blend=True)

mat_toplight = bpy.data.materials.new("M_TopLight")
set_pbr(mat_toplight, (0.05, 0.10, 0.15), 0.0, 0.30, 1.0,
        (0.13, 0.91, 1.0), 4.0)

# solid roof: opaque, so looking down never sees 20 stacked glass slabs
mat_roof = bpy.data.materials.new("M_Roof_Grey")
set_pbr(mat_roof, (0.300, 0.320, 0.345), 0.05, 0.78, 1.0,
        (0.06, 0.07, 0.09), 0.25)

# darker material so rooftop plant reads as volume against the pale deck
mat_roof_dark = bpy.data.materials.new("M_Roof_Dark")
set_pbr(mat_roof_dark, (0.090, 0.100, 0.115), 0.15, 0.55, 1.0,
        (0.02, 0.03, 0.04), 0.15)

ASSIGN = {
    "COLUMNS": mat_frame,
    "BEAMS": mat_frame,
    "EXT_WALLS": mat_glass,
    "CORE_SHELL": mat_glass,
    "CORE_LIFT": mat_glass,
    "CORE_STAIR": mat_glass,
    "CORE_STAIR_TREADS": mat_glass,
    "CORE_RISER": mat_glass,
    "INT_WALLS_A": mat_glass,
    "INT_WALLS_B": mat_glass,
    "INT_WALLS_LOBBY": mat_glass,
    "SLABS": mat_slab,
}

for obj in bpy.data.objects:
    if obj.type == "MESH" and obj.name in ASSIGN:
        obj.data.materials.clear()
        obj.data.materials.append(ASSIGN[obj.name])
        print("MAT", obj.name, "->", ASSIGN[obj.name].name)

# ---- remove previously generated roof parts ----
for _on in ("TOP_LIGHT", "ROOF_SLAB", "ROOF_DECK", "ROOF_BUILD"):
    _o = bpy.data.objects.get(_on)
    if _o:
        bpy.data.objects.remove(_o, do_unlink=True)

verts, faces = [], []


def box(v, f, x0, y0, z0, x1, y1, z1):
    b = len(v)
    v.extend([(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
              (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)])
    f.extend([(b, b+1, b+2, b+3), (b+4, b+5, b+6, b+7),
              (b, b+1, b+5, b+4), (b+1, b+2, b+6, b+5),
              (b+2, b+3, b+7, b+6), (b+3, b, b+4, b+7)])


T = 0.30
X1, Y1 = 30.0, 18.0

def ring(z0, z1, t=T):
    box(verts, faces, 0, 0, z0, X1, t, z1)
    box(verts, faces, 0, Y1 - t, z0, X1, Y1, z1)
    box(verts, faces, 0, t, z0, t, Y1 - t, z1)
    box(verts, faces, X1 - t, t, z0, X1, Y1 - t, z1)

# ================= OPAQUE ROOF =================
# A solid roof deck means looking straight down never sees the 20 stacked
# glass slabs -> the top-view flicker source disappears entirely.
roof_v, roof_f = [], []


def rbox(x0, y0, z0, x1, y1, z1):
    box(roof_v, roof_f, x0, y0, z0, x1, y1, z1)


def rring(z0, z1, t=0.35):
    box(roof_v, roof_f, 0, 0, z0, X1, t, z1)
    box(roof_v, roof_f, 0, Y1 - t, z0, X1, Y1, z1)
    box(roof_v, roof_f, 0, t, z0, t, Y1 - t, z1)
    box(roof_v, roof_f, X1 - t, t, z0, X1, Y1 - t, z1)


# roof deck: starts at 71.95 so it overlaps (never shares a plane with)
# the slab top and column tops at z=72.0
rbox(0, 0, 71.95, X1, Y1, 72.40)
# parapet wall, sunk 0.05 into the deck to avoid a coplanar contact face
rring(72.35, 73.60, t=0.35)
# Rooftop volumes start at 72.35 (sunk 0.05 into the deck) so their bottom
# faces are never coplanar with the deck top at 72.40.
build_v, build_f = [], []


def bbox(x0, y0, z0, x1, y1, z1):
    box(build_v, build_f, x0, y0, z0, x1, y1, z1)


bbox(12.0, 6.0, 72.35, 18.0, 12.0, 75.40)
bbox(2.0, 1.8, 72.35, 8.0, 5.2, 74.20)
bbox(22.0, 12.8, 72.35, 28.0, 16.2, 73.80)

me = bpy.data.meshes.new("ROOF_mesh")
me.from_pydata(roof_v, [], roof_f)
me.update()
roof_obj = bpy.data.objects.new("ROOF_DECK", me)
bpy.context.collection.objects.link(roof_obj)
me.materials.append(mat_roof)
print("ROOF verts", len(roof_v), "faces", len(roof_f))

me3 = bpy.data.meshes.new("ROOF_BUILD_mesh")
me3.from_pydata(build_v, [], build_f)
me3.update()
build_obj = bpy.data.objects.new("ROOF_BUILD", me3)
bpy.context.collection.objects.link(build_obj)
me3.materials.append(mat_roof_dark)
print("ROOF_BUILD verts", len(build_v), "faces", len(build_f))

# ================= GLOWING CROWN BAND =================
band_v, band_f = [], []


def bring(z0, z1, t=0.30):
    box(band_v, band_f, 0, 0, z0, X1, t, z1)
    box(band_v, band_f, 0, Y1 - t, z0, X1, Y1, z1)
    box(band_v, band_f, 0, t, z0, t, Y1 - t, z1)
    box(band_v, band_f, X1 - t, t, z0, X1, Y1 - t, z1)


# sits on the parapet, sunk slightly so it is not coplanar with the wall top
bring(73.55, 73.85, t=0.32)

me2 = bpy.data.meshes.new("TOP_LIGHT_mesh")
me2.from_pydata(band_v, [], band_f)
me2.update()
obj = bpy.data.objects.new("TOP_LIGHT", me2)
bpy.context.collection.objects.link(obj)
me2.materials.append(mat_toplight)
print("TOP_LIGHT verts", len(band_v), "faces", len(band_f))

print("FINALIZE DONE")
