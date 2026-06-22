#!/usr/bin/env python3
"""
understand-anything — Local codebase intelligence tool.
Parses TS/JS/Python/Rust/Go projects into an interactive knowledge graph.
Auto-installs Node.js if missing.

Usage:
  understand-anything [project-dir] [--port 3001] [--parse]
  understand-anything [project-dir] --mcp              # MCP server for AI agents
  understand-anything --help

Examples:
  understand-anything . --parse                        # Parse current dir, start web UI
  understand-anything ~/project --port 4000            # Custom port
  understand-anything ~/project --mcp                  # Start MCP server (stdio)
"""
from __future__ import annotations

import os
import sys
import shutil
import subprocess
import platform
import tarfile
import zipfile
import urllib.request
from pathlib import Path

PROJECT_DIR = Path(__file__).resolve().parent / "understand-anything"
NODE_DIR = Path.home() / ".local" / "share" / "understand-anything" / "node"
NODE_VERSION = "22.14.0"


def _platform_str() -> str:
    system = platform.system().lower()
    arch = platform.machine().lower()

    arch_map = {
        "x86_64": "x64", "amd64": "x64",
        "aarch64": "arm64", "arm64": "arm64",
        "i386": "x86", "i686": "x86",
    }
    mapped_arch = arch_map.get(arch, arch)

    if system == "darwin":
        return f"darwin-{mapped_arch}"
    elif system == "linux":
        return f"linux-{mapped_arch}"
    elif system.startswith("win"):
        return f"win-{mapped_arch}"
    else:
        print(f"[understand-anything] Unsupported platform: {system}", file=sys.stderr)
        sys.exit(1)


def ensure_node() -> str:
    existing = shutil.which("node")
    if existing:
        return existing

    plat = _platform_str()
    node_bin_dir = NODE_DIR / f"node-v{NODE_VERSION}-{plat}" / "bin"
    node_path = node_bin_dir / "node"

    if node_path.exists():
        return str(node_path)

    print(f"[understand-anything] Installing Node.js v{NODE_VERSION}...")
    NODE_DIR.mkdir(parents=True, exist_ok=True)

    ext = "zip" if platform.system().lower().startswith("win") else "tar.gz"
    url = f"https://nodejs.org/dist/v{NODE_VERSION}/node-v{NODE_VERSION}-{plat}.{ext}"
    archive_path = NODE_DIR / f"node-v{NODE_VERSION}-{plat}.{ext}"

    try:
        urllib.request.urlretrieve(url, archive_path)
    except Exception as e:
        print(f"[understand-anything] Failed to download Node.js: {e}", file=sys.stderr)
        sys.exit(1)

    if ext == "tar.gz":
        with tarfile.open(archive_path, "r:gz") as tar:
            tar.extractall(path=NODE_DIR)
    else:
        with zipfile.ZipFile(archive_path, "r") as zf:
            zf.extractall(path=NODE_DIR)

    archive_path.unlink()

    if node_path.exists():
        print(f"[understand-anything] Node.js v{NODE_VERSION} installed at {NODE_DIR}")
        return str(node_path)

    print("[understand-anything] Failed to install Node.js", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    node_bin = ensure_node()
    node_bin_dir = str(Path(node_bin).parent)
    npm_bin = str(Path(node_bin).parent / "npm")

    env = os.environ.copy()
    env["PATH"] = node_bin_dir + os.pathsep + env.get("PATH", "")

    if not (PROJECT_DIR / "node_modules").exists():
        print("[understand-anything] Installing dependencies...")
        subprocess.check_call([npm_bin, "install"], cwd=str(PROJECT_DIR), env=env)

    if not (PROJECT_DIR / "dist" / "frontend" / "index.html").exists():
        print("[understand-anything] Building frontend...")
        subprocess.check_call([npm_bin, "run", "build"], cwd=str(PROJECT_DIR), env=env)

    tsx_path = str(PROJECT_DIR / "node_modules" / ".bin" / "tsx")
    server_entry = str(PROJECT_DIR / "src" / "server" / "index.ts")
    args = sys.argv[1:]

    os.execvpe(
        node_bin,
        [node_bin, tsx_path, server_entry] + args,
        env,
    )


if __name__ == "__main__":
    main()
