#!/usr/bin/env python3
from __future__ import annotations

import argparse
import os
import platform
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
TOOLS_DIR = PROJECT_ROOT / "tools"
VENV_DIR = PROJECT_ROOT / ".venv"

COMMANDS = {
    "check_network_speed": TOOLS_DIR / "network_speed_monitor.py",
    "markdown_reader": TOOLS_DIR / "markdown_reader.py",
    "understand-anything": TOOLS_DIR / "understand_anything.py",
}

# Remove previously-installed commands from earlier multi-tool iterations.
LEGACY_COMMANDS = ["perf_report_init", "perf_mcp_setup"]


def detect_bin_dirs() -> list[Path]:
    home = Path.home()
    system = platform.system().lower()
    dirs: list[Path] = []

    if system.startswith("win"):
        dirs.append(home / "AppData" / "Local" / "utility-hub" / "bin")
        dirs.append(home / ".codex" / "bin")
        dirs.append(home / ".cline" / "bin")
    else:
        dirs.append(home / ".local" / "bin")
        dirs.append(home / "bin")
        dirs.append(home / "Documents" / "pathitems" / "bin")
        dirs.append(home / ".codex" / "bin")
        dirs.append(home / ".cline" / "bin")

    out: list[Path] = []
    seen = set()
    for d in dirs:
        if str(d) not in seen:
            seen.add(str(d))
            out.append(d)
    return out


def venv_python() -> Path:
    if platform.system().lower().startswith("win"):
        return VENV_DIR / "Scripts" / "python.exe"
    return VENV_DIR / "bin" / "python"


def ensure_venv(skip: bool) -> None:
    if skip:
        return
    if not venv_python().exists():
        subprocess.check_call([sys.executable, "-m", "venv", str(VENV_DIR)])
    req = PROJECT_ROOT / "requirements.txt"
    subprocess.check_call([str(venv_python()), "-m", "pip", "install", "--upgrade", "pip"])
    subprocess.check_call([str(venv_python()), "-m", "pip", "install", "-r", str(req)])


def write_unix_shim(shim: Path, target_script: Path, py: Path) -> None:
    content = f"#!/usr/bin/env bash\nset -euo pipefail\nexec \"{py}\" \"{target_script}\" \"$@\"\n"
    shim.parent.mkdir(parents=True, exist_ok=True)
    shim.write_text(content, encoding="utf-8")
    shim.chmod(0o755)


def write_windows_shim(shim: Path, target_script: Path, py: Path) -> None:
    content = f"@echo off\n\"{py}\" \"{target_script}\" %*\n"
    shim.parent.mkdir(parents=True, exist_ok=True)
    shim.write_text(content, encoding="utf-8")


def remove_legacy_shims(bin_dir: Path, is_windows: bool) -> None:
    for cmd in LEGACY_COMMANDS:
        candidates = [bin_dir / cmd]
        if is_windows:
            candidates.append(bin_dir / f"{cmd}.cmd")
        for c in candidates:
            if c.exists():
                try:
                    c.unlink()
                    print(f"[cleanup] removed legacy shim: {c}")
                except PermissionError:
                    print(f"[warn] could not remove legacy shim (permission): {c}")


def install_commands(bin_dirs: list[Path], dry_run: bool = False) -> list[Path]:
    py = venv_python()
    created: list[Path] = []
    is_windows = platform.system().lower().startswith("win")

    for bin_dir in bin_dirs:
        if dry_run:
            suffix = ".cmd" if is_windows else ""
            for command in COMMANDS:
                created.append(bin_dir / f"{command}{suffix}")
            continue

        try:
            bin_dir.mkdir(parents=True, exist_ok=True)
        except PermissionError:
            print(f"[warn] Skipping non-writable bin directory: {bin_dir}")
            continue

        remove_legacy_shims(bin_dir, is_windows)

        try:
            for command, target_script in COMMANDS.items():
                if is_windows:
                    shim = bin_dir / f"{command}.cmd"
                    write_windows_shim(shim, target_script, py)
                else:
                    shim = bin_dir / command
                    write_unix_shim(shim, target_script, py)
                created.append(shim)
        except PermissionError:
            print(f"[warn] Skipping non-writable shim target directory: {bin_dir}")
            continue

    return created


def ensure_path_unix(bin_dir: Path, dry_run: bool = False) -> None:
    export_line = f'export PATH="{bin_dir}:$PATH"'
    shell_files = [Path.home() / ".zshrc", Path.home() / ".bashrc"]
    for sf in shell_files:
        current = sf.read_text(encoding="utf-8") if sf.exists() else ""
        if export_line in current:
            continue
        if dry_run:
            continue
        sf.parent.mkdir(parents=True, exist_ok=True)
        with sf.open("a", encoding="utf-8") as f:
            if current and not current.endswith("\n"):
                f.write("\n")
            f.write(f"\n# utility-hub\n{export_line}\n")


def ensure_path_windows(bin_dir: Path, dry_run: bool = False) -> None:
    if dry_run:
        return
    current = os.environ.get("PATH", "")
    if str(bin_dir).lower() in current.lower():
        return
    new_path = current + (";" if current else "") + str(bin_dir)
    subprocess.call(["setx", "PATH", new_path])


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Install utility-hub command(s).")
    parser.add_argument("--skip-venv", action="store_true", help="Skip venv setup.")
    parser.add_argument("--skip-path-update", action="store_true", help="Do not edit PATH config.")
    parser.add_argument("--dry-run", action="store_true")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    print(f"Project root: {PROJECT_ROOT}")

    bin_dirs = detect_bin_dirs()
    print("Install targets:")
    for d in bin_dirs:
        print(f"  - {d}")

    if not args.dry_run:
        ensure_venv(args.skip_venv)

    created = install_commands(bin_dirs, dry_run=args.dry_run)

    if not args.skip_path_update:
        primary = bin_dirs[0]
        if platform.system().lower().startswith("win"):
            ensure_path_windows(primary, dry_run=args.dry_run)
        else:
            ensure_path_unix(primary, dry_run=args.dry_run)

    print("Installed command shims:")
    for c in created:
        print(f"  - {c}")

    print("\nCommands available after opening a new shell:")
    for command in COMMANDS:
        print(f"  {command}")

    print("\nExamples:")
    print("  check_network_speed")
    print("  check_network_speed --network-source wifi --samples 2 --interval-seconds 2")
    print("  check_network_speed --mode active --samples 1 --interval-seconds 2")
    print("  markdown_reader")
    print("  understand-anything . --parse")
    print("  understand-anything /path/to/project --mcp")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
