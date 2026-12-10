#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""一键重建 20 层建筑：拆分核心筒（shell/lift/stair/treads/riser）→ 材质 → 导出 GLB → 取回。

前置：远端 Blender MCP 服务已启动（默认 192.168.0.106:9876）。
用法：python tools/rebuild_split.py
"""
from __future__ import annotations

import base64
import gzip
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import blender_mcp_bridge as bridge  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REMOTE_DIR = r"D:\hubei_campus"
REMOTE_GLB = os.path.join(REMOTE_DIR, "building_20f_split.glb")
LOCAL_GLB = os.path.join(ROOT, "3D-IBMS", "public", "models", "building_20f_v10.glb")


def b64gz(path: str) -> str:
    with open(path, "rb") as f:
        return base64.b64encode(gzip.compress(f.read(), 9)).decode("ascii")


def run(code: str) -> str:
    resp = bridge.send_to_blender("execute_code", {"code": code})
    if isinstance(resp, dict) and resp.get("status") == "error":
        return "ERROR: " + str(resp.get("message"))
    result = resp.get("result", resp) if isinstance(resp, dict) else resp
    if isinstance(result, dict):
        return str(result.get("result", result))
    return str(result)


def main() -> int:
    scripts = ["build_blender.py", "finalize_materials.py"]
    for s in scripts:
        src = os.path.join(ROOT, "scripts", s)
        code = (
            "import base64, gzip, os\n"
            f"_SRC = \"{b64gz(src)}\"\n"
            f"_P = os.path.join(r'{REMOTE_DIR}', {s!r})\n"
            "open(_P, 'w', encoding='utf-8').write("
            "gzip.decompress(base64.b64decode(_SRC)).decode('utf-8'))\n"
            "exec(compile(open(_P, encoding='utf-8').read(), _P, 'exec'), "
            "{'__name__': '__main__'})\n"
            "print('remote exec:', _P)\n"
        )
        print(f"[build] {s} ...")
        out = run(code)
        print("   ", out.splitlines()[-1] if out else out)

    # export GLB (all objects, materials baked)
    print("[export] GLB ...")
    out = run(
        "import os\n"
        f"p = r'{REMOTE_GLB}'\n"
        "bpy.ops.export_scene.gltf(\n"
        "    filepath=p, export_format='GLB', use_selection=False,\n"
        "    export_apply=True, export_yup=True, export_materials='EXPORT')\n"
        f"print('EXPORTED', os.path.getsize(p))\n"
    )
    print("   ", out)

    # fetch GLB back
    print("[fetch] GLB -> local ...")
    resp = bridge.send_to_blender("execute_code", {
        "code": (
            "import base64\n"
            f"data = open(r'{REMOTE_GLB}', 'rb').read()\n"
            "print('<<<B64>>>KEYSIZE:' + str(len(data)) + '<<<END>>>')\n"
            "print('<<<B64>>>' + base64.b64encode(data).decode() + '<<<END>>>')\n"
        )
    })
    result = resp.get("result", resp) if isinstance(resp, dict) else resp
    text = result.get("result", "") if isinstance(result, dict) else str(result)
    if "<<<B64>>>" not in text:
        print("取回失败:", text[:400])
        return 1
    payload = text.split("<<<B64>>>")[2].split("<<<END>>>")[0]
    blob = base64.b64decode(payload)
    os.makedirs(os.path.dirname(LOCAL_GLB), exist_ok=True)
    with open(LOCAL_GLB, "wb") as f:
        f.write(blob)
    print(f"    {LOCAL_GLB} ({len(blob)/1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
