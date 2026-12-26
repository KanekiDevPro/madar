from pathlib import Path
import hashlib
import json
import subprocess
import sys
import zipfile

release = Path(__file__).resolve().parent.parent
root = release.parent
sha = lambda b: hashlib.sha256(b).hexdigest()
if sys.argv[1:] != ['--manifest', 'PACKAGE-CONTENTS.json']:
    subprocess.run(['node', 'scripts/package-release.mjs'], cwd=release, check=True)
    sys.exit(0)
manifest = json.loads((release / 'PACKAGE-CONTENTS.json').read_text(encoding='utf-8'))
assert manifest['schemaVersion'] == 2
paths = manifest['files']
for p, info in paths.items():
    candidate = root / p
    assert not candidate.is_symlink() and candidate.is_file(), p
    assert candidate.resolve().is_relative_to(root.resolve()), p
    assert not any(part in ['.git', 'node_modules', 'backups', 'research', '.wrangler'] for part in Path(p).parts), p
    assert not any(part.startswith('.env') or part == '.dev.vars' for part in Path(p).parts), p
    data = candidate.read_bytes()
    assert len(data) == info['bytes'] and sha(data) == info['sha256'], p
all_paths = sorted(set(paths) | {'release/PACKAGE-CONTENTS.json'})
archive = release / 'managedatacenter-release.zip'
with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for p in all_paths:
        entry = zipfile.ZipInfo('managedatacenter-release/' + p, date_time=(2026, 1, 1, 0, 0, 0))
        entry.compress_type = zipfile.ZIP_DEFLATED
        entry.external_attr = 0o100644 << 16
        z.writestr(entry, (root / p).read_bytes(), compresslevel=9)
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    assert len(z.namelist()) == len(all_paths)
    for p in all_paths:
        assert z.read('managedatacenter-release/' + p) == (root / p).read_bytes(), p
result = {'zip': archive.name, 'entries': len(all_paths), 'bytes': archive.stat().st_size, 'sha256': sha(archive.read_bytes()), 'allEntriesMatchWorkspace': True, 'completeSource': True}
(release / 'package-verification.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
print(json.dumps(result, indent=2))
