# shots —— 过程截图（不入库）

湖北大学校区项目的校验与渲染截图：坐标投影校验、各楼立面、网页端截图等。
**不纳入版本控制**（规则见仓库根 `.gitignore`）。

## 为什么可以不入库

这些文件没有被任何代码**读取**，只有脚本往里**写**：

```
scripts/build_campus_dataset.py  →  shots/campus_projection_check.png
```

其余立面图、网页截图由 Blender 渲染与浏览器截图产生，随时可重做。

## 怎么重新生成

| 产物 | 方式 |
|---|---|
| `campus_projection_check.png` | `python scripts/build_campus_dataset.py` |
| `admin_* / teach*_* / gate_*` 立面与鸟瞰 | Blender 渲染对应机位（参数在各 build 脚本里） |
| `*_web.png` | 网页 viewer 截图 |

## 注意

网页端实际使用的地图/贴图在 `../web_viewer/` 里，不在这个目录，
所以本目录退出跟踪不影响页面加载。
