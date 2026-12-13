#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""BlenderMCP stdio <-> TCP 桥接（MCP stdio server）

把「经典 TCP 版 BlenderMCP」（ahujasid/blender-mcp 的 Blender 侧插件，监听 host:9876，
裸 TCP + 每行一个 JSON）包装成标准 MCP stdio server，供 WorkBuddy 等 MCP 客户端使用。

    MCP 客户端 --(stdio JSON-RPC 2.0)--> 本桥 --(TCP {"type":..,"params":..}\\n)--> Blender

要点（踩过的坑）：
  1. Blender 侧插件是**单连接串行**的，并发开两个 socket 会互相堵死 -> 本桥用全局锁排队。
  2. Node 版实现在本机实测：TCP 连得上、字节也发出去了，但 Blender 不给 Node 连接回包
     （同一时刻 Python 连接秒回），因此改用 Python 阻塞 socket。

环境变量：
  BLENDER_MCP_HOST        默认 192.168.0.109（2026-12-13 由 .108 迁移）
  BLENDER_MCP_PORT        默认 9876
  BLENDER_MCP_TIMEOUT_MS  默认 180000
"""
from __future__ import annotations

import json
import os
import socket
import sys
import threading

HOST = os.environ.get("BLENDER_MCP_HOST", "192.168.0.109")
PORT = int(os.environ.get("BLENDER_MCP_PORT", "9876"))
TIMEOUT_S = int(os.environ.get("BLENDER_MCP_TIMEOUT_MS", "180000")) / 1000.0

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {"name": "blender-tcp-bridge", "version": "1.0.0"}

_lock = threading.Lock()

TOOLS = [
    {
        "name": "get_scene_info",
        "description": "获取当前 Blender 场景概况（对象数量、名称、类型、位置、材质数）。建模前先调它确认场景状态。",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
        "cmd": "get_scene_info",
    },
    {
        "name": "get_object_info",
        "description": "查询单个对象的详细信息（变换、尺寸、顶点数、材质、父子关系、修改器）。参数名是 name。",
        "inputSchema": {
            "type": "object",
            "properties": {"name": {"type": "string", "description": "对象名，如 Cube"}},
            "required": ["name"],
            "additionalProperties": False,
        },
        "cmd": "get_object_info",
    },
    {
        "name": "list_scene_items",
        "description": "按名称关键词列出场景内的对象/数据块（query 为空则列出前 limit 个），用于批量核对建模结果。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "名称关键词，可空", "default": ""},
                "limit": {"type": "integer", "description": "返回条数上限，默认 30", "default": 30},
            },
            "additionalProperties": False,
        },
        "cmd": "list_scene_items",
    },
    {
        "name": "export_scene",
        "description": "把场景导出为 glb/gltf/fbx/obj 等（路径是 Blender 所在机器上的路径）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "filepath": {"type": "string", "description": "目标文件绝对路径"},
                "format": {"type": "string", "description": "glb / gltf / fbx / obj / stl，默认 glb", "default": "glb"},
                "selection_only": {"type": "boolean", "description": "只导出选中对象", "default": False},
                "apply_modifiers": {"type": "boolean", "description": "应用修改器", "default": True},
            },
            "required": ["filepath"],
            "additionalProperties": False,
        },
        "cmd": "export_scene",
    },
    {
        "name": "get_viewport_screenshot",
        "description": "截取当前视口画面（PNG，以 image 内容块返回）。用于「改-截-看」迭代验证建模结果。",
        "inputSchema": {
            "type": "object",
            "properties": {
            "max_size": {"type": "integer", "description": "截图最长边像素，默认 800", "default": 800},
            "filepath": {"type": "string", "description": "Blender 所在机器上的保存路径（必填，如 D:/hubei_campus/shot.png）"},
        },
        "required": ["filepath"],
            "additionalProperties": False,
        },
        "cmd": "get_viewport_screenshot",
    },
    {
        "name": "execute_blender_code",
        "description": (
            "在 Blender 中以 bpy 执行 Python 代码并返回 stdout。核心工具：清场景、导入数据、"
            "挤出白膜、导出 GLB 都靠它。代码在 Blender 主线程同步执行，长任务会阻塞界面。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {"code": {"type": "string", "description": "要执行的 Python 代码（可用 import bpy）"}},
            "required": ["code"],
            "additionalProperties": False,
        },
        "cmd": "execute_code",
    },
]


def send_to_blender(cmd_type: str, params: dict) -> dict:
    """单次 TCP 交互：发一行 JSON，收一条 JSON。调用方需持有 _lock。

    注意：Blender 侧回包**不带结尾换行符**（实测 305 字节，尾部是 '}}'），
    所以不能等 '\\n'，只能用「能否 json 解析成功」判断收完。
    """
    payload = json.dumps({"type": cmd_type, "params": params or {}}, ensure_ascii=False) + "\n"
    with socket.create_connection((HOST, PORT), timeout=TIMEOUT_S) as sock:
        sock.settimeout(TIMEOUT_S)
        sock.sendall(payload.encode("utf-8"))
        buf = b""
        while True:
            chunk = sock.recv(65536)
            if not chunk:
                break
            buf += chunk
            try:
                return json.loads(buf.decode("utf-8"))
            except (json.JSONDecodeError, UnicodeDecodeError):
                continue
    text = buf.decode("utf-8", "replace").strip()
    if not text:
        raise RuntimeError("Blender 未返回任何数据（连接被关闭）")
    return json.loads(text)


def text_result(text: str, is_error: bool = False) -> dict:
    return {"content": [{"type": "text", "text": str(text)}], **({"isError": True} if is_error else {})}


def call_tool(name: str, args: dict) -> dict:
    tool = next((t for t in TOOLS if t["name"] == name), None)
    if tool is None:
        return text_result(f"未知工具: {name}", True)
    try:
        with _lock:
            resp = send_to_blender(tool["cmd"], args)
    except Exception as e:  # noqa: BLE001
        return text_result(
            f"无法连接 Blender ({HOST}:{PORT})：{type(e).__name__}: {e}\n"
            "请确认 Blender 已启动，且侧边栏 BlenderMCP 面板的 MCP Server 处于 Started。",
            True,
        )

    if isinstance(resp, dict) and resp.get("status") == "error":
        return text_result(resp.get("message", "Blender 返回错误"), True)
    result = resp.get("result", resp) if isinstance(resp, dict) else resp

    if name == "get_viewport_screenshot" and isinstance(result, dict) and result.get("base64"):
        return {
            "content": [
                {"type": "image", "data": result["base64"], "mimeType": "image/png"},
                {"type": "text", "text": f"视口截图 {result.get('width', '?')}x{result.get('height', '?')}"},
            ]
        }
    if isinstance(result, str):
        return text_result(result)
    return text_result(json.dumps(result, ensure_ascii=False, indent=2))


def write_msg(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def handle(msg: dict) -> None:
    mid = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}

    if method == "initialize":
        write_msg({"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": params.get("protocolVersion") or PROTOCOL_VERSION,
            "capabilities": {"tools": {}},
            "serverInfo": SERVER_INFO,
        }})
    elif method in ("notifications/initialized", "initialized"):
        return
    elif method == "ping":
        write_msg({"jsonrpc": "2.0", "id": mid, "result": {}})
    elif method == "tools/list":
        write_msg({"jsonrpc": "2.0", "id": mid, "result": {
            "tools": [{"name": t["name"], "description": t["description"], "inputSchema": t["inputSchema"]} for t in TOOLS],
        }})
    elif method == "tools/call":
        res = call_tool(params.get("name"), params.get("arguments") or {})
        write_msg({"jsonrpc": "2.0", "id": mid, "result": res})
    elif method == "resources/list":
        write_msg({"jsonrpc": "2.0", "id": mid, "result": {"resources": []}})
    elif method == "prompts/list":
        write_msg({"jsonrpc": "2.0", "id": mid, "result": {"prompts": []}})
    elif mid is not None:
        write_msg({"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"未实现的方法: {method}"}})


def main() -> int:
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            continue
        try:
            handle(msg)
        except Exception as e:  # noqa: BLE001
            if isinstance(msg, dict) and msg.get("id") is not None:
                write_msg({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32603, "message": str(e)}})
    return 0


if __name__ == "__main__":
    sys.exit(main())
