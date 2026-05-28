# utility-hub

Repository: `https://github.com/Suhadri/SSP-DevUtilities.git`

Cross-platform utility project for Codex/Cline users.

Current scope (intentionally minimal):

- `check_network_speed`: passive network monitor with optional active speed-test mode.

Supported OS:

- macOS
- Linux
- Windows

## Project Layout

```text
utility-hub/
  installer/
    install.py
    README.md
  tools/
    network_speed_monitor.py
  requirements.txt
  install.sh
  install.ps1
  README.md
  CONTRIBUTING.md
```

## Prerequisites

- Python 3.10+

## Install (Step by Step)

### macOS/Linux

1. Open terminal in project root.
2. Run installer:

```bash
./install.sh
```

3. Open a new terminal.
4. Verify command:

```bash
check_network_speed --help
```

5. If command is not found, open a new shell and run:

```bash
echo $PATH
```

Confirm one of the installer target bin directories is present.

### Windows (PowerShell)

1. Open PowerShell in project root.
2. Run installer:

```powershell
./install.ps1
```

3. Open a new PowerShell session.
4. Verify command:

```powershell
check_network_speed --help
```

## What Installer Does

- Creates project virtual environment (`.venv`).
- Installs dependencies from `requirements.txt`.
- Registers direct command shim for `check_network_speed`.
- Installs shim into user-accessible bin locations, including Codex/Cline bins where available.
- Updates PATH bootstrap (best effort) for primary user bin.
- Removes legacy utility shims from earlier project versions (`perf_report_init`, `perf_mcp_setup`) where writable.
- See detailed installer notes: `installer/README.md`

Run dry-run:

```bash
python3 installer/install.py --dry-run
```

## Usage

### Passive mode (default)

Quick one-shot check:

```bash
check_network_speed --interval-seconds 2 --samples 1
```

Default long-running monitor (every 120s):

```bash
check_network_speed
```

Sample output includes:

- `Mode` (`passive` or `active`)
- `Network source` selection
- download/upload Mbps
- cumulative bytes sent/received

Wi-Fi only:

```bash
check_network_speed --network-source wifi
```

Ethernet only:

```bash
check_network_speed --network-source ethernet
```

Specific interface:

```bash
check_network_speed --interface-name en0
```

### Active mode (optional, generates traffic)

```bash
check_network_speed --mode active --samples 1 --interval-seconds 2
```

Active mode details:

- Uses `speedtest-cli` to generate download/upload probes against speedtest servers.
- Expected to consume noticeable bandwidth during active samples.
- Keep default `passive` mode for non-intrusive monitoring.

### Cleanup guardrails (optional)

```bash
check_network_speed \
  --cleanup-dir "/path/to/temp_dir" \
  --cleanup-every-samples 15 \
  --cleanup-max-age-hours 24 \
  --cleanup-max-total-mb 1024
```

## Codex/Cline Integration Notes

- Command is installed as a direct shell command for terminal-based execution.
- Codex can run this command directly when asked (for example: “check my network speed”).
- Cline can run the same command from terminal tasks.

## Contribution Workflow

1. Fork repo.
2. Create feature branch.
3. Make changes with docs.
4. Run manual verification for changed behavior.
5. Open PR with:
- problem statement
- approach
- test/verification evidence
- platform tested

See [CONTRIBUTING.md](CONTRIBUTING.md) for detailed guidelines.

## Security

- Never commit PATs or secrets.
- Review installer behavior before running in shared environments.

## Uninstall (Manual)

1. Remove `check_network_speed` shim from user/Codex/Cline bin directories.
2. Remove `.venv` in project root.

## GitHub Remote

Intended repository:

- `https://github.com/Suhadri/SSP-DevUtilities.git`
