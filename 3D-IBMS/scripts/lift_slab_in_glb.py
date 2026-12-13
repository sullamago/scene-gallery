"""Shift the SLABS mesh up by 20 mm directly inside an exported GLB.

Blender is not reachable, but the fix only needs a vertex offset: every column,
wall and beam top used to sit exactly on the slab top/bottom plane, which made
coplanar surfaces flicker. Moving the slab vertices along Y (glTF is Y-up) by
20 mm separates them without touching anything else.
"""
import struct
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = str(ROOT / "public" / "models" / "building_20f_v7.glb")
DST = str(ROOT / "public" / "models" / "building_20f_v8.glb")
LIFT = 0.02

with open(SRC, "rb") as f:
    data = f.read()

magic, version, _ = struct.unpack_from("<4sII", data, 0)
assert magic == b"glTF"

c0_len, c0_type = struct.unpack_from("<II", data, 12)
gltf = json.loads(data[20:20 + c0_len])

bin_header = 20 + c0_len
c1_len, c1_type = struct.unpack_from("<II", data, bin_header)
bin_data = bytearray(data[bin_header + 8: bin_header + 8 + c1_len])

shifted = 0
for mesh in gltf["meshes"]:
    name = mesh.get("name") or ""
    if "SLABS" not in name:
        continue
    prim = mesh["primitives"][0]
    acc_idx = prim["attributes"]["POSITION"]
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]

    base = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = bv.get("byteStride") or 12
    count = acc["count"]

    for i in range(count):
        off = base + i * stride + 4        # +4 -> Y component of VEC3
        y = struct.unpack_from("<f", bin_data, off)[0]
        struct.pack_into("<f", bin_data, off, y + LIFT)

    acc["min"][1] += LIFT
    acc["max"][1] += LIFT
    shifted += count
    print(f"{name}: shifted {count} vertices, stride {stride}")

assert shifted > 0, "no SLABS mesh found"

new_json = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
new_json += b" " * ((4 - len(new_json) % 4) % 4)
bin_padded = bytes(bin_data) + b"\x00" * ((4 - len(bin_data) % 4) % 4)

total = 12 + 8 + len(new_json) + 8 + len(bin_padded)
out = bytearray()
out += struct.pack("<4sII", magic, version, total)
out += struct.pack("<II", len(new_json), c0_type)
out += new_json
out += struct.pack("<II", len(bin_padded), c1_type)
out += bin_padded

with open(DST, "wb") as f:
    f.write(out)

print("WROTE", DST, total, "bytes")

# verify
with open(DST, "rb") as f:
    d = f.read()
jl, _ = struct.unpack_from("<II", d, 12)
g = json.loads(d[20:20 + jl])
for mesh in g["meshes"]:
    if "SLABS" in (mesh.get("name") or ""):
        a = g["accessors"][mesh["primitives"][0]["attributes"]["POSITION"]]
        print("  slab Y range:", round(a["min"][1], 3), "->", round(a["max"][1], 3))
