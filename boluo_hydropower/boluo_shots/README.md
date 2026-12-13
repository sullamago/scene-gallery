# boluo_shots —— 本地产物目录（不入库）

这里全是渲染与校验截图，以及 WorkBuddy 的 `.miora` 画布标记，**不纳入版本控制**
（规则见仓库根 `.gitignore`）。当前约 45 张图 / 37 MB。

## 为什么不入库

每轮回重建、调参都会产出新图，历史价值低，却会让仓库迅速膨胀（单张 1–2 MB）。
截图属于"过程证据"，需要时现场重跑即可，不需要版本历史。

## 怎么重新生成

| 产物 | 命令 |
|---|---|
| 山体阴影校验图 `dem_check.png` | `python scripts/build_boluo_dataset.py` |
| Blender 渲染 `terrain_white_model.png` | `python tools/remote_boluo.py` |
| 网页验收截图 | `node tools/shot.mjs <url> <out.png> <wait_ms>` |

## 命名习惯

- `v_*`：网页验收图（`v_hero6` / `v_dam9` / `v_night9`）
- `dem_check`：DEM 山体阴影，看条带与空洞
- `channel_compare`：OSM 中心线 vs 吸附谷底的对比图
- 其余多为调参过程的中间图，可随时删除

## 需要入库的东西放哪

- 交互页面 → `../maps/`（如 `boluo_dam_location.html`）
- 文档 → `../docs/`
- 模型 → `../models/`
