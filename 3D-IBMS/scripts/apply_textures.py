import bpy
import os

TEX_DIR = os.path.join(os.path.expanduser("~"), "tex_tmp")
TILE = 2.0  # texture repeats every 2 meters

def load_image(name):
    path = os.path.join(TEX_DIR, name)
    img = bpy.data.images.load(path, check_existing=True)
    return img

def box_unwrap(obj, tile=TILE):
    """Per-face planar UV projection based on face normal (box mapping)."""
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            if az >= ax and az >= ay:       # horizontal face -> XY
                u, v = co.x / tile, co.y / tile
            elif ax >= ay:                   # face facing X -> ZY
                u, v = co.y / tile, co.z / tile
            else:                            # face facing Y -> XZ
                u, v = co.x / tile, co.z / tile
            uv[li].uv = (u, v)

img_diff = load_image("concrete_diff_1k.jpg")
img_rough = load_image("concrete_rough_1k.jpg")
img_normal = load_image("concrete_nor_gl_1k.jpg")
# sRGB for color, Non-Color for data maps
img_diff.colorspace_settings.name = "sRGB"
img_rough.colorspace_settings.name = "Non-Color"
img_normal.colorspace_settings.name = "Non-Color"

# All structural meshes get concrete texture
for obj in bpy.data.objects:
    if obj.type != "MESH":
        continue
    box_unwrap(obj)
    mat = bpy.data.materials.new(obj.name + "_TexPBR")
    mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = None
    for nd in nodes:
        if nd.type == "BSDF_PRINCIPLED":
            bsdf = nd
            break
    if not bsdf:
        continue
    # remove old tex nodes if any
    for nd in list(nodes):
        if nd.type in ("TEX_IMAGE", "NORMAL_MAP"):
            nodes.remove(nd)

    def tex_node(img, x, y):
        t = nodes.new("ShaderNodeTexImage")
        t.image = img
        t.location = (x, y)
        return t

    t_diff = tex_node(img_diff, -600, 300)
    t_rough = tex_node(img_rough, -600, 0)
    t_norm = tex_node(img_normal, -600, -300)
    nmap = nodes.new("ShaderNodeNormalMap")
    nmap.location = (-250, -300)
    nmap.inputs["Strength"].default_value = 0.6

    links.new(t_diff.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(t_rough.outputs["Color"], bsdf.inputs["Roughness"])
    links.new(t_norm.outputs["Color"], nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Metallic"].default_value = 0.0

    obj.data.materials.clear()
    obj.data.materials.append(mat)
    print("TEXTURED", obj.name, "uv", len(obj.data.uv_layers))

print("DONE textured", len([o for o in bpy.data.objects if o.type == "MESH"]), "meshes")
