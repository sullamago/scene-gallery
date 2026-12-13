#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""把波罗地形数据集 + 构建脚本推到远端 Blender（192.168.0.109:9876）执行，取回截图。

用法：
  python tools/remote_boluo.py            # 构建 + 渲染 + 取回截图
  python tools/remote_boluo.py --no-render
  python tools/remote_boluo.py --no-clear # 保留现有场景（调试）
"""
from __future__ import annotations

import base64
import gzip
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import blender_mcp_bridge as bridge  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATASET = os.path.join(ROOT, "boluo_data", "boluo_terrain.json")
BUILDER = os.path.join(ROOT, "scripts", "build_boluo_blender.py")
REMOTE_DIR = r"D:\boluo"
SHOT = os.path.join(ROOT, "boluo_shots", "terrain_white_model.png")


def b64gz(path: str) -> str:
    with open(path, "rb") as f:
        return base64.b64encode(gzip.compress(f.read(), 9)).decode("ascii")


def main(argv: list[str]) -> int:
    render = "--no-render" not in argv
    clear = "--no-clear" not in argv

    code = f'''
import base64, gzip, os
_DATA = "{b64gz(DATASET)}"
_SRC = "{b64gz(BUILDER)}"
OUT = r"{REMOTE_DIR}"
os.makedirs(OUT, exist_ok=True)
data_path = os.path.join(OUT, "boluo_terrain.json")
src_path = os.path.join(OUT, "build_boluo_blender.py")
with open(data_path, "wb") as f:
    f.write(gzip.decompress(base64.b64decode(_DATA)))
src = gzip.decompress(base64.b64decode(_SRC)).decode("utf-8")
with open(src_path, "w", encoding="utf-8") as f:
    f.write(src)
print("[remote] files ready", OUT)

os.environ["BOLUO_DATASET"] = data_path
os.environ["BOLUO_OUT"] = OUT
os.environ["BOLUO_FORCE_CLEAR"] = "{"1" if clear else "0"}"
os.environ["BOLUO_RENDER"] = "{"1" if render else "0"}"

g = {{"__name__": "__main__", "__file__": src_path}}
exec(compile(src, src_path, "exec"), g)
'''

    print("[1/3] 推送数据与脚本并执行构建 ...")
    resp = bridge.send_to_blender("execute_code", {"code": code})
    if isinstance(resp, dict) and resp.get("status") == "error":
        print("Blender 报错:", resp.get("message"))
        return 1
    result = resp.get("result", resp)
    text = result.get("result", "") if isinstance(result, dict) else str(result)
    print(text)

    print("[2/3] 场景核对 ...")
    info = bridge.send_to_blender("get_scene_info", {})
    r = info.get("result", {}) if isinstance(info, dict) else {}
    print(f"      objects {r.get('object_count')} / materials {r.get('materials_count')}")

    print("[3/3] 取回渲染图 ...")
    remote_png = REMOTE_DIR + r"\shot.png"
    fetch = (
        "import base64, os\n"
        f"p = r'{remote_png}'\n"
        "print('KEYSIZE:' + str(os.path.getsize(p)))\n"
        "print('<<<B64>>>' + base64.b64encode(open(p,'rb').read()).decode() + '<<<END>>>')\n"
    )
    fr = bridge.send_to_blender("execute_code", {"code": fetch})
    frs = fr.get("result", fr) if isinstance(fr, dict) else fr
    ftxt = frs.get("result", "") if isinstance(frs, dict) else str(frs)
    if "<<<B64>>>" in ftxt:
        payload = ftxt.split("<<<B64>>>")[1].split("<<<END>>>")[0]
        blob = base64.b64decode(payload)
        os.makedirs(os.path.dirname(SHOT), exist_ok=True)
        with open(SHOT, "wb") as f:
            f.write(blob)
        print(f"      {SHOT} ({len(blob)//1024} KB)")
    else:
        print("      取回失败:", ftxt[:300])
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
