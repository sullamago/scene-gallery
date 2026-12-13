"""Patch material factors in an exported GLB.

Blender's glTF exporter ignores the Principled BSDF Metallic/Roughness inputs
(always writes 0 / 0.8), so we fix them here. Base colours and emissive
strength are also normalised so the look holds across different scene lights.
"""
import struct
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PATH = sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "models" / "building_20f.glb")

SPEC = {
    "M_Frame_Grey": dict(
        base=[0.135, 0.148, 0.170], metal=0.05, rough=0.62, emissive_strength=0.5
    ),
    "M_Glass_Blue": dict(
        base=[0.070, 0.227, 0.447], metal=0.10, rough=0.15, emissive_strength=1.5
    ),
    "M_Slab_Blue": dict(
        base=[0.106, 0.290, 0.525], metal=0.08, rough=0.18, emissive_strength=1.9
    ),
    "M_TopLight": dict(
        base=[0.050, 0.100, 0.150], metal=0.0, rough=0.30, emissive_strength=6.0
    ),
    "M_Roof_Grey": dict(
        base=[0.430, 0.450, 0.475], metal=0.05, rough=0.76, emissive_strength=0.32
    ),
    "M_Roof_Dark": dict(
        base=[0.090, 0.100, 0.115], metal=0.15, rough=0.55, emissive_strength=0.15
    ),
}

with open(PATH, "rb") as f:
    data = f.read()

magic, version, _ = struct.unpack_from("<4sII", data, 0)
assert magic == b"glTF"

c0_len, c0_type = struct.unpack_from("<II", data, 12)
gltf = json.loads(data[20:20 + c0_len])
rest = data[20 + c0_len:]

patched = []
for mat in gltf.get("materials", []):
    name = mat.get("name")
    spec = SPEC.get(name)
    if not spec:
        continue

    pbr = mat.setdefault("pbrMetallicRoughness", {})
    pbr["metallicFactor"] = spec["metal"]
    pbr["roughnessFactor"] = spec["rough"]

    base = spec["base"]
    if len(base) == 3:
        # keep existing alpha if present
        old = pbr.get("baseColorFactor", [1, 1, 1, 1])
        alpha = old[3] if len(old) == 4 else 1.0
        base = base + [alpha]
    pbr["baseColorFactor"] = base

    ext = mat.setdefault("extensions", {})
    es = ext.setdefault("KHR_materials_emissive_strength", {})
    es["emissiveStrength"] = spec["emissive_strength"]

    patched.append(name)

new_json = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
new_json += b" " * ((4 - len(new_json) % 4) % 4)

total = 12 + 8 + len(new_json) + len(rest)
out = bytearray()
out += struct.pack("<4sII", magic, version, total)
out += struct.pack("<II", len(new_json), c0_type)
out += new_json
out += rest

with open(PATH, "wb") as f:
    f.write(out)

print("PATCHED", patched, "size", total)

with open(PATH, "rb") as f:
    d = f.read()
jl, _ = struct.unpack_from("<II", d, 12)
g = json.loads(d[20:20 + jl])
for m in g["materials"]:
    pbr = m.get("pbrMetallicRoughness", {})
    es = m.get("extensions", {}).get("KHR_materials_emissive_strength", {}).get("emissiveStrength")
    print(f"  {m['name']:16s} base={[round(x,3) for x in pbr.get('baseColorFactor',[])]} "
          f"metal={pbr.get('metallicFactor')} rough={round(pbr.get('roughnessFactor',1),2)} emissiveStrength={es}")
