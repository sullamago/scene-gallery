#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""波罗山体绿化：把本地 Poly Haven 素材推到远端 Blender，执行绿化脚本，取回渲染图/GLB。

远端目录：D:\\boluo\\polyhaven\\{textures,models,hdris}
用法：
  python tools/remote_green.py push      # 推送素材（幂等，按大小跳过）
  python tools/remote_green.py green     # 执行绿化脚本 + 渲染 + 取回 GLB/截图
  python tools/remote_green.py shot      # 只取回当前视口截图
  python tools/remote_green.py ping      # 检查 MCP + 远端目录
"""
from __future__ import annotations

import base64
import gzip
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import blender_mcp_bridge as bridge  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "polyhaven_research", "assets")
GREEN_SCRIPT = os.path.join(ROOT, "scripts", "green_boluo_blender.py")
REMOTE_ASSETS = r"D:\boluo\polyhaven"
REMOTE_SCRIPT = r"D:\boluo\green_boluo_blender.py"
SHOT_LOCAL = os.path.join(ROOT, "boluo_shots", "green_model.png")
GLB_LOCAL = os.path.join(ROOT, "models", "boluo_terrain_green.glb")

CHUNK = 128 * 1024  # 每块原始字节

REMOTE_DL = r"D:\boluo\polyhaven_dl"
RESEARCH_DIR = os.path.join(ROOT, "polyhaven_research")
MANIFEST = ["download_assets.py"] + [f for f in os.listdir(RESEARCH_DIR) if f.startswith("files_") and f.endswith(".json")]


def exec_code(code: str, timeout_s: float | None = None) -> str:
    old = bridge.TIMEOUT_S
    if timeout_s:
        bridge.TIMEOUT_S = timeout_s
    try:
        resp = bridge.send_to_blender("execute_code", {"code": code})
        result = resp.get("result", resp) if isinstance(resp, dict) else resp
        if isinstance(result, dict) and result.get("status") == "error":
            raise RuntimeError(result.get("message"))
        return result.get("result", "") if isinstance(result, dict) else str(result)
    finally:
        bridge.TIMEOUT_S = old


def push_file(local: str, remote: str) -> None:
    """分块 gzip+base64 推单个文件（幂等：远端已存在且大小一致则跳过）。"""
    size = os.path.getsize(local)
    check = (
        "import os\n"
        f"p=r'{remote}'\n"
        f"print('SIZE:' + (str(os.path.getsize(p)) if os.path.isfile(p) else '-1'))\n"
    )
    out = exec_code(check)
    if f"SIZE:{size}" in out:
        print(f"  [skip] {os.path.relpath(local, ASSETS)}")
        return
    raw = open(local, "rb").read()
    init = (
        "import os\n"
        f"os.makedirs(os.path.dirname(r'{remote}'), exist_ok=True)\n"
        f"open(r'{remote}', 'wb').close()\n"
    )
    exec_code(init)
    # 每块独立 gzip 压缩，远端每块独立解压后追加，避免切断 gzip 流
    for i in range(0, len(raw), CHUNK):
        piece = base64.b64encode(gzip.compress(raw[i:i + CHUNK], 6)).decode("ascii")
        code = (
            "import base64, gzip\n"
            f"with open(r'{remote}', 'ab') as f:\n"
            f"    f.write(gzip.decompress(base64.b64decode('{piece}')))\n"
        )
        exec_code(code)
    print(f"  [ok]   {os.path.relpath(local, ASSETS)} ({size//1024} KB)")


def push_all() -> None:
    if not os.path.isdir(ASSETS):
        print("本地素材目录不存在:", ASSETS)
        return
    files = [os.path.join(r, f) for r, _, fs in os.walk(ASSETS) for f in fs]
    print(f"推送 {len(files)} 个素材文件到 {REMOTE_ASSETS} ...")
    for lp in files:
        rel = os.path.relpath(lp, ASSETS).replace("\\", "/")
        push_file(lp, REMOTE_ASSETS + "\\" + rel.replace("/", "\\"))
    # 绿化脚本本体
    push_file(GREEN_SCRIPT, REMOTE_SCRIPT)
    print("推送完成。")


def remote_download() -> None:
    """让远端 Blender 直接从 Poly Haven 下载素材（避开本地→远端逐块传输）。

    先把 download_assets.py 和 files_*.json 清单推到远端 D:\\boluo\\polyhaven_dl，
    再在远端执行：脚本会把素材下载到其同级的 assets/ 目录。
    """
    print(f"[1/3] 推送下载脚本 + {len(MANIFEST)} 个清单文件 ...")
    for name in MANIFEST:
        lp = os.path.join(RESEARCH_DIR, name)
        push_file(lp, REMOTE_DL + "\\" + name)

    print("[2/3] 检查远端网络（能否访问 api.polyhaven.com）...")
    net = exec_code(
        "import urllib.request\n"
        "req = urllib.request.Request('https://api.polyhaven.com/assets?t=hdris', "
        "headers={'User-Agent':'Mozilla/5.0'})\n"
        "try:\n"
        "    r = urllib.request.urlopen(req, timeout=15)\n"
        "    print('NET_OK', r.status)\n"
        "except Exception as e:\n"
        "    print('NET_FAIL', type(e).__name__, str(e)[:120])\n",
        timeout_s=30,
    )
    print("   " + net.strip())
    if "NET_OK" not in net:
        print("   远端无法联网，回退到本地推送方案：python tools/remote_green.py push")
        return

    print("[3/3] 远端执行下载（93MB，会持续几分钟）...")
    code = (
        "import os, sys\n"
        f"os.chdir(r'{REMOTE_DL}')\n"
        f"sys.path.insert(0, r'{REMOTE_DL}')\n"
        f"g = {{'__name__':'__main__','__file__':r'{REMOTE_DL}\\download_assets.py'}}\n"
        f"exec(compile(open(r'{REMOTE_DL}\\download_assets.py',encoding='utf-8').read(), "
        f"r'{REMOTE_DL}\\download_assets.py', 'exec'), g)\n"
    )
    out = exec_code(code, timeout_s=600)
    print(out[-2500:])
    # 远端下载脚本输出目录是 REMOTE_DL/assets；绿化脚本期望 D:\boluo\polyhaven\assets
    print("[done] 远端素材目录: " + REMOTE_DL + "\\assets")


def download_extra() -> None:
    """推送新增素材清单+脚本，让远端带 UA 下载（黄昏 HDRI + 岩石模型）。"""
    print("推送下载清单 + 脚本 ...")
    push_file(os.path.join(RESEARCH_DIR, "extra_manifest.json"), REMOTE_DL + "\\extra_manifest.json")
    push_file(os.path.join(RESEARCH_DIR, "download_extra.py"), REMOTE_DL + "\\download_extra.py")
    print("远端执行下载 ...")
    code = (
        "import os, sys\n"
        f"os.chdir(r'{REMOTE_DL}')\n"
        f"sys.path.insert(0, r'{REMOTE_DL}')\n"
        f"g = {{'__name__':'__main__','__file__':r'{REMOTE_DL}\\download_extra.py'}}\n"
        f"exec(compile(open(r'{REMOTE_DL}\\download_extra.py',encoding='utf-8').read(), "
        f"r'{REMOTE_DL}\\download_extra.py', 'exec'), g)\n"
    )
    print(exec_code(code, timeout_s=400)[-2000:])


def green(cam: str = "") -> None:
    print("[0/4] 推送绿化脚本 ...")
    push_file(GREEN_SCRIPT, REMOTE_SCRIPT)
    print("[1/4] 执行绿化脚本（材质/地被/HDRI/渲染/存盘）...")
    cam_line = f"os.environ['BOLUO_CAM'] = '{cam}'\n" if cam else ""
    code = (
        "import os\n"
        + cam_line
        + f"g = {{'__name__':'__main__','__file__':r'{REMOTE_SCRIPT}'}}\n"
        f"exec(compile(open(r'{REMOTE_SCRIPT}',encoding='utf-8').read(), r'{REMOTE_SCRIPT}', 'exec'), g)\n"
    )
    print(exec_code(code, timeout_s=300)[:3000])

    print("[2/4] 独立调用导出 GLB（插件原生 export_scene，context 完整）...")
    old = bridge.TIMEOUT_S
    bridge.TIMEOUT_S = 300
    try:
        exp = bridge.send_to_blender("export_scene", {
            "filepath": r"D:\boluo\boluo_terrain_green.glb",
            "format": "glb",
            "selection_only": False,
            "apply_modifiers": True,
        })
        print("   export resp:", str(exp)[:300])
    finally:
        bridge.TIMEOUT_S = old

    print("[3/4] 取回 GLB ...")
    fetch_remote(r"D:\boluo\boluo_terrain_green.glb", GLB_LOCAL)

    print("[4/4] 取回渲染图 ...")
    fetch_remote(r"D:\boluo\green_shot.png", SHOT_LOCAL)
    # 多机位图（含开阔低机位 ground_a/b/c）
    for m in ["hero", "close", "dam", "valley", "ground_a", "ground_b", "ground_c"]:
        rp = rf"D:\boluo\green_shot_{m}.png"
        lp = os.path.join(ROOT, "boluo_shots", f"green_{m}.png")
        fetch_remote(rp, lp)


MARK_A, MARK_B = "<<<B64>>>", "<<<END>>>"


def fetch_remote(remote: str, local: str) -> None:
    code = (
        "import base64, os\n"
        f"p=r'{remote}'\n"
        "if not os.path.isfile(p):\n"
        "    print('MISSING')\n"
        "else:\n"
        "    d=open(p,'rb').read()\n"
        f"    print('{MARK_A}' + base64.b64encode(d).decode() + '{MARK_B}')\n"
    )
    out = exec_code(code)
    if MARK_A not in out or "MISSING" in out:
        print(f"  取回失败 {remote}:", out[:200])
        return
    payload = out.split(MARK_A)[1].split(MARK_B)[0]
    blob = base64.b64decode(payload)
    os.makedirs(os.path.dirname(os.path.abspath(local)) or ".", exist_ok=True)
    with open(local, "wb") as f:
        f.write(blob)
    print(f"  已取回 {local} ({len(blob)/1024/1024:.1f} MB)")


def shot() -> None:
    fetch_remote(r"D:\boluo\green_shot.png", SHOT_LOCAL)


REAL_SCRIPT = os.path.join(ROOT, "scripts", "real_scene_blender.py")
REAL_REMOTE = r"D:\boluo\real_scene_blender.py"


def real(cam: str = "") -> None:
    """真实感低机位场景（对照 kloppenheim_06）。"""
    print("[1/4] 推送真实感脚本 ...")
    push_file(REAL_SCRIPT, REAL_REMOTE)
    print("[2/4] 执行渲染 ...")
    cam_line = f"os.environ['BOLUO_CAM'] = '{cam}'\n" if cam else ""
    code = (
        "import os\n" + cam_line
        + f"g = {{'__name__':'__main__','__file__':r'{REAL_REMOTE}'}}\n"
        f"exec(compile(open(r'{REAL_REMOTE}',encoding='utf-8').read(), r'{REAL_REMOTE}', 'exec'), g)\n"
    )
    print(exec_code(code, timeout_s=400)[-2500:])
    print("[3/4] 导出 GLB ...")
    old = bridge.TIMEOUT_S; bridge.TIMEOUT_S = 300
    try:
        exp = bridge.send_to_blender("export_scene", {
            "filepath": r"D:\boluo\real_scene.glb", "format": "glb",
            "selection_only": False, "apply_modifiers": True,
        })
        print("   ", str(exp)[:200])
    finally:
        bridge.TIMEOUT_S = old
    print("[4/4] 取回渲染图 + GLB ...")
    for m in ["ground_a", "ground_b", "valley", "ridge"]:
        fetch_remote(rf"D:\boluo\real_{m}.png", os.path.join(ROOT, "boluo_shots", f"real_{m}.png"))
    fetch_remote(r"D:\boluo\real_scene.glb", os.path.join(ROOT, "models", "boluo_real_scene.glb"))


def ping() -> None:
    code = (
        "import os\n"
        f"print('ASSETS', os.path.isdir(r'{REMOTE_ASSETS}'))\n"
        "print('CWD', os.getcwd())\n"
    )
    out = exec_code(code)
    print("MCP OK\n" + out)
    print("本地素材:", len([f for r, _, fs in os.walk(ASSETS) for f in fs]) if os.path.isdir(ASSETS) else 0, "个文件")


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 1
    cmd = argv[0]
    if cmd == "push":
        push_all()
    elif cmd == "download":
        remote_download()
    elif cmd == "download_extra":
        download_extra()
    elif cmd == "green":
        green(argv[1] if len(argv) > 1 else "")
    elif cmd == "real":
        real(argv[1] if len(argv) > 1 else "")
    elif cmd == "shot":
        shot()
    elif cmd == "ping":
        ping()
    else:
        print(__doc__)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
