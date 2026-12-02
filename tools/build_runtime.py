"""Bundle the ID7 runtime and the two pinned JavaScript dependencies."""

import argparse
import base64
import gzip
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
BIN = "e1140de751b2848973350edcf0ba32d37a1a8ea5833019d8eb6af67151ed4f7a"
VENDOR = {
    "js-yaml": "qQKT4zQxXl8lLwBtHMWwaTcGfFOZviOJet3Oy/xmGk2gZH677CJM9EvtfdSkgWcATZhj/55JZ0rmy3myCT5lsA==",
    "ws": "+dbF1tHwZpXcbOJdVOkzLDxZP1ailvSxM6ZweXTegylPny803bFhA+vqBYw4s31NSAk4S2Qz+AKXK9a4wkdjcQ==",
}


def dependency(archive, directory, digest):
    if base64.b64encode(hashlib.sha512(archive.read_bytes()).digest()).decode() != digest:
        raise ValueError(f"Pinned npm archive did not match: {archive.name}")
    with tarfile.open(archive) as source:
        for entry in source:
            rel = PurePosixPath(entry.name)
            if rel.is_absolute() or not rel.parts or rel.parts[0] != "package" or ".." in rel.parts or chr(92) in entry.name:
                raise ValueError("Unsafe npm path")
            if entry.isdir():
                continue
            if not entry.isfile():
                raise ValueError("Unsupported npm archive entry")
            target = directory.joinpath(*rel.parts[1:])
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as out, source.extractfile(entry) as stream:
                shutil.copyfileobj(stream, out)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mihomo", type=Path, required=True)
    parser.add_argument("--js-yaml", type=Path, required=True)
    parser.add_argument("--ws", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if hashlib.sha256(args.mihomo.read_bytes()).hexdigest() != BIN:
        raise ValueError("Expected official Mihomo v1.19.34 Linux amd64-v1")
    args.out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="clash-id7-runtime-") as directory:
        folder = Path(directory) / "clash-bmw-id7"
        shutil.copytree(ROOT / "runtime", folder)
        shutil.copyfile(args.mihomo, folder / "mihomo")
        for name in ("LICENSE", "LICENSE.mihomo", "README.md"):
            shutil.copyfile(ROOT / name, folder / name)
        service = folder / "service"
        service.mkdir()
        for name in ("server.js", "profiles.js", "package.json"):
            shutil.copyfile(ROOT / "service" / name, service / name)
        for name, digest in VENDOR.items():
            dependency(getattr(args, name.replace("-", "_")), service / "node_modules" / name, digest)
        version = json.loads((ROOT / "service" / "package.json").read_text(encoding="utf-8"))["version"]
        artifact = args.out / f"Clash-For-BMW-ID7-runtime-{version}.tar.gz"
        with artifact.open("wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as zipped:
            with tarfile.open(fileobj=zipped, mode="w") as archive:
                for item in [folder] + sorted(folder.rglob("*")):
                    info = archive.gettarinfo(str(item), item.relative_to(folder.parent).as_posix())
                    info.uid = info.gid = info.mtime = 0
                    info.uname = info.gname = "root"
                    info.mode = 0o755 if item.is_dir() or item.suffix == ".sh" or item.name == "mihomo" else 0o644
                    if item.is_file():
                        with item.open("rb") as contents:
                            archive.addfile(info, contents)
                    else:
                        archive.addfile(info)
        print(artifact.resolve())


if __name__ == "__main__":
    main()
