"""Publish editorial metadata and bounded card-size JPEGs from verified local originals."""
import hashlib
import io
import json
import os
import re
import tempfile
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

# Installed alongside this job, isolated from the host Python environment.
vendor = Path(__file__).with_name('pillow-11.3.0')
if vendor.is_dir():
    sys.path.insert(0, str(vendor))

COVER = re.compile(r'/api/home-cover\?id=([a-f0-9]{64})\Z')
PREFIX = '/member-assets/catalog-art/'
BUDGET = 32 * 1024 * 1024


def write_atomic(target, data):
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
        tmp.write(data)
    os.chmod(tmp.name, 0o644)
    os.replace(tmp.name, target)


def read_json(target):
    try:
        return json.loads(target.read_text())
    except (OSError, ValueError):
        return {}


def thumbnail(data):
    try:
        from PIL import Image
        with Image.open(io.BytesIO(data)) as image:
            if image.format != 'JPEG' or image.width * image.height > 12_000_000:
                return None
            image.thumbnail((225, 338), Image.LANCZOS)
            output = io.BytesIO()
            image.convert('RGB').save(output, 'JPEG', quality=58, optimize=True)
            small = output.getvalue()
            return small if len(small) < len(data) else data
    except ImportError:
        return data
    except (OSError, ValueError):
        return None


def publish_cover(root, art, url):
    match = COVER.fullmatch(url)
    if match:
        source = match[1]
    elif url.startswith('https://') and (urlsplit(url).hostname or '').endswith('.doubanio.com'):
        source = hashlib.sha256(url.encode()).hexdigest()
    else:
        return None
    try:
        data = (root / 'covers' / (source + '.jpg')).read_bytes()
    except OSError:
        return None
    if not 3 < len(data) <= 300000 or not data.startswith(b'\xff\xd8\xff'):
        return None
    data = thumbnail(data)
    if not data:
        return None
    name = hashlib.sha256(data).hexdigest() + '.jpg'
    if not (art / name).is_file():
        write_atomic(art / name, data)
    return PREFIX + name


def board_sheet(art, rows):
    # Each 2:3 tile stays attached to its title when playability reorders a board.
    try:
        from PIL import Image, ImageOps
    except ImportError:
        return
    if len(rows) != 12 or any(not r.get('cover', '').startswith(PREFIX) for r in rows):
        return
    tile = (168, 252)
    canvas = Image.new('RGB', (tile[0] * 4, tile[1] * 3))
    try:
        for slot, row in enumerate(rows):
            with Image.open(art / row['cover'][len(PREFIX):]) as source:
                fitted = ImageOps.fit(source.convert('RGB'), tile, method=Image.Resampling.LANCZOS)
                canvas.paste(fitted, ((slot % 4) * tile[0], (slot // 4) * tile[1]))
    except (OSError, ValueError):
        return
    stream = io.BytesIO()
    canvas.save(stream, 'JPEG', quality=62, optimize=True, progressive=True)
    data = stream.getvalue()
    if len(data) > 300000:
        return
    name = hashlib.sha256(data).hexdigest() + '.jpg'
    if not (art / name).is_file():
        write_atomic(art / name, data)
    for slot, row in enumerate(rows):
        row['posterSheet'] = {'src': PREFIX + name, 'slot': slot}


def publish_home(root, boards):
    target = root / 'home-boards.json'
    art = root / 'catalog-art'
    art.mkdir(parents=True, exist_ok=True)
    index_file = root / 'catalog-posters.json'
    prior, old_index = read_json(target), read_json(index_file)
    home, index, checked = {}, {}, {}
    for i, (key, *_) in enumerate(boards):
        items = read_json(root / 'catalog' / (key + '-1.json')).get('items') or []
        rows = []
        for item in items[:30]:
            if not item.get('id') or not item.get('title'):
                continue
            row = {k: item[k] for k in ('id', 'title', 'year', 'rate', 'cover') if k in item}
            url = row.get('cover', '')
            if url and url not in checked:
                checked[url] = publish_cover(root, art, url) or old_index.get(url)
            if checked.get(url):
                index[url] = row['cover'] = checked[url]
            rows.append(row)
        if i < 8 and (rows or prior.get(key)):
            home[key] = rows[:12] or prior[key]
            if rows:
                board_sheet(art, home[key])
    if not home:
        return
    # A temporarily unavailable feed must retain all posters referenced by its last good board.
    pinned = {row.get('cover', '') for rows in home.values() for row in rows}
    pinned.update(row['posterSheet']['src'] for rows in home.values() for row in rows if row.get('posterSheet'))
    pinned.update(index.values())
    for url, poster in old_index.items():
        if poster in pinned:
            index.setdefault(url, poster)
    for path, value in [(index_file, index), (target, home)]:
        write_atomic(path, json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode())
    files = sorted(art.glob('*.jpg'), key=lambda p: p.stat().st_mtime)
    size = sum(p.stat().st_size for p in files)
    for file in files:
        if PREFIX + file.name not in pinned and (size > BUDGET or time.time() - file.stat().st_mtime > 7 * 86400):
            size -= file.stat().st_size
            file.unlink()


if __name__ == '__main__':
    from catalog_refresh import BOARDS, ROOT
    publish_home(ROOT, BOARDS)
