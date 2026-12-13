"""探针：反射 BlenderMCP 服务端方法签名 + 环境信息"""
import sys
import inspect

import bpy

print("BLENDER", bpy.app.version_string, "|", bpy.app.binary_path)
print("OBJECTS", len(bpy.data.objects))

mods = [m for m in list(sys.modules) if "mcp" in m.lower()]
print("MODULES", mods)

found = False
for name in mods:
    mod = sys.modules[name]
    cls = getattr(mod, "BlenderMCPServer", None)
    if cls is None:
        continue
    found = True
    print("CLASS", name, getattr(mod, "__file__", "?"))
    for attr in sorted(dir(cls)):
        if attr.startswith("_"):
            continue
        fn = getattr(cls, attr)
        if callable(fn):
            try:
                print("   method", attr, inspect.signature(fn))
            except Exception as e:
                print("   method", attr, "(sig unavailable)", e)

if not found:
    print("NO BlenderMCPServer class found in modules")
