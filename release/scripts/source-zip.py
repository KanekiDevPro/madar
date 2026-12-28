"""Build an offline, deterministic source archive from reviewed files only."""
import argparse
import hashlib
import subprocess
import json
from pathlib import Path, PurePosixPath
import re
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[2]
FILES = json.loads(Path(__file__).with_name("public-files.json").read_text("utf-8"))
VERSION = json.loads((ROOT / "release/package.json").read_text("utf-8"))["version"]
if not re.fullmatch(r"(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?:-(?:alpha|beta|rc)\.[1-9]\d*)?", VERSION):
    raise SystemExit("Unsupported release version")
if not FILES or FILES != sorted(set(FILES)) or len(set(f.casefold() for f in FILES)) != len(FILES):
    raise SystemExit("Invalid source list")

FORBIDDEN = re.compile(r"(?i)(?:^|/)(?:\.git|node_modules|\.wrangler|\.aws|dist|backups|graphify-out|\.dev\.vars|\.env|wrangler\.deploy)(?:[./]|$)|\.private\.|\.(?:key|pem|log|db|sqlite|zip|jsonl|har|pfx|p12)$")
SECRET = re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----|(?:\b\d{7,12}:[\w-]{32,}|\b(?:gh[pousr]_\w{34,}|github_pat_\w{30,}|dop_v1_[a-f0-9]{60,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b)|(?i:[a-z]:[\\/](?:users|project)[\\/]|dc_[a-f0-9-]{32,})")

def checked(name):
    path = PurePosixPath(name)
    if not re.fullmatch(r"[a-zA-Z0-9_.\-/]+", name) or path.is_absolute() or ".." in path.parts or path.as_posix()!=name or "\\" in name or ":" in name:
        raise SystemExit("Unsafe source path")
    if FORBIDDEN.search(name) and name != "release/.env.example":
        raise SystemExit("Private file category")
    file = ROOT / path
    if not file.is_file() or file.resolve()!=file or any(p.is_symlink() for p in [file,*file.parents]):
        raise SystemExit("Missing or redirected file " + name)
    raw = file.read_bytes()
    # Only the reviewed local recording may be packaged as MP4.
    if name == "docs/images/tour.mp4":
        if hashlib.sha256(raw).hexdigest() != 'c9fea60e4eda1f93e431ebc731de82e82eacb6b7c041107263b33d40bab7a690':
            raise SystemExit("Review the demo recording and refresh its SHA-256")
        return raw
    if path.suffix not in {".png",".woff2",".webm"}:
        text = raw.decode("utf-8")
        # The AWS published example and its two numbered variants are mock IDs.
        # The SSH parser test rejects a bare heading with no key content.
        scan = text
        if name.startswith("release/test/"):
            scan = re.sub(r"\bAKIAIOSFODNN7EXAMPL[E23]\b","",scan)
        if name=="ui-prototype/server-insights.test.mjs":
            scan = scan.replace("'-----BEGIN " + "PRIVATE KEY-----'","")
        if SECRET.search(scan):
            raise SystemExit("Review possible private data in " + name)
        if name=="release/.env.example":
            for line in text.splitlines():
                if line.strip() and not line.startswith("#") and not re.fullmatch(r"[A-Z_]+=(?:https://panel\.example\.invalid/?)?",line):
                    raise SystemExit("Non-example configuration")
    return raw

def check_index(data):
    """Compare the bytes we scanned to every staged blob, including its mode."""
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=ROOT)
    if Path(git("rev-parse","--show-toplevel").decode().strip()).resolve() != ROOT:
        raise SystemExit("Run in a Git checkout rooted at the source directory")
    algo = git("rev-parse","--show-object-format").decode().strip()
    records = git("ls-files","--stage","-z").split(b"\0")
    indexed = {}
    for item in filter(None, records):
        header, name = item.split(b"\t", 1)
        mode, oid, stage = header.split()
        if stage!=b"0" or mode!=b"100644":
            raise SystemExit("Unmerged or unexpected mode in publication index")
        indexed[name.decode("utf-8")] = oid.decode("ascii")
    if set(indexed) != set(FILES):
        raise SystemExit("Publication index differs from public-files.json. Review git ls-files.")
    for name, raw in data:
        digest = hashlib.new(algo, b"blob "+str(len(raw)).encode()+b"\0"+raw)
        if digest.hexdigest() != indexed[name]:
            raise SystemExit("Scanned bytes differ from staged file " + name)
    print(f"Verified {len(data)} staged source files")

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--check-index", action="store_true", help="Check staged files without writing an archive")
args = parser.parse_args()
data = [(name,checked(name)) for name in FILES]
if args.check_index:
    check_index(data)
    raise SystemExit(0)
out = ROOT / ("madar-" + VERSION + "-source.zip")
with out.open("xb") as stream, ZipFile(stream,"w") as z:
    for name,raw in data:
        info=ZipInfo("madar/"+name)
        info.create_system=3
        info.external_attr=0o100644 << 16
        z.writestr(info,raw,compress_type=ZIP_DEFLATED,compresslevel=9)
print(len(data),out.name,hashlib.sha256(out.read_bytes()).hexdigest())
