# HANDOFF — 湖北大学 3D 建模项目交接（2026-12-09 更新）

> 新会话开场先读这份文档。完整长期笔记见父工作区 `../.workbuddy/memory/MEMORY.md`（2026-12-10 项目拆分后）。

## 项目目标

将**湖北大学整个校区**做低精度 3D 建模，学习并复用 wuli-3D 项目（武汉理工南湖校区）的架构方法。

## 核心工艺流程（六步管线，用户明确指定以此为准）

1. **① GeoJSON 数据层**：OSM 导出建筑轮廓 / 道路中心线 / 绿地面 / POI 点，WGS-84 经纬度
2. **② 坐标转换**：经纬度 → 局部米制坐标，原点=校区几何中心，X 向东 Y 向北 Z 向上，单位米
3. **③ Blender bpy 挤出白膜**：楼挤出（层数×3.6m 估高，每栋独立 object）、路偏移成带、绿地贴地、球场按 sport 标签画标线
4. **④ 精模替换（可选）**：重点楼整体替换或就地加工，handled_ids 防重复建模
5. **⑤ 导出 GLB**：材质命名沿用白膜约定（`MapMat_*`），这是 Blender→网页的契约
6. **⑥ Three.js Web Viewer**：GLTFLoader 加载 → 按材质名叠加 canvas 程序化贴图 → 光照预设

配套原则：补数据（换区域先查 OSM 建筑轮廓完备度，缺面需 QGIS 对照卫星图手描 footprint）；迭代闭环（③→⑥ 反复转：生成→渲染→截图对比→改参数）。

## 进度总览

| 步骤 | 状态 | 产物 |
|---|---|---|
| ① 数据层 | ✅ | `hubei_university_osm/`（94 栋 + 110 路 + 55 面 + 17 POI + 21 缺面清单） |
| ② 坐标转换 | ✅ | `campus_data/hubei_university_campus.json` + `shots/campus_projection_check.png` |
| ③ bpy 白膜 | ✅ | 272 对象（94 楼 / 110 路 / 35 绿地 / 7 球场 / 21 标记），构建 0.8 s |
| ④ 精模替换 | 🟡 进行中 | 主校门（77）+ 行政楼（20）+ 一号/二号教学楼（共用 `build_teaching_twin()`，逐边立面）；待做：图书馆、体育馆 |
| ⑤ 导出 GLB | ✅ | `models/hubei_campus_base.glb`（0.36 MB，269 mesh / 19 材质） |
| ⑥ Three.js Viewer | ✅ | `web_viewer/`（材质程序化着色器、三种光照、图例与开关） |

## ⑥ Web Viewer 跑法

```bash
cd web_viewer && python -m http.server 8123 --bind 127.0.0.1
# 打开 http://127.0.0.1:8123/ ，加 #night / #dusk 直接进夜景或黄昏
```

- 纯静态，无构建步骤：`vendor/` 里是 three 0.172 的 `three.module.js` + `jsm/loaders|controls|utils`，靠 importmap 解析 `three`。
- 材质增强在**运行时**：`src/materials.js` 给 `MapMat_*` 注入 fragment shader，用世界坐标+法线生成楼板线/窗格/随机亮灯，**不依赖 UV**（白膜是曲线 extrude 出来的，UV 不可靠）。
- 三种光照预设 `day / dusk / night` 在 `src/main.js` 的 `PRESETS`；夜景靠 `uNight` 抬自发光。
- **建筑名称标注**：`web_viewer/models/campus_labels.json`（从 ② 的数据集导出，94 栋：87 具名 / 7 未命名），viewer 用 CSS2D 标签显示「名称 + 层数」，只显示距注视点 260m 内的 42 个；**点击任意楼栋**弹「名称 · 层数 · 高度」。右下「名称」按钮可开关。
- `#gate` 校门机位；`#gateplan` = 校门 + **准正交俯视**（相机 1500m 高、fov 9°，并临时关雾）。透视视角下平行线会向不同灭点收敛，看"平不平行"要用俯视模式。
- 底盘在 ③ 里做成了 16m 厚的沙盘台座，取景时跳过 `MapMat_GroundBase` 只按建筑算包围盒，否则镜头会被推到很远。
- 无头验证：`msedge --headless=new --enable-unsafe-swiftshader --screenshot=... http://127.0.0.1:8123/#night`，可直接出图核对。

## 精模做法（④，以主校门为例）

- 在 `build_campus_blender.py` 加 `build_xxx()`，builder 末尾调用，返回 `handled_ids` 并删除同名占位标记（防重复建模）。
- **局部坐标系建模**：`add_local_box(name, origin, ang, lx, ly, lz, sx, sy, sz, mat, col)`，lx 沿墙 / ly 朝外 / lz 高度，最后统一旋转。
- **朝向靠数据定**：`local_grid_axis()` 取 130m 内建筑轮廓主边的加权圆均值（模 180°的双角平均）得本地网格轴向，再用「背离校区质心」定朝里朝外。别用最近道路线段（交汇点会翻 90°）或最近建筑（未必在门后）。
- **立体汉字**：`add_text_sign()` 曲线文字→mesh，字体 `C://Windows//Fonts//simhei.ttf`；面向 +Y 时要 `scale.x=-1` 否则镜像。
- 门体参数落在远端 `D://hubei_campus//gate_spec.json`，`scripts/_render_gate.py` 读它取机位，可反复"改-渲-比"。
- **重复构件合批**：`batched_boxes(name, origin, ang, specs, mat, col)`，把几百个窗套盒/楼层线塞进一个 mesh（行政楼 20 个对象完成整面肌理）。
- **尺寸从轮廓量**：在建筑局部坐标系里投影 `outer_ring_xy` 取 min/max，得到真实长宽，别手填。
- 立面对比用 `scripts/_render_admin_elev.py`（正交、临时隐藏校门）；机位 `#admin`。

## 远端 Blender 驱动（已打通，最重要基建）

本机无 Blender，Blender **5.2.3 LTS 跑在 192.168.0.111**（曾用 .106/.108/.109），装的是增强版 BlenderMCP 插件，裸 TCP `:9876`。

> 2026-12-10：本项目已从父工作区拆出为独立 git 仓库（`blender建模/hubei_campus/`）。
> 桥接工具在父工作区 `../tools/`，与 20 层建筑项目共用。

```bash
python ../tools/blender_exec.py scripts/xxx.py              # 发脚本执行
python ../tools/remote_build.py                             # 重建白膜（推送数据+脚本+截图）
python ../tools/remote_file.py get D:/hubei_campus/x.glb models/x.glb   # 取回文件
python ../tools/remote_file.py shot D:/hubei_campus/s.png shots/s.png   # 截图并取回
```

产物目录在远端 `D:\hubei_campus\`（614 GB 空闲）。

**四个坑**（详见 MEMORY.md）：
1. Blender 回包**不带结尾换行符** —— 收包按「json 能否解析成功」判断，等 `\n` 会永久挂起。
2. 插件**单连接串行** —— 并发会互堵，桥接已加全局锁。
3. `get_viewport_screenshot` 必须传 `filepath`；`get_object_info` 参数名是 `name`。
4. 视口截图先设 `space.clip_end`（默认 1000m 会裁光 1km 校区）并**取消全选**。

## 关键脚本

| 文件 | 作用 |
|---|---|
| `scripts/build_campus_dataset.py` | ② GeoJSON → 局部米制 json（零依赖，含层数估算与俯视校验图） |
| `scripts/build_campus_blender.py` | ③ 白膜构建（材质 `MapMat_*`、分类集合、光照相机、存 blend + 导 GLB） |
| `../tools/blender_mcp_bridge.py` | MCP stdio ↔ TCP 桥接 |
| `../tools/remote_build.py` / `blender_exec.py` / `remote_file.py` | 远端执行 / 推文件 / 取文件与截图 |
| `hubei_university_osm/convert_nodes_to_geojson.py` | 节点类要素转 GeoJSON（修 POI 坐标 null 的 bug） |

## 数据现状与已知缺口

- 校区 51.38 万 m²，外包 934×1080 m，原点 (114.3292129, 30.5798851)，kx=95837.3 / ky=111319.5 m/deg。
- OSM 全无 `building:levels`，层数靠「名称关键词 → building 标签 → 占地面积」估，结果写在 json 的 `floors`/`height_m`，可直接改。
- **21 个「有 POI 点无建筑轮廓」**（真楼约 9~10 栋：新闻传播学院、文学院、历史文化学院、外国语学院、物理与电子技术学院等）仍需 QGIS 手描 footprint。
- OSM 无水系、无单株树、无围墙；无高程（地势平坦可忽略）。

## 渲染备忘

EEVEE + `Standard` 色调映射（**别用 AgX，白膜会发灰**）+ 太阳 3.4 / 环境光 0.45 + 地面色压到 0.52，才有建筑与地面的对比。成品图 `shots/blender_aerial.png`。

## 下一步（按顺序）

1. **④ 精模**：主校门、行政楼已完成，可作为模板抄（见下「精模做法」）。下一个：图书馆、体育馆。
   - 一号/二号教学楼是一对，共用 `build_teaching_twin(dataset, mats, col, name, tag)`：异形轮廓**逐边**做立面，正面按「临街」判定（不是朝校门）。参数分别在 `teach1_spec.json` / `teach2_spec.json`，机位 `#teach1` / `#teach2`；改进一处即两栋同步。
   - 校门位置：**门心吸附到穿门道路中线**（用户选择位置优先），门心 (-293.6, 168.3)，相对行政楼中心沿墙轴偏 15m。先前候选：楼中心对齐 (-282.2, 178.2)。对齐目标原本 = **行政楼（9F, 35.1m）**：门轴取该楼长轴（49°），沿墙轴平移 26.6m 使门中线穿过楼中心，门心 (-282.2, 178.2)，门前广场 63m。参数见 `gate_spec.json`。
2. **补数据**：21 个缺面 POI 用 QGIS 对照卫星图描 footprint，重跑 ②③ 后 GLB 一并更新。
3. **插件区（OSM 没有的东西）**：行道树（程序化撒点，固定种子）、路灯、校门牌坊、围墙；水系需另找数据源。
4. **细节打磨**：道路可加中心线/斑马线着色器；屋顶加女儿墙；重要建筑加名称浮标（CSS2DRenderer）。

## 参考项目

`../wuli-3D/`（武汉理工南湖校区，main 分支，99 栋建筑）。关键脚本：`blender_scripts/build_from_map.py`（纯白膜）、`geometry_utils.py`（bmesh 工具集）、`web_viewer/src/main.js` + `textures.js`。
