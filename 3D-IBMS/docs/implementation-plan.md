# 实施计划：20 层毛坯建筑 CAD 图生成

> 输入：docs/design-doc.md（已签字）| 分支：feature/cad-generation | 日期：2026-12-04

## 常量（scripts/generate_cad.py 顶部，所有任务共用）

```python
MM = 1000
GRID_X = [0, 6000, 12000, 18000, 24000, 30000]   # 6 条轴线
GRID_Y = [0, 6000, 12000, 18000]                  # 4 条轴线
FLOOR_H = 3600
TOTAL_FLOORS = 20
COL_SIZE = 600
EXT_WALL_T = 200
INT_WALL_T = 100
CORE_X = (12000, 18000)
CORE_Y = (6000, 12000)
LAYERS = {
    "AXIS": 8, "COLUMN": 1, "BEAM": 5, "WALL_EXT": 7,
    "WALL_INT": 3, "CORE": 6, "STAIR": 4, "DIM": 2,
    "TEXT": 7, "TITLE": 7,
}
```

---

### 任务 1：RED — 写失败测试
- 文件：`tests/test_generate_cad.py`
- 测试清单（全部引用尚未存在的 `scripts/generate_cad.py`，应报 ImportError = RED）：
  - `test_layers_complete`：doc 图层包含全部 10 个 LAYERS
  - `test_axis_count`：draw_axes 后 AXIS 图层实体数 = 10（6 X + 4 Y）
  - `test_column_count`：draw_columns 后 COLUMN 图层实体数 = 24
  - `test_core_bounds`：draw_core 的实体坐标落在 CORE_X/CORE_Y 内
  - `test_zone_int_wall_diff`：三个分区 draw_int_walls 的实体数两两不同
  - `test_dxf_roundtrip`：生成的 5 个 DXF 能被 ezdxf.readfile() 载入
  - `test_elevation_floors`：立面图 TEXT 图层含 "20F" 标识
- 验证：`python -m pytest tests/ -q` 应失败（RED）

### 任务 2：GREEN — 骨架 + 轴网 + 柱
- 文件：`scripts/generate_cad.py`
- 实现：常量、`setup_layers()`、`draw_axes(msp)`（LINE + 轴号 TEXT）、`draw_columns(msp)`（SOLID/闭合 LWPOLYLINE 600×600）
- 验证：`test_layers_complete`、`test_axis_count`、`test_column_count` 通过

### 任务 3：GREEN — 核心筒
- 文件：`scripts/generate_cad.py`
- `draw_core(msp)`：6×6m 外框墙（CORE 图层，双线 200mm）、2 个电梯井（2.4×2.2m）、楼梯间（2.6×5.2m）+ 踏步线（STAIR 图层）
- 验证：`test_core_bounds` 通过

### 任务 4：GREEN — 外墙 + 内隔墙（分区差异）
- 文件：`scripts/generate_cad.py`
- `draw_ext_walls(msp)`：外围双线 200mm
- `draw_int_walls(msp, zone)`：
  - `lobby`：仅核心筒外围服务隔墙（2 段）
  - `A`：X 每 6m 一道分隔 + 走道两侧（约 12 段）
  - `B`：X 每 9m 一道分隔 + 走道两侧（约 8 段）
- 验证：`test_zone_int_wall_diff` 通过

### 任务 5：GREEN — 梁 + 标注 + 文字
- 文件：`scripts/generate_cad.py`
- `draw_beams(msp)`：沿轴线 250×500 双线
- `draw_dimensions(msp)`：X/Y 总尺寸 + 轴距尺寸
- `draw_text(msp, zone)`：图名、楼层范围、层高、房间名
- 验证：无新测试失败

### 任务 6：GREEN — 平面图生成
- 文件：`scripts/generate_cad.py`
- `generate_plan(zone, path, floors_label)`：组装任务 2–5 函数，保存 DXF
- 生成 `01_lobby_L1-L3.dxf`、`02_typical_A_L4-L15.dxf`、`03_typical_B_L16-L20.dxf`
- 验证：3 个文件存在于 `cad/`

### 任务 7：GREEN — 立面 + 剖面
- 文件：`scripts/generate_cad.py`
- `generate_elevation(path)`：20 层 Line，层高标注，三个分区色块/文字，TEXT 含 "20F"
- `generate_section(path)`：核心筒贯通、楼板线、分区标高
- 验证：`test_elevation_floors` 通过

### 任务 8：GREEN — README + 主入口
- 文件：`scripts/generate_cad.py`、`cad/README.md`
- `main()`：调用全部生成函数
- README 含参数表、图层表、打开方式
- 验证：`python scripts/generate_cad.py` 无异常

### 任务 9：全量验证
- 命令：`python -m pytest tests/ -q`
- 验证：8 个测试全绿；5 个 DXF 重新载入无错；`git status` 干净（仅新增文件）
