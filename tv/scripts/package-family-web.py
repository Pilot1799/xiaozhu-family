"""Package architecture-independent Next.js output for low-memory installations."""
import io
import json
import tarfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
build = root / '.next'
if not (build / 'BUILD_ID').is_file():
    raise SystemExit('Run pnpm run build first')
release = root / 'release'
release.mkdir(exist_ok=True)
destination = release / 'web.tar.gz'
settings = json.loads((build / 'required-server-files.json').read_text())
build_path = settings['appDir'].encode()
if not build_path.startswith(b'/') or build_path == b'/':
    raise ValueError('Unexpected Next.js build directory')
files = [*build.glob('*.json'), build / 'BUILD_ID', *(build / 'server').rglob('*'),
         *(build / 'static').rglob('*'), *(root / 'public').rglob('*')]
with tarfile.open(destination.with_suffix('.tmp'), 'w:gz', compresslevel=5) as archive:
    for file in sorted(files):
        if not file.is_file() or file.name.endswith(('.nft.json', '.map')) or file.name.startswith('screenshot'):
            continue
        data = file.read_bytes()
        if file.suffix in ('.js', '.json', '.html', '.rsc', '.css'):
            data = data.replace(build_path, b'/app')
        info = tarfile.TarInfo(str(file.relative_to(root)))
        info.mode, info.size = 0o644, len(data)
        archive.addfile(info, io.BytesIO(data))
destination.with_suffix('.tmp').replace(destination)
print(destination.name, destination.stat().st_size)
