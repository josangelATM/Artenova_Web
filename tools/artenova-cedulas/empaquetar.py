"""Build on 64-bit Windows in a clean Python 3.11 venv with requirements.txt."""
from pathlib import Path
import argparse
import hashlib
import importlib.metadata as metadata
import json
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

from exportador import SHAPES

HERE = Path(__file__).parent.resolve()
VERSION = "2.0.1"


def package(args, work):
    root = work / "paquete"
    skill = root / "artenova-cedulas"
    shutil.copytree(HERE / "skill", skill)
    for file in ("Instalar.ps1", "Instalar.cmd", "LEEME.txt"):
        data = (HERE/file).read_text("utf-8")
        (root/file).write_text(data, "utf-8" if file.endswith("cmd") else "utf-8-sig")
    for file, data in [("moldes", SHAPES), ("plantillas", {"canina": args.canina, "felina": args.felina})]:
        (skill / (file+".json")).write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
    (skill / "version-artenova.txt").write_text(VERSION, "ascii")
    license_dir = skill / "licencias"
    license_dir.mkdir()
    shutil.copy(Path(sys.base_prefix)/"LICENSE.txt", license_dir/"Python.txt")
    for dep in ("pillow", "zxing-cpp", "resvg-py", "pypdfium2", "pyinstaller"):
        for entry in metadata.files(dep):
            if ".dist-info/licenses/" in str(entry):
                dest = license_dir / dep / str(entry).split(".dist-info/licenses/")[1]
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(entry.locate(), dest)
    site = Path(sys.prefix)/"Lib/site-packages"
    subprocess.run([sys.executable, "-m", "PyInstaller", "--onedir", "--noupx", "--name", "Cedulas",
                    "--specpath", str(work), "--distpath", str(work/"dist"), "--workpath", str(work/"build"),
                    "--collect-all", "pypdfium2_raw", "--collect-all", "zxingcpp",
                    "--add-binary", str(site/"zxing_cpp.libs"/"*.dll")+":zxing_cpp.libs",
                    "--log-level", "WARN", str(HERE/"exportador.py")], check=True, cwd=work)
    shutil.move(work / "dist/Cedulas", skill/"bin")
    subprocess.run([str(skill/"bin/Cedulas.exe"), "diagnostico"], check=True, cwd=root)
    manifest = [f"{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.relative_to(skill).as_posix()}"
                for f in sorted(skill.rglob("*")) if f.is_file()]
    (root/"contenido.sha256").write_text("\n".join(manifest)+"\n", encoding="utf-8")
    archive = work/f"Artenova-Cedulas-{VERSION}-Windows-x64.zip"
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=7) as z:
        for f in sorted(root.rglob("*")):
            if f.is_file():
                z.write(f, f.relative_to(root))
    args.salida.mkdir(parents=True, exist_ok=True)
    target = args.salida/archive.name
    shutil.copyfile(archive, target)
    print(target, target.stat().st_size)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for field in ("canina", "felina"):
        parser.add_argument("--"+field, required=True)
    parser.add_argument("--salida", type=Path, required=True)
    args = parser.parse_args()
    if args.canina == args.felina or not all(re.fullmatch("D[A-Za-z0-9_-]+", v) for v in (args.canina, args.felina)):
        parser.error("Usa dos identificadores de diseño diferentes, sin enlaces ni tokens.")
    with tempfile.TemporaryDirectory(prefix="cedulas-") as temp:
        package(args, Path(temp))
