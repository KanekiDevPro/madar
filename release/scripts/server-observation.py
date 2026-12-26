"""Produce a local, identifier-free Linux observation for the Madar UI.

python3 server-observation.py --service nginx.service --samples 3 --interval 20 > observation.json
python3 server-observation.py --service app.socket --history-hours 24 > history.json
python3 server-observation.py --watch rolling.json --service app.socket --health
Only the explicitly requested service states, in argument order, are exported.
No host, user, device or unit names, addresses, commands or paths are exported.
"""
import argparse
from collections import deque
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

FORMAT = "madar-observation-v1"
HISTORY = "madar-observation-v2"
STATES = {"active", "inactive", "failed", "activating", "deactivating", "reloading"}
UNIT = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.@-]{0,110}\.(?:service|socket)")


def text(path):
    try:
        return Path(path).read_text(encoding="ascii")
    except (OSError, UnicodeError):
        return ""


def cpu_ticks(raw):
    # Linux already includes guest and guest_nice in user and nice.
    if not raw:
        return None
    columns = raw.splitlines()[0].split()
    if len(columns) < 9 or columns[0] != "cpu":
        return None
    try:
        ticks = tuple(int(n) for n in columns[1:9])
    except ValueError:
        return None
    return ticks if min(ticks) >= 0 else None


def cpu_percent(start, end):
    if not start or not end:
        return None
    changes = [b - a for a, b in zip(start, end)]
    elapsed = sum(changes)
    if min(changes) < 0 or not elapsed:
        return None
    # idle and I/O wait are excluded from busy time.
    return round(100 * (elapsed - changes[3] - changes[4]) / elapsed, 2)


def memory_percent(raw):
    fields = dict(re.findall(r"^(MemTotal|MemAvailable):\s+(\d+) kB$", raw, re.M))
    total = int(fields.get("MemTotal", 0))
    available = int(fields.get("MemAvailable", -1))
    if total > 0 and 0 <= available <= total:
        return round(100 * (total - available) / total, 2)
    return None


def disk_percent(usage):
    if usage and usage.total > 0 and 0 <= usage.used <= usage.total:
        return round(100 * usage.used / usage.total, 2)
    return None


def network_counters(raw):
    if not raw or len(raw.splitlines()) < 2:
        return None
    counters = {}
    for row in raw.splitlines()[2:]:
        name, sep, data = row.strip().rpartition(":")
        if name == "lo":
            continue
        values = data.split()
        if not sep or len(values) < 16 or not values[0].isdigit() or not values[8].isdigit():
            return None
        counters[name] = (int(values[0]), int(values[8]))
    return counters


def bytes_per_second(start, end, elapsed):
    if not start or not end or start.keys() != end.keys() or elapsed <= 0:
        return None
    delta = [b - a for name in start for a, b in zip(start[name], end[name])]
    return round(sum(delta) / elapsed, 2) if min(delta) >= 0 else None


def link_counts(states):
    counts = {"up": 0, "down": 0, "unknown": 0}
    for state in states:
        counts[state if state in ("up", "down") else "unknown"] += 1
    return counts


def local_links():
    try:
        interfaces = [p for p in Path("/sys/class/net").iterdir() if p.name != "lo"]
    except OSError:
        return None
    return link_counts(text(p / "operstate").strip() for p in interfaces)


def service_state(unit, run=subprocess.run, health=False):
    if not UNIT.fullmatch(unit):
        return "unknown"
    properties = ["--property=LoadState,ActiveState,SubState"] if health else ["--property=ActiveState", "--value"]
    try:
        result = run(["/usr/bin/systemctl", "show", "--no-pager", *properties, "--", unit], stdin=subprocess.DEVNULL,
                     stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=2,
                     env={"LC_ALL": "C"}, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return "unknown"
    state = result.stdout.decode("ascii", "replace").strip()
    if result.returncode != 0:
        return "unknown"
    if health:
        # Read systemd properties only. Never invoke a unit or open a connection.
        fields = dict(line.split("=", 1) for line in state.splitlines() if "=" in line)
        if fields.get("LoadState") != "loaded":
            return "unknown"
        state = fields.get("ActiveState")
        if state == "active":
            sub = fields.get("SubState")
            if not sub:
                return "unknown"
            expected = {"listening", "running"} if unit.endswith(".socket") else {"running"}
            return sub if sub in expected else "not-running"
    return state if state in STATES else "unknown"


def counters():
    return (time.monotonic(), cpu_ticks(text("/proc/stat")),
            network_counters(text("/proc/net/dev")))


def observe(start, end, at, meminfo, usage, links, services):
    elapsed = end[0] - start[0]
    if not 0.5 <= elapsed <= 3600:
        raise ValueError("Sampling interval out of range")
    return {"at": at, "intervalSec": round(elapsed, 3),
            "cpuPct": cpu_percent(start[1], end[1]),
            "memoryPct": memory_percent(meminfo), "diskPct": disk_percent(usage),
            "networkBps": bytes_per_second(start[2], end[2], elapsed),
            "links": links, "services": services}


def history_schedule(hours):
    if not 1 <= hours <= 168:
        raise ValueError("History must span 1 to 168 hours")
    return hours * 12, 300


def readings(interval, services, history=False, health=False):
    start = counters()
    while True:
        # Include time spent reading units in the next interval.
        time.sleep(max(0, start[0] + interval - time.monotonic()) if history else interval)
        end = counters()
        at = time.time_ns() // 1_000_000
        if history and not 299 <= end[0] - start[0] <= 330:
            # A suspended collector cannot describe this interval.
            start = end
            yield None
            continue
        try:
            usage = shutil.disk_usage("/")
        except OSError:
            usage = None
        yield observe(start, end, at, text("/proc/meminfo"), usage, local_links(),
                      [service_state(unit, health=health) for unit in services])
        start = end


def contiguous(previous, sample):
    return abs(sample["at"] - previous["at"] - 1000 * sample["intervalSec"]) <= 250


def collect(count, interval, services, history=False, health=False):
    samples = []
    stream = readings(interval, services, history, health)
    for _ in range(count):
        sample = next(stream)
        if sample is None or (samples and not contiguous(samples[-1], sample)):
            raise ValueError("Interrupted measurement or clock jump. Start a new observation.")
        samples.append(sample)
    return {"format": HISTORY if history else FORMAT, "samples": samples}


def publish(path, samples, previous):
    """Write a complete private snapshot in the same directory before publishing."""
    output = tempfile.NamedTemporaryFile(mode="w", encoding="ascii", dir=path.parent, delete=False)
    temp = Path(output.name)
    try:
        with output:
            json.dump({"format": HISTORY, "samples": list(samples)}, output, separators=(",", ":"))
            output.flush()
            os.fsync(output.fileno())
            written = os.fstat(output.fileno())
        if previous is None:
            # Never clobber an existing file, even if another collector started.
            if os.name == "nt":  # Windows fixture runs: rename refuses existing destinations.
                os.rename(temp, path)
            else:
                os.link(temp, path)
        else:
            if not os.path.samestat(previous, path.lstat()):
                raise FileExistsError("Output replaced during collection")
            os.replace(temp, path)
        return written
    finally:
        try:
            temp.unlink()
        except FileNotFoundError:
            pass


def watch(path, stream, writer=publish):
    if os.path.lexists(path):
        raise FileExistsError("Choose a new output file")
    previous = None
    window = deque(maxlen=2016)
    for sample in stream:
        if sample is None or (window and not contiguous(window[-1], sample)):
            print("Measurement interrupted. Starting a new history window.", file=sys.stderr)
            window.clear()
            if sample is None:
                continue
        window.append(sample)
        previous = writer(path, window, previous)


def self_test():
    """Synthetic fixtures. No host metrics, command invocations, or network access."""
    from contextlib import redirect_stderr
    from io import StringIO
    from types import SimpleNamespace
    from unittest.mock import patch
    begin = cpu_ticks("cpu 100 0 50 300 0 0 0 0 100 0")
    end = cpu_ticks("cpu 110 0 60 375 5 0 0 0 900 0")
    assert cpu_percent(begin, end) == 20
    assert cpu_percent(end, begin) is None and cpu_percent(begin, begin) is None
    assert cpu_ticks("") is None and cpu_ticks("cpu 0 x 0 0 0 0 0 0") is None
    mem = "MemTotal: 1000 kB\nMemAvailable: 750 kB\n"
    assert memory_percent(mem) == 25 and memory_percent("MemTotal: 20 kB") is None
    assert disk_percent(None) is None
    net = "header\nheader\n lo: 100 0\n nic: 12 0 0 0 0 0 0 0 14 0 0 0 0 0 0 0"
    counters_a = network_counters(net)
    assert counters_a == {"nic": (12, 14)}
    assert bytes_per_second(counters_a, {"nic": (13, 10)}, 1) is None
    assert bytes_per_second(counters_a, {}, 1) is None
    links = link_counts(["up", "down", "dormant"])
    assert links == {"up": 1, "down": 1, "unknown": 1}

    def fake_systemctl(command, **kwargs):
        assert command[-2:] == ["--", "local.service"] and kwargs["timeout"] == 2
        return SimpleNamespace(returncode=0, stdout=b"active\n")

    assert service_state("-x.service", fake_systemctl) == "unknown"
    assert UNIT.fullmatch("local.socket") and not UNIT.fullmatch("--system.socket")
    assert history_schedule(168) == (2016, 300)
    state = service_state("local.service", fake_systemctl)
    assert state == "active"

    def strict(unit, raw, code=0):
        def fake(command, **options):
            assert command[-2:] == ["--", unit] and options["timeout"] == 2
            assert "--property=LoadState,ActiveState,SubState" in command
            return SimpleNamespace(returncode=code, stdout=raw.encode("ascii"))
        return service_state(unit, fake, health=True)

    active = "LoadState=loaded\nActiveState=active\nSubState="
    assert strict("local.service", active + "running") == "running"
    assert strict("local.socket", active + "listening") == "listening"
    assert strict("local.service", active + "exited") == "not-running"
    assert strict("local.service", active + "running", 1) == "unknown"
    assert strict("local.service", "LoadState=not-found\nActiveState=inactive") == "unknown"
    assert strict("local.service", "LoadState=loaded\nActiveState=failed") == "failed"
    assert service_state("*.service", fake_systemctl, health=True) == "unknown"
    sample = observe((100, begin, counters_a), (102, end, {"nic": (22, 24)}),
                     1767225600000, mem, SimpleNamespace(total=100, used=50), links, [state])
    assert sample["networkBps"] == 10 and sample["diskPct"] == 50
    assert "local.service" not in json.dumps(sample)

    def fixture(index):
        return dict(sample, intervalSec=300, at=sample["at"] + index * 300000)

    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "rolling.json"
        def stream():
            yield fixture(0)
            yield fixture(1)
            assert json.loads(text(path)) == {"format": HISTORY, "samples": [fixture(0), fixture(1)]}
            yield fixture(3)
            assert json.loads(text(path))["samples"] == [fixture(3)]
            yield None
            yield fixture(4)

        with redirect_stderr(StringIO()):
            watch(path, stream())
        assert json.loads(text(path))["samples"] == [fixture(4)]
        if os.name == "posix":
            assert path.stat().st_mode & 0o077 == 0
        try:
            watch(path, [fixture(5)])
        except FileExistsError:
            pass
        else:
            raise AssertionError("Unexpected overwrite")
        with patch.object(os, "replace", side_effect=OSError("write error")):
            try:
                publish(path, [fixture(5)], path.stat())
            except OSError:
                pass
            else:
                raise AssertionError("Expected publication failure")
        assert json.loads(text(path))["samples"] == [fixture(4)]
        assert list(path.parent.iterdir()) == [path]
        windows = []

        def inspect(_, window, previous):
            windows.append((len(window), window[0]["at"]))

        watch(path.parent / "other.json", (fixture(i) for i in range(2017)), inspect)
        assert windows[-1] == (2016, fixture(1)["at"])
    print(json.dumps({"format": FORMAT, "samples": [sample]}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true", help="run synthetic fixtures only")
    parser.add_argument("--service", action="append", default=[], help="explicit local unit ending in .service or .socket")
    parser.add_argument("--health", action="store_true", help="check loaded and running services or listening/running sockets")
    parser.add_argument("--watch", metavar="FILE", type=Path,
                        help="publish up to 2016 five-minute samples to a new file, until stopped")
    parser.add_argument("--samples", type=int, help="1 to 120 intervals")
    parser.add_argument("--interval", type=int, help="seconds per interval, 1 to 300")
    parser.add_argument("--history-hours", type=int, help="1 to 168 hours at five-minute intervals")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    if sys.platform != "linux":
        parser.error("Linux is required for collection")
    if len(args.service) > 8 or any(not UNIT.fullmatch(name) for name in args.service):
        parser.error("Use at most eight literal service unit names ending in .service or .socket")
    if args.health and not args.service:
        parser.error("--health requires --service")
    if args.watch is not None:
        if any(v is not None for v in (args.samples, args.interval, args.history_hours)):
            parser.error("Use --watch without --samples, --interval or --history-hours")
        try:
            watch(args.watch, readings(300, args.service, history=True, health=args.health))
        except KeyboardInterrupt:
            return
        except FileExistsError:
            parser.error("Output exists or changed. Choose a new file in a private directory.")
        except OSError:
            parser.error("Cannot publish the snapshot. Check the local directory and available space.")
        return
    history = args.history_hours is not None
    if history:
        if args.samples is not None or args.interval is not None or not 1 <= args.history_hours <= 168:
            parser.error("Use --history-hours 1 to 168 without --samples or --interval")
        args.samples, args.interval = history_schedule(args.history_hours)
    else:
        args.samples = 1 if args.samples is None else args.samples
        args.interval = 2 if args.interval is None else args.interval
    if not history and (not 1 <= args.samples <= 120 or not 1 <= args.interval <= 300):
        parser.error("Use 1 to 120 samples and 1 to 300 seconds per interval")
    try:
        result = collect(args.samples, args.interval, args.service, history, args.health)
    except ValueError as exc:
        parser.error(str(exc))
    print(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    main()

