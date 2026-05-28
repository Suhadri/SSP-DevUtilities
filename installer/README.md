# Installer Notes

`installer/install.py` is the cross-platform installer for this project.

## What It Installs

- Python virtual environment at project root: `.venv`
- Dependencies from `requirements.txt`
- Command shim: `check_network_speed`

## Where It Installs Command Shims

The installer attempts these user-level bin directories:

- macOS/Linux:
  - `~/.local/bin`
  - `~/bin`
  - `~/Documents/pathitems/bin`
  - `~/.codex/bin`
  - `~/.cline/bin`
- Windows:
  - `%USERPROFILE%\\AppData\\Local\\utility-hub\\bin`
  - `%USERPROFILE%\\.codex\\bin`
  - `%USERPROFILE%\\.cline\\bin`

If a directory is not writable, installer logs a warning and continues.

## Dry Run

```bash
python3 installer/install.py --dry-run
```

## Real Install

```bash
python3 installer/install.py
```

## Optional Flags

- `--skip-venv`: do not create/update `.venv`
- `--skip-path-update`: do not modify shell PATH bootstrap
- `--dry-run`: print actions without writing files

## Legacy Cleanup

Installer removes old shim names from earlier multi-tool versions where possible:

- `perf_report_init`
- `perf_mcp_setup`
