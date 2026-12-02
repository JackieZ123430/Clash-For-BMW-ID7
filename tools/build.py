"""Build the native OAP release package from the pinned public App Kit."""

import argparse
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path, PurePosixPath
import shutil
import sys
import tarfile
import tempfile
import urllib.request


ROOT = Path(__file__).resolve().parents[1]
APP = "clash_bmw_id7"
KIT_COMMIT = "9b5e9cf8a49399939d51d3458fb29b6a3cec8346"
KIT_HASH = "153634148de77dfa88b21a3c7d9c1afd6d27ad528f932f79f98666e02dfeb150"


def kit_files(archive, directory):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != KIT_HASH:
        raise ValueError("The App Kit archive did not match the pinned SHA-256")
    prefix = f"idrive7-apps-{KIT_COMMIT}/"
    with tarfile.open(archive, "r:gz") as source:
        for entry in source:
            name = entry.name.removeprefix(prefix)
            if not entry.name.startswith(prefix) or not (name == "LICENSE" or name.startswith("kit/")):
                continue
            rel = PurePosixPath(name)
            if rel.is_absolute() or ".." in rel.parts or chr(92) in name:
                raise ValueError("Invalid App Kit path")
            if entry.isdir():
                continue
            if not entry.isfile():
                raise ValueError("Invalid App Kit entry")
            out = directory.joinpath(*rel.parts)
            out.parent.mkdir(parents=True, exist_ok=True)
            with out.open("xb") as target, source.extractfile(entry) as contents:
                shutil.copyfileobj(contents, target)


def archive_folder(folder, artifact):
    with artifact.open("wb") as output, gzip.GzipFile(fileobj=output, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w") as target:
            for file in sorted(folder.rglob("*")):
                if file.is_symlink():
                    raise ValueError("Symlink in OAP package")
                if not file.is_file():
                    continue
                entry = tarfile.TarInfo(file.relative_to(folder).as_posix())
                entry.size = file.stat().st_size
                entry.mode = 0o644
                with file.open("rb") as contents:
                    target.addfile(entry, contents)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kit", type=Path)
    parser.add_argument("--sdk", type=Path, help="Local bench SDK. Output is private when set.")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    spec = json.loads((ROOT / "apps" / APP / "app.json").read_text(encoding="utf-8"))
    args.out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="clash-id7-") as temporary:
        workspace = Path(temporary)
        kit_archive = args.kit
        if kit_archive is None:
            kit_archive = workspace / "kit.tar.gz"
            with urllib.request.urlopen(f"https://codeload.github.com/cauliflowermossgrape/idrive7-apps/tar.gz/{KIT_COMMIT}", timeout=60) as response:
                contents = response.read(32 * 1024 * 1024 + 1)
            if len(contents) > 32 * 1024 * 1024:
                raise ValueError("The App Kit download exceeded its size limit")
            kit_archive.write_bytes(contents)
        kit_files(kit_archive, workspace)
        sdk = args.sdk
        if sdk is None:
            sdk = workspace / "sdk-placeholder"
            sdk.mkdir()
            (sdk / "index.js").write_text("// Placeholder removed from release artifacts.\n", encoding="utf-8")
            (sdk / "package.json").write_text('{"name":"oap-sdk","version":"0.0.0"}\n', encoding="utf-8")
        app_source = workspace / "apps" / APP
        shutil.copytree(ROOT / "apps" / APP, app_source)
        builder = workspace / "kit" / "tools" / "build.py"
        sys.path.insert(0, str(builder.parent))
        module = importlib.util.spec_from_file_location("id7_kit_builder", builder)
        code = importlib.util.module_from_spec(module)
        module.loader.exec_module(code)
        code.APPS, code.SDK, code.DIST = map(str, (app_source.parent, sdk.resolve(), workspace / "dist"))
        code.build(APP)
        package = workspace / "dist" / APP / "source"
        atlas = gzip.decompress((ROOT / "artwork" / "cjk.json.gz").read_bytes())
        characters = {char for source in app_source.glob("*.js")
                      for char in source.read_text(encoding="utf-8") if "\u4e00" <= char <= "\u9fff"}
        atlas_sizes = json.loads(atlas)["sizes"]
        missing = sorted(char for char in characters
                         if any(str(ord(char)) not in size["glyphs"] for size in atlas_sizes))
        if missing:
            raise ValueError("Missing native Chinese glyphs: " + "".join(missing))
        (package / "javascript" / "kit" / "fonts" / "cjk.json").write_bytes(atlas)
        meta = package / "package.json"
        data = json.loads(meta.read_text(encoding="utf-8"))
        if data.get("version") != spec["version"]:
            raise ValueError("Generated package version does not match app.json")
        data.update(license="MIT", mguHmi=["ID7"])
        meta.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        if args.sdk is None:
            shutil.rmtree(package / "node_modules" / "oap-sdk")
        shutil.copyfile(workspace / "LICENSE", package / "javascript" / "kit" / "LICENSE.idrive7-apps")
        shutil.copyfile(ROOT / "LICENSE", package / "LICENSE")
        shutil.copyfile(ROOT / "LICENSE.mgu-browser", package / "LICENSE.mgu-browser")
        artwork = package / "artwork"
        shutil.copytree(ROOT / "artwork", artwork, ignore=shutil.ignore_patterns("cjk.json.gz"))
        shutil.copyfile(ROOT / "LICENSE.mihomo", artwork / "LICENSE.GPL-3.0")
        file = args.out / f"{APP}@{spec['version']}.tgz"
        archive_folder(package, file)
        print(file.resolve())


if __name__ == "__main__":
    main()
