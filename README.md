# SSP DevUtilities — Swiss-Army Knife for AI-Assisted Development

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Python 3.10+](https://img.shields.io/badge/Python-3.10+-blue.svg)](https://www.python.org/downloads/)
[![Node.js](https://img.shields.io/badge/Node.js-22.14-auto.svg)](tools/understand-anything)
[![Platform](https://img.shields.io/badge/Platform-macOS%20|%20Linux%20|%20Windows-lightgrey.svg)](#install)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![GitHub topics](https://img.shields.io/badge/Topics-dev--utilities%20%7C%20ai--coding--tools%20%7C%20mcp--server%20%7C%20codebase--graph-blue)](#)

<!-- GitHub repo topics (set via repo settings or API):
  ssp-devutilities, dev-utilities, ai-coding-tools, mcp-server, codebase-knowledge-graph,
  developer-tools, claude-code, cursor, cline, codex, network-monitor, markdown-reader,
  code-graph, model-context-protocol
-->

**One command install. Zero config. CLI tools + MCP server + GUI — purpose-built for Codex, Cline, Claude Code, Cursor, and every AI coding agent.**

```
pip install ... wait, no. Just run ./install.sh and go.
```

---

## Why SSP DevUtilities?

AI coding agents (Codex, Cline, Claude Code, Cursor) are only as capable as the tools they can reach. Most setups require manually installing, configuring, and wiring up individual utilities — network monitors, document viewers, code analyzers, MCP servers. SSP DevUtilities bundles everything into a single, agent-friendly toolbelt:

| Problem | Solution |
|---------|----------|
| Agent can't check network latency mid-session | `check_network_speed` — passive monitor or active speed test |
| Agent needs to read/generate formatted docs | `markdown_reader` — GUI preview + DOCX/PDF export |
| Agent can't see your codebase's full dependency graph | `understand-anything` — AST parser + interactive graph + MCP server |
| Each tool needs its own install + config ritual | Single `./install.sh` — auto venv, PATH shims, Node.js bootstrap |

**Supported OS:** macOS, Linux, Windows

---

## Tools

| Command | What It Does | Tech |
|---------|-------------|------|
| `check_network_speed` | Real-time passive network monitor + active speed test via speedtest-cli | Python |
| `markdown_reader` | Lightweight GUI Markdown previewer with native menu bar, DOCX/PDF export | Python (tkinter) |
| `understand-anything` | Parse TS/JS/Python/Rust/Go into interactive codebase knowledge graph + MCP server for AI agents | Node.js/TypeScript, React 19, Express 5, @xyflow/react |

---

## Quick Install

### macOS / Linux
```bash
git clone https://github.com/Suhadri/SSP-DevUtilities.git
cd SSP-DevUtilities
./install.sh
# Open new terminal, then:
check_network_speed --help
```

### Windows (PowerShell)
```powershell
git clone https://github.com/Suhadri/SSP-DevUtilities.git
cd SSP-DevUtilities
.\install.ps1
# Open new PowerShell, then:
check_network_speed --help
```

### Dry Run
```bash
python3 installer/install.py --dry-run
```

---

## Tool Usage

### check_network_speed — Network Monitor for AI Agents
```bash
# Long-running passive monitor (polls every 120s)
check_network_speed

# Quick one-shot check
check_network_speed --interval-seconds 2 --samples 1

# Active bandwidth test
check_network_speed --mode active --samples 1

# Wi-Fi only
check_network_speed --network-source wifi
```

### markdown_reader — GUI Document Viewer
```bash
markdown_reader
```
Features: native menu bar, in-window file open, rendered Markdown preview, export to DOCX/PDF.

### understand-anything — Codebase Knowledge Graph + MCP
Parse TypeScript, JavaScript, Python, Rust, and Go projects into an interactive dependency graph. Starts a web dashboard at `http://localhost:3001`.

```bash
# Parse project and launch web UI
understand-anything /path/to/project --parse

# Custom port
understand-anything /path/to/project --parse --port 4000

# MCP server mode (for Claude Code, Cursor, Codex)
understand-anything /path/to/project --mcp
```

First run **auto-installs Node.js v22.14.0**, npm dependencies, and builds the frontend — no manual steps.

**MCP Tools** (in `--mcp` mode): `query`, `explain`, `list_nodes`, `list_edges`, `graph_summary`, `list_domains`

---

## AI Agent Integration

SSP DevUtilities commands are installed as **direct shell commands** — your AI coding agent can run them immediately:

```
Agent: "Check my network speed"
  → check_network_speed

Agent: "Analyze this project's structure"
  → understand-anything /path/to/project --parse

Agent: "Read this markdown file"
  → markdown_reader doc.md
```

For deeper integration, `understand-anything --mcp` exposes a full **Model Context Protocol** server that lets agents query symbols, trace dependencies, explain code regions, and navigate your codebase programmatically.

---

## Project Layout

```
utility-hub/
├── installer/
│   ├── install.py
│   └── README.md
├── tools/
│   ├── network_speed_monitor.py
│   ├── markdown_reader.py
│   ├── understand_anything.py          # CLI wrapper (auto-installs Node.js)
│   └── understand-anything/
│       ├── src/
│       ├── package.json
│       └── README.md
├── requirements.txt
├── install.sh
├── install.ps1
├── CONTRIBUTING.md
├── LICENSE
└── README.md
```

---

## Topics

[![dev-utilities](https://img.shields.io/badge/dev--utilities-181717?style=flat)](https://github.com/topics/dev-utilities)
[![ai-coding-tools](https://img.shields.io/badge/ai--coding--tools-181717?style=flat)](https://github.com/topics/ai-coding-tools)
[![mcp-server](https://img.shields.io/badge/mcp--server-181717?style=flat)](https://github.com/topics/mcp-server)
[![codebase-knowledge-graph](https://img.shields.io/badge/codebase--knowledge--graph-181717?style=flat)](https://github.com/topics/codebase-knowledge-graph)
[![developer-tools](https://img.shields.io/badge/developer--tools-181717?style=flat)](https://github.com/topics/developer-tools)
[![claude-code](https://img.shields.io/badge/claude--code-181717?style=flat)](https://github.com/topics/claude-code)
[![cursor](https://img.shields.io/badge/cursor-181717?style=flat)](https://github.com/topics/cursor)
[![cline](https://img.shields.io/badge/cline-181717?style=flat)](https://github.com/topics/cline)
[![codex](https://img.shields.io/badge/codex-181717?style=flat)](https://github.com/topics/codex)
[![network-monitor](https://img.shields.io/badge/network--monitor-181717?style=flat)](https://github.com/topics/network-monitor)
[![markdown-reader](https://img.shields.io/badge/markdown--reader-181717?style=flat)](https://github.com/topics/markdown-reader)
[![model-context-protocol](https://img.shields.io/badge/model--context--protocol-181717?style=flat)](https://github.com/topics/model-context-protocol)

## For Contributors

## Security

- Never commit PATs, tokens, or secrets
- Review installer behavior before running in shared/CI environments
- All tools run locally — no telemetry, no cloud dependencies

## License

MIT — see [LICENSE](LICENSE).
