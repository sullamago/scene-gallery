# -*- coding: utf-8 -*-
"""
生成可部署的静态站点产物（缓存失效第一层）。

用法：python build.py
产出：dist/（平铺站点目录）与 ../smart-site-dashboard-deploy.zip

原理：给每个 css/js/jpg/png/mp4 的引用加 ?v=<内容 MD5 前 8 位>。
浏览器缓存键包含查询串，文件内容一变 URL 就变，刷新时必然回源取新文件，
因此同名覆盖的 thumb-resv.jpg / app.js 不会再显示旧副本。

入口 index.html 保持原名，需服务器配 Cache-Control: no-store
（见 nginx.conf.example），否则旧 HTML 里的旧 ?v= 清单仍会被缓存命中。

源码目录保持不变，只在 dist/ 里改写引用，本地可直接打开 index.html 调试。
"""
from __future__ import annotations

import hashlib
import re
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / 'dist'
ZIP = ROOT.parent / 'smart-site-dashboard-deploy.zip'
TS = (2026, 11, 12, 12, 5, 0)          # 固定时间戳，保证 zip 可复现

TEXT_FILES = [
    'index.html', 'css/style.css',
    'js/sim.js', 'js/charts.js', 'js/pano.js', 'js/immersive.js', 'js/intro.js', 'js/app.js',
]
EXTRA_FILES = ['nginx.conf.example']
REF_FILES = {'index.html', 'css/style.css', 'js/app.js'}
ASSET_EXTS = ('.jpg', '.png', '.mp4')


def md5_8(path: Path) -> str:
    return hashlib.md5(path.read_bytes()).hexdigest()[:8]


def main() -> None:
    assets = sorted(p for p in (ROOT / 'assets').iterdir()
                    if p.suffix.lower() in ASSET_EXTS)
    versioned = {
        p.relative_to(ROOT).as_posix(): md5_8(p)
        for p in [ROOT / 'css/style.css', *sorted((ROOT / 'js').glob('*.js')), *assets]
    }

    def add_versions(text: str) -> str:
        for rel, ver in versioned.items():
            # 同时覆盖 assets/x.jpg 与 CSS 里的 ../assets/x.jpg
            for candidate in (rel, '../' + rel):
                text = re.sub(re.escape(candidate) + r'(?=["\')])',
                              candidate + '?v=' + ver, text)
        return text

    if DIST.exists():
        shutil.rmtree(DIST)
    for sub in ('css', 'js', 'assets'):
        (DIST / sub).mkdir(parents=True)

    entries = TEXT_FILES + EXTRA_FILES + ['assets/' + p.name for p in assets]
    for rel in TEXT_FILES + EXTRA_FILES:
        text = (ROOT / rel).read_text(encoding='utf-8')
        if rel in REF_FILES:
            text = add_versions(text)
        with open(DIST / rel, 'w', encoding='utf-8', newline='\n') as f:
            f.write(text)

    for p in assets:
        shutil.copy2(p, DIST / 'assets' / p.name)

    with zipfile.ZipFile(ZIP, 'w') as z:
        for rel in entries:
            rel_lower = rel.lower()
            info = zipfile.ZipInfo(rel, date_time=TS)
            info.external_attr = 0o644 << 16
            info.compress_type = (zipfile.ZIP_STORED if rel_lower.endswith(ASSET_EXTS)
                                  else zipfile.ZIP_DEFLATED)
            z.writestr(info, (DIST / rel).read_bytes())

    build_id = hashlib.md5('|'.join(
        f'{k}:{v}' for k, v in sorted(versioned.items())).encode()).hexdigest()[:8]
    tagged = sum((DIST / rel).read_text(encoding='utf-8').count('?v=')
                 for rel in REF_FILES)
    print('build id       :', build_id)
    print('versioned refs :', tagged)
    print('dist entries   :', len(entries))
    print('zip            :', ZIP.name, ZIP.stat().st_size, 'bytes')
    print('sha256         :', hashlib.sha256(ZIP.read_bytes()).hexdigest())
    print('')
    print('部署前请确认服务器对 index.html 返回 Cache-Control: no-store；')
    print('配置示例见 dist/nginx.conf.example。')


if __name__ == '__main__':
    main()
