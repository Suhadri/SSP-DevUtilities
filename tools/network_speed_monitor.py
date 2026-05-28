#!/usr/bin/env python3
"""
Low-overhead network speed monitor.

Design goals:
- Default passive monitoring only (no synthetic traffic generated).
- Optional active mode for intentional speed testing.
- Default 120s sampling interval.
- Periodic terminal output + CSV logging.
- Log rotation + optional cleanup of a user-provided directory.
"""

from __future__ import annotations

import argparse
import csv
import os
import re
import signal
import subprocess
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Tuple

try:
    import psutil  # type: ignore
except ImportError:
    psutil = None

try:
    import speedtest  # type: ignore
except ImportError:
    speedtest = None


STOP = False


def _signal_handler(_sig: int, _frame: object) -> None:
    global STOP
    STOP = True


signal.signal(signal.SIGINT, _signal_handler)
signal.signal(signal.SIGTERM, _signal_handler)


@dataclass
class Sample:
    ts_utc: str
    interval_s: float
    mode: str
    down_bps: float
    up_bps: float
    down_mbps: float
    up_mbps: float
    total_recv_bytes: int
    total_sent_bytes: int
    network_selection: str
    active_ping_ms: float | None
    active_server: str


@dataclass
class NetCounters:
    bytes_recv: int
    bytes_sent: int


def _linux_proc_per_interface() -> dict[str, NetCounters]:
    proc = Path("/proc/net/dev")
    if not proc.exists():
        return {}

    per_iface: dict[str, NetCounters] = {}
    with proc.open("r", encoding="utf-8") as f:
        lines = f.readlines()[2:]

    for line in lines:
        if ":" not in line:
            continue
        iface, stats = line.split(":", 1)
        iface = iface.strip()
        if iface.startswith("lo"):
            continue
        parts = stats.split()
        if len(parts) < 16:
            continue
        per_iface[iface] = NetCounters(bytes_recv=int(parts[0]), bytes_sent=int(parts[8]))

    return per_iface


def _netstat_per_interface() -> dict[str, NetCounters]:
    try:
        result = subprocess.run(
            ["netstat", "-ibn"],
            check=True,
            capture_output=True,
            text=True,
        )
    except (FileNotFoundError, subprocess.CalledProcessError):
        return {}

    lines = [line for line in result.stdout.splitlines() if line.strip()]
    if not lines:
        return {}

    header_idx = None
    for i, line in enumerate(lines):
        if "Name" in line and "Ibytes" in line and "Obytes" in line:
            header_idx = i
            break
    if header_idx is None:
        return {}

    header = lines[header_idx].split()
    try:
        name_col = header.index("Name")
        ibytes_col = header.index("Ibytes")
        obytes_col = header.index("Obytes")
    except ValueError:
        return {}

    # netstat can emit multiple lines per interface; use max counter seen.
    per_iface_raw: dict[str, tuple[int, int]] = {}
    for line in lines[header_idx + 1 :]:
        cols = line.split()
        if len(cols) <= max(name_col, ibytes_col, obytes_col):
            continue

        iface = cols[name_col]
        if iface.startswith("lo"):
            continue

        try:
            ibytes = int(cols[ibytes_col])
            obytes = int(cols[obytes_col])
        except ValueError:
            continue

        prev = per_iface_raw.get(iface)
        if prev is None:
            per_iface_raw[iface] = (ibytes, obytes)
        else:
            per_iface_raw[iface] = (max(prev[0], ibytes), max(prev[1], obytes))

    return {
        iface: NetCounters(bytes_recv=vals[0], bytes_sent=vals[1])
        for iface, vals in per_iface_raw.items()
    }


def get_all_interface_counters() -> dict[str, NetCounters]:
    if psutil is not None:
        per = psutil.net_io_counters(pernic=True)
        filtered: dict[str, NetCounters] = {}
        for iface, c in per.items():
            if iface.startswith("lo"):
                continue
            filtered[iface] = NetCounters(bytes_recv=c.bytes_recv, bytes_sent=c.bytes_sent)
        return filtered

    counters = _linux_proc_per_interface()
    if counters:
        return counters

    counters = _netstat_per_interface()
    if counters:
        return counters

    raise RuntimeError(
        "Could not read network counters. Unsupported platform or missing tools."
    )


def aggregate_counters(
    all_counters: dict[str, NetCounters], interfaces: List[str]
) -> NetCounters:
    recv_total = 0
    sent_total = 0
    for iface in interfaces:
        c = all_counters.get(iface)
        if c is None:
            continue
        recv_total += c.bytes_recv
        sent_total += c.bytes_sent
    return NetCounters(bytes_recv=recv_total, bytes_sent=sent_total)


def detect_default_interface() -> str | None:
    # Linux
    try:
        result = subprocess.run(
            ["ip", "route", "show", "default"],
            check=True,
            capture_output=True,
            text=True,
        )
        m = re.search(r"\bdev\s+(\S+)", result.stdout)
        if m:
            return m.group(1)
    except (FileNotFoundError, subprocess.CalledProcessError):
        pass

    # macOS/BSD
    try:
        result = subprocess.run(
            ["route", "-n", "get", "default"],
            check=True,
            capture_output=True,
            text=True,
        )
        m = re.search(r"interface:\s+(\S+)", result.stdout)
        if m:
            return m.group(1)
    except (FileNotFoundError, subprocess.CalledProcessError):
        pass

    return None


def guess_primary_interface(available: List[str]) -> str | None:
    if not available:
        return None
    counters = get_all_interface_counters()
    # De-prioritize common virtual/tunnel interfaces.
    virtual_prefixes = ("utun", "awdl", "llw", "anpi", "ap", "bridge", "gif", "stf")
    preferred = [i for i in available if not i.startswith(virtual_prefixes)]
    pool = preferred or available
    return max(
        pool,
        key=lambda i: counters.get(i, NetCounters(0, 0)).bytes_recv
        + counters.get(i, NetCounters(0, 0)).bytes_sent,
    )


def macos_hwport_map() -> dict[str, str]:
    try:
        result = subprocess.run(
            ["networksetup", "-listallhardwareports"],
            check=True,
            capture_output=True,
            text=True,
        )
    except (FileNotFoundError, subprocess.CalledProcessError):
        return {}

    mapping: dict[str, str] = {}
    current_port = ""
    for line in result.stdout.splitlines():
        line = line.strip()
        if line.startswith("Hardware Port:"):
            current_port = line.split(":", 1)[1].strip().lower()
        elif line.startswith("Device:") and current_port:
            dev = line.split(":", 1)[1].strip()
            mapping[dev] = current_port
    return mapping


def classify_interface(iface: str, hwport: str | None = None) -> str:
    if iface.startswith("lo"):
        return "loopback"

    name = iface.lower()
    port = (hwport or "").lower()

    if "wi-fi" in port or "wifi" in port or "airport" in port:
        return "wifi"
    if "ethernet" in port:
        return "ethernet"

    # macOS fallback when hardware-port query is unavailable.
    if sys.platform == "darwin" and not port:
        if name == "en0":
            return "wifi"
        if name.startswith("en"):
            return "ethernet"

    if name.startswith(("wl", "wlan", "wlp", "ath")) or "wifi" in name:
        return "wifi"
    if name.startswith(("eth", "en", "eno", "ens", "enp", "lan")):
        return "ethernet"
    return "other"


def resolve_interfaces(
    source: str,
    interface_name: str | None,
    available: List[str],
) -> Tuple[List[str], str]:
    if not available:
        raise RuntimeError("No active non-loopback interfaces found.")

    if interface_name:
        if interface_name not in available:
            raise RuntimeError(
                f"Requested --interface-name '{interface_name}' is unavailable. "
                f"Available: {', '.join(sorted(available))}"
            )
        return [interface_name], f"interface:{interface_name}"

    if source == "all":
        return available, "all"

    if source == "default":
        default_iface = detect_default_interface()
        if default_iface and default_iface in available:
            return [default_iface], f"default:{default_iface}"
        guessed = guess_primary_interface(available)
        if guessed:
            return [guessed], f"default->guess:{guessed}"
        return available, "default->all(fallback)"

    hwport_map = macos_hwport_map()
    selected = [
        iface
        for iface in available
        if classify_interface(iface, hwport_map.get(iface)) == source
    ]
    if not selected:
        raise RuntimeError(
            f"No interfaces classified as '{source}'. "
            f"Available: {', '.join(sorted(available))}"
        )
    return selected, f"{source}:{','.join(selected)}"


def run_active_speed_test(timeout_seconds: int) -> Tuple[float, float, float | None, str]:
    if speedtest is None:
        raise RuntimeError(
            "Active mode requires 'speedtest-cli'. Install dependencies from requirements.txt."
        )

    # Active mode intentionally generates download/upload traffic against
    # speedtest infrastructure to estimate available line capacity.
    st = speedtest.Speedtest(timeout=timeout_seconds)
    st.get_best_server()
    down_bps = float(st.download())
    up_bps = float(st.upload())

    ping_ms = None
    server = "unknown"
    results_dict = st.results.dict()
    if "ping" in results_dict:
        try:
            ping_ms = float(results_dict["ping"])
        except (TypeError, ValueError):
            ping_ms = None
    if isinstance(results_dict.get("server"), dict):
        s = results_dict["server"]
        sponsor = s.get("sponsor", "")
        host = s.get("host", "")
        server = f"{sponsor} {host}".strip() or "unknown"

    down_mbps = down_bps / 1_000_000
    up_mbps = up_bps / 1_000_000
    return down_mbps, up_mbps, ping_ms, server


def human_bytes(value: float) -> str:
    units = ["B", "KB", "MB", "GB", "TB", "PB"]
    cur = float(value)
    for unit in units:
        if cur < 1024.0 or unit == units[-1]:
            return f"{cur:.2f} {unit}"
        cur /= 1024.0
    return f"{cur:.2f} PB"


def rotate_log_if_needed(log_file: Path, max_mb: int, keep_rotations: int) -> None:
    if not log_file.exists():
        return
    max_bytes = max_mb * 1024 * 1024
    if log_file.stat().st_size <= max_bytes:
        return

    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    rotated = log_file.with_name(f"{log_file.name}.{stamp}")
    log_file.rename(rotated)

    all_rotations = sorted(
        [p for p in log_file.parent.glob(f"{log_file.name}.*") if p.is_file()],
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    for old in all_rotations[keep_rotations:]:
        old.unlink(missing_ok=True)


def write_csv_row(log_file: Path, sample: Sample) -> None:
    log_file.parent.mkdir(parents=True, exist_ok=True)
    new_file = not log_file.exists()
    with log_file.open("a", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        if new_file:
            writer.writerow(
                [
                    "ts_utc",
                    "interval_s",
                    "mode",
                    "down_bps",
                    "up_bps",
                    "down_mbps",
                    "up_mbps",
                    "total_recv_bytes",
                    "total_sent_bytes",
                    "network_selection",
                    "active_ping_ms",
                    "active_server",
                ]
            )
        writer.writerow(
            [
                sample.ts_utc,
                f"{sample.interval_s:.3f}",
                sample.mode,
                f"{sample.down_bps:.3f}",
                f"{sample.up_bps:.3f}",
                f"{sample.down_mbps:.6f}",
                f"{sample.up_mbps:.6f}",
                sample.total_recv_bytes,
                sample.total_sent_bytes,
                sample.network_selection,
                "" if sample.active_ping_ms is None else f"{sample.active_ping_ms:.3f}",
                sample.active_server,
            ]
        )


def collect_files(root: Path) -> List[Path]:
    if not root.exists() or not root.is_dir():
        return []
    files: List[Path] = []
    for dirpath, _dirnames, filenames in os.walk(root):
        for name in filenames:
            files.append(Path(dirpath) / name)
    return files


def cleanup_directory(
    cleanup_dir: Path,
    max_age_hours: int,
    max_total_mb: int,
) -> Tuple[int, int]:
    now = time.time()
    deleted_count = 0
    deleted_bytes = 0
    max_age_seconds = max_age_hours * 3600

    files = collect_files(cleanup_dir)
    tracked: List[Tuple[Path, os.stat_result]] = []

    for file_path in files:
        try:
            st = file_path.stat()
        except FileNotFoundError:
            continue
        tracked.append((file_path, st))
        age = now - st.st_mtime
        if age > max_age_seconds:
            try:
                file_path.unlink()
                deleted_count += 1
                deleted_bytes += st.st_size
            except FileNotFoundError:
                pass

    tracked = []
    for file_path in collect_files(cleanup_dir):
        try:
            tracked.append((file_path, file_path.stat()))
        except FileNotFoundError:
            continue

    total_bytes = sum(st.st_size for _, st in tracked)
    max_total_bytes = max_total_mb * 1024 * 1024
    if total_bytes > max_total_bytes:
        tracked.sort(key=lambda x: x[1].st_mtime)
        for file_path, st in tracked:
            if total_bytes <= max_total_bytes:
                break
            try:
                file_path.unlink()
                deleted_count += 1
                deleted_bytes += st.st_size
                total_bytes -= st.st_size
            except FileNotFoundError:
                pass

    return deleted_count, deleted_bytes


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Network speed monitor with passive default and optional active tests."
    )
    parser.add_argument(
        "--interval-seconds",
        type=int,
        default=120,
        help="Sampling interval in seconds (default: 120).",
    )
    parser.add_argument(
        "--mode",
        choices=["passive", "active"],
        default="passive",
        help="Mode: passive (default) or active speed test.",
    )
    parser.add_argument(
        "--active-timeout-seconds",
        type=int,
        default=30,
        help="Active test timeout for speedtest operations.",
    )
    parser.add_argument(
        "--log-file",
        type=Path,
        default=Path.home() / "network_speed_monitor.csv",
        help="CSV log file path.",
    )
    parser.add_argument(
        "--max-log-mb",
        type=int,
        default=20,
        help="Rotate log when it exceeds this size (MB).",
    )
    parser.add_argument(
        "--keep-rotations",
        type=int,
        default=5,
        help="How many rotated logs to keep.",
    )
    parser.add_argument(
        "--samples",
        type=int,
        default=0,
        help="Stop after N samples (0 means run forever).",
    )
    parser.add_argument(
        "--cleanup-dir",
        type=Path,
        default=None,
        help="Optional directory to clean periodically (files only).",
    )
    parser.add_argument(
        "--cleanup-every-samples",
        type=int,
        default=15,
        help="Run cleanup after this many samples (default: 15).",
    )
    parser.add_argument(
        "--cleanup-max-age-hours",
        type=int,
        default=24,
        help="Delete files older than this age in cleanup dir.",
    )
    parser.add_argument(
        "--cleanup-max-total-mb",
        type=int,
        default=1024,
        help="Cap total cleanup-dir size by deleting oldest files.",
    )
    parser.add_argument(
        "--network-source",
        choices=["default", "wifi", "ethernet", "other", "all"],
        default="default",
        help=(
            "Network source selection. "
            "default=active route interface, or fallback to guessed primary interface."
        ),
    )
    parser.add_argument(
        "--interface-name",
        default=None,
        help="Exact interface name override (e.g., en0, eth0).",
    )
    return parser


def main() -> int:
    args = build_parser().parse_args()

    if args.interval_seconds < 2:
        print("--interval-seconds must be >= 2", file=sys.stderr)
        return 2
    if args.max_log_mb < 1:
        print("--max-log-mb must be >= 1", file=sys.stderr)
        return 2
    if args.keep_rotations < 1:
        print("--keep-rotations must be >= 1", file=sys.stderr)
        return 2
    if args.active_timeout_seconds < 5:
        print("--active-timeout-seconds must be >= 5", file=sys.stderr)
        return 2

    all_ifaces = sorted(get_all_interface_counters().keys())
    interfaces, network_selection = resolve_interfaces(
        source=args.network_source,
        interface_name=args.interface_name,
        available=all_ifaces,
    )

    print("Network speed monitor started.")
    print(f"Mode: {args.mode} | Interval: {args.interval_seconds}s | Log: {args.log_file}")
    print(f"Network source: {network_selection}")
    if args.mode == "passive":
        print("Traffic generation: none (passive counters only)")
    else:
        print(
            "Traffic generation: active speed test (download/upload probes via speedtest servers)"
        )

    if args.cleanup_dir:
        print(
            "Cleanup enabled:"
            f" dir={args.cleanup_dir}, age>{args.cleanup_max_age_hours}h,"
            f" max_total={args.cleanup_max_total_mb}MB,"
            f" every={args.cleanup_every_samples} samples"
        )

    last = aggregate_counters(get_all_interface_counters(), interfaces)
    last_t = time.monotonic()
    sample_count = 0

    # Main loop: each iteration records one sample according to selected mode.
    while not STOP:
        time.sleep(args.interval_seconds)
        current_before = aggregate_counters(get_all_interface_counters(), interfaces)
        current_t_start = time.monotonic()

        active_ping_ms: float | None = None
        active_server = ""

        if args.mode == "active":
            try:
                down_mbps, up_mbps, active_ping_ms, active_server = run_active_speed_test(
                    timeout_seconds=args.active_timeout_seconds
                )
                down_bps = down_mbps * 1_000_000 / 8
                up_bps = up_mbps * 1_000_000 / 8
            except Exception as exc:
                down_mbps = 0.0
                up_mbps = 0.0
                down_bps = 0.0
                up_bps = 0.0
                active_server = f"error:{exc.__class__.__name__}"
                print(f"[active-test-error] {exc}", file=sys.stderr)
        else:
            current_after = aggregate_counters(get_all_interface_counters(), interfaces)
            current_t_end = time.monotonic()
            dt = max(current_t_end - last_t, 1e-6)
            down_bps = max((current_after.bytes_recv - last.bytes_recv) / dt, 0.0)
            up_bps = max((current_after.bytes_sent - last.bytes_sent) / dt, 0.0)
            down_mbps = down_bps * 8 / 1_000_000
            up_mbps = up_bps * 8 / 1_000_000

        current_after = aggregate_counters(get_all_interface_counters(), interfaces)
        current_t_end = time.monotonic()
        dt = max(current_t_end - last_t, 1e-6)

        sample = Sample(
            ts_utc=datetime.now(timezone.utc).isoformat(timespec="seconds"),
            interval_s=dt,
            mode=args.mode,
            down_bps=down_bps,
            up_bps=up_bps,
            down_mbps=down_mbps,
            up_mbps=up_mbps,
            total_recv_bytes=current_after.bytes_recv,
            total_sent_bytes=current_after.bytes_sent,
            network_selection=network_selection,
            active_ping_ms=active_ping_ms,
            active_server=active_server,
        )

        rotate_log_if_needed(args.log_file, args.max_log_mb, args.keep_rotations)
        write_csv_row(args.log_file, sample)

        extra = ""
        if args.mode == "active":
            ping_str = "n/a" if active_ping_ms is None else f"{active_ping_ms:.1f} ms"
            server_str = active_server or "unknown"
            extra = f" | Ping: {ping_str} | Server: {server_str}"

        print(
            f"[{sample.ts_utc}] Mode: {sample.mode} | "
            f"Down: {sample.down_mbps:.3f} Mbps ({human_bytes(sample.down_bps)}/s) | "
            f"Up: {sample.up_mbps:.3f} Mbps ({human_bytes(sample.up_bps)}/s) | "
            f"Total Down: {human_bytes(sample.total_recv_bytes)} | "
            f"Total Up: {human_bytes(sample.total_sent_bytes)}"
            f"{extra}"
        )

        sample_count += 1
        if args.cleanup_dir and sample_count % args.cleanup_every_samples == 0:
            deleted_count, deleted_bytes = cleanup_directory(
                cleanup_dir=args.cleanup_dir,
                max_age_hours=args.cleanup_max_age_hours,
                max_total_mb=args.cleanup_max_total_mb,
            )
            if deleted_count > 0:
                print(
                    f"[cleanup] deleted {deleted_count} files, "
                    f"freed {human_bytes(deleted_bytes)} from {args.cleanup_dir}"
                )

        if args.samples and sample_count >= args.samples:
            break

        last = current_after
        last_t = current_t_end

    print("Network speed monitor stopped.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
