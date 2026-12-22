"""检查 Toy 专版构建产物，只在校验通过后写入发布包。"""

import io
import json
import re
import zipfile
from pathlib import Path


root = Path('dist-toy')
sdk = '//s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js'
limit = 50_000_000
# Toy JS SDK 2026-12-18 白名单，打包规范另行要求排除 .map。
allowed = set("""
html htm css js json wasm webmanifest txt data md csv tsv xml lrc ini pdf
png jpg jpeg gif svg webp avif ico woff2 woff ttf eot otf mp3 wav ogg m4a mp4 webm mov
atlas ani part nani unityweb pck sog bin dat glb hdr cconb skel dbbin resj resjson csf mix hva vxl
""".split())
files = sorted(p for p in root.rglob('*') if p.is_file() and p.name not in {'.DS_Store', '_headers'})
entry = root / 'index.html'
if not entry.exists() or sdk not in entry.read_text(encoding='utf-8'):
    raise SystemExit('缺少 Toy 入口或 SDK，请先执行 vite build --mode toy')
if entry.stat().st_size > 1_000_000:
    raise SystemExit('入口 index.html 超过 1 MB')
if len(files) > 10_000:
    raise SystemExit('有效文件超过 10,000 个')
if len(files) > 2_000:
    print('有效文件超过建议的 2,000 个')
total = sum(p.stat().st_size for p in files)
if total > limit:
    raise SystemExit('解压后总量超过 50 MB')

# 场景在运行时拼接这些资源地址，Vite 无法从静态导入检查。
for name in ('models/change4-lander.glb', 'models/tianwen1-orbiter.glb', 'textures/earth-bluemarble.jpg',
             'textures/earth-water.jpg', 'THIRD-PARTY-LICENSES.txt'):
    if (root / name) not in files:
        raise SystemExit(f'Toy 包缺少 {name}')

for path in files:
    if path.suffix[1:] not in allowed or {'.git', 'src', 'node_modules'}.intersection(path.parts):
        raise SystemExit(f'发现不可发布文件 {path}')
    if path.suffix not in {'.html', '.css', '.js', '.svg'}:
        continue
    text = path.read_text(encoding='utf-8')
    # SVG 命名空间和 Three.js 着色器论文注释不发起请求。
    text = text.replace('http://www.w3.org/2000/svg', '').replace('http://www.w3.org/1999/xhtml', '')
    text = re.sub(r'^\s*// https?://.*$', '', text, flags=re.MULTILINE)
    if path == entry:
        text = text.replace(sdk, '')
    host = re.search(r'(?:https?:|(?<=["\'`(]))//[\w.-]+', text)
    if host:
        raise SystemExit(f'{path} 存在未授权站外地址 {host[0]}')
    if path.suffix == '.html':
        refs = re.findall(r'(?:src|href)=["\']([^"\']+)', text)
    elif path.suffix == '.css':
        refs = re.findall(r'url\(["\']?([^"\')]+)', text)
    else:
        # Vite 动态分块、预加载清单和 Worker 的文件名均相对当前 JS。
        refs = re.findall(r'["\'`]((?:\./|/assets/)?[\w.-]+\.(?:js|css|svg))["\'`]', text)
    for ref in refs:
        if ref.startswith(('data:', '#', '%23')):
            continue
        if ref.startswith('/') or (path.parent / ref) not in files:
            raise SystemExit(f'{path} 引用了无法加载的资源 {ref}')

buffer = io.BytesIO()
with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as archive:
    for path in files:
        archive.write(path, path.relative_to(root))
size = buffer.tell()
if size > limit:
    raise SystemExit('ZIP 超过 50 MB')
with zipfile.ZipFile(buffer) as archive:
    if archive.testzip() or 'index.html' not in archive.namelist():
        raise SystemExit('ZIP 校验失败')
version = json.loads(Path('package.json').read_text(encoding='utf-8'))['version']
target = Path('release') / f'touchdownlab-toy-{version}.zip'
target.parent.mkdir(exist_ok=True)
target.write_bytes(buffer.getvalue())
print(f'{target} · {len(files)} 个文件 · ZIP {size:,} B · 解压 {total:,} B · 入口 {entry.stat().st_size:,} B')
