# utility-hub

Repository: `https://github.com/Suhadri/SSP-DevUtilities.git`

Cross-platform utility project for Codex/Cline users.

## Tools

| Command | Description | Language |
|---------|-------------|----------|
| `check_network_speed` | Passive/active network speed monitor | Python |
| `markdown_reader` | Lightweight GUI Markdown reader with DOCX/PDF export | Python |
| `understand-anything` | Local codebase knowledge graph (parse + visualize + MCP) | Node.js/TypeScript |

Supported OS: macOS, Linux, Windows

## Project Layout

```text
utility-hub/
  installer/
    install.py
    README.md
  tools/
    network_speed_monitor.py
    markdown_reader.py
    understand_anything.py          # CLI wrapper (auto-installs Node.js)
    understand-anything/
      src/
      package.json
      README.md
  requirements.txt
  install.sh
  install.ps1
  .gitignore
  README.md
  CONTRIBUTING.md
```

## Prerequisites

- Python 3.10+
- `understand-anything` auto-installs Node.js if missing (no manual step needed)

## Install

### macOS/Linux

```bash
./install.sh
```

Open a new terminal, then verify:

```bash
check_network_speed --help
markdown_reader --help
understand-anything --help
```

### Windows (PowerShell)

```powershell
.\install.ps1
```

Open a new PowerShell session, then verify:

```powershell
check_network_speed --help
markdown_reader --help
understand-anything --help
```

### Dry Run

```bash
python3 installer/install.py --dry-run
```

## What Installer Does

- Creates project virtual environment (`.venv`)
- Installs Python dependencies from `requirements.txt`
- Registers command shims for all tools in user-accessible bin directories
- Updates PATH bootstrap (best effort)
- Removes legacy shims from earlier versions

## Tool Usage

### check_network_speed

Passive network monitor with optional active speed-test mode.

```bash
# Default long-running monitor (every 120s)
check_network_speed

# Quick one-shot check
check_network_speed --interval-seconds 2 --samples 1

# Active mode (generates traffic via speedtest-cli)
check_network_speed --mode active --samples 1

# Wi-Fi only
check_network_speed --network-source wifi
```

### markdown_reader

Lightweight GUI Markdown reader with DOCX/PDF export.

```bash
markdown_reader
```

Features: native menu bar, in-window file open, formatted preview, local DOCX/PDF export.

### understand-anything

Parses TypeScript, JavaScript, Python, Rust, and Go projects into an interactive dependency graph. Starts a web dashboard at `http://localhost:3001`.

```bash
# Parse and start web UI
understand-anything /path/to/project --parse

# Custom port
understand-anything /path/to/project --parse --port 4000

# MCP server for AI agent integration (Claude Code, Cursor, Codex)
understand-anything /path/to/project --mcp
```

The first run auto-installs Node.js v22.14.0, installs npm dependencies, and builds the frontend automatically.

**MCP Tools** (available when using `--mcp`): `query`, `explain`, `list_nodes`, `list_edges`, `graph_summary`, `list_domains`

See `tools/understand-anything/README.md` for full documentation.

## Codex/Cline Integration Notes

- All commands are installed as direct shell commands for terminal-based execution.
- Codex/Cline can run any command directly (e.g. "check my network speed", "analyze this project").
- `understand-anything --mcp` provides MCP tools for deeper agent integration.

## Uninstall (Manual)

1. Remove `check_network_speed`, `markdown_reader`, and `understand-anything` shims from user/Codex/Cline bin directories.
2. Remove `.venv` in project root.

## Contribution

See [CONTRIBUTING.md](CONTRIBUTING.md) for detailed guidelines.

## Security

- Never commit PATs or secrets.
- Review installer behavior before running in shared environments.
