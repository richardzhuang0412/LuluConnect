#!/usr/bin/env python3
"""停用旧版本 on the Mac (docs/upgrade-compat.md §47): offscreen instances on the local Node relay (127.0.0.1, temp SQLite),
driven through the hidden `--pair-control` hooks. The announcement is injected with `--fake-cutoff-notice` / `--fake-now`
(the Node relay has no /notice.json; the Worker's own is tested in relay/test/cutoff.test.mjs).

    python3 tools/e2e_cutoff_mac.py

Profiles tmp-co-a (Ann, my version 0.33.1), tmp-co-b (Bo, Ann's partner, publishes app 0.25.1 via --fake-app-version).
  1 before the day: Ann's menu line is red text 「TA 的噜噜版本太旧，M 月 D 日起将无法连接，叫 TA 更新吧 · 📣 叫 TA 升级」, one notice
    beside the pet (log `cutoff: a partner on v0.25.1`), none again on the next presence read
  2 after the day (--fake-now), switch off: 「…随时会连不上…」; with `enforced`: 「TA 的噜噜版本太旧，已被停用，TA 更新后才能收到消息 · 点这里复制提醒给 TA」
  3 Bo himself (0.25.1) sees 「此版本已停用，请更新」 / 「当前版本即将停用：…」 for himself, whatever his partner
  4 no notice (Ann launched without one): no line, no notice; a self-hosted pair would never warn (unit-tested in LuluCoreTests)
Never touches /Applications/LuluPet.app, com.lulupet.app or the default profile; every process, profile, plist and log is
removed on exit. Pair codes are made here and kept in memory only.
"""
import json, os, secrets, shutil, signal, socket, subprocess, sys, tempfile, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, ".build/debug/LuluPet")
A, B = "tmp-co-a", "tmp-co-b"
ALL = [A, B]
PORT = int(os.environ.get("LULU_E2E_PORT_BASE", "18815"))
SUPPORT = os.path.expanduser("~/Library/Application Support/LuluPet")
LOGS = os.path.expanduser("~/Library/Logs/LuluPet")
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
work = tempfile.mkdtemp(prefix="lulu-co-")
procs, server, results = {}, None, []
NOTICE = {"minVersion": "0.26.0", "cutoff": "2026-12-29", "enforced": False}


def ok(cond, name):
    results.append((bool(cond), name))
    print(("PASS " if cond else "FAIL ") + name, flush=True)
    return cond


def new_code():
    s = "".join(secrets.choice(ALPHABET) for _ in range(24))
    return "R1-" + "-".join(s[i:i + 6] for i in range(0, 24, 6))


def stop(prof):
    p = procs.pop(prof, None)
    if p:
        p.terminate(); time.sleep(1)
        if p.poll() is None: p.kill()


def cleanup(*_):
    for prof in list(procs): stop(prof)
    subprocess.run(["pkill", "-KILL", "-f", "--", "--profile tmp-co-"], capture_output=True)
    if server:
        try: server.kill()
        except Exception: pass
    for prof in ALL:
        subprocess.run(["defaults", "delete", "lulupet." + prof], capture_output=True)
        try: os.remove(os.path.expanduser(f"~/Library/Preferences/lulupet.{prof}.plist"))
        except FileNotFoundError: pass
        shutil.rmtree(os.path.join(SUPPORT, prof), ignore_errors=True)
        for f in os.listdir(LOGS) if os.path.isdir(LOGS) else []:
            if prof in f:
                try: os.remove(os.path.join(LOGS, f))
                except OSError: pass
    shutil.rmtree(work, ignore_errors=True)


signal.signal(signal.SIGINT, lambda *a: (cleanup(), sys.exit(1)))
with socket.socket() as s:
    if s.connect_ex(("127.0.0.1", PORT)) == 0:
        print(f"port {PORT} is in use: set LULU_E2E_PORT_BASE"); shutil.rmtree(work, ignore_errors=True); sys.exit(2)
if subprocess.run(["pgrep", "-f", "--", "--profile tmp-co-"], capture_output=True).returncode == 0:
    print("tmp-co-* instances are already running: stop them first"); shutil.rmtree(work, ignore_errors=True); sys.exit(2)
server = subprocess.Popen(["node", os.path.join(ROOT, "relay/node/server.mjs"), "--port", str(PORT), "--host", "127.0.0.1",
                           "--db", os.path.join(work, "relay.sqlite")], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
base_url = f"http://127.0.0.1:{PORT}"
time.sleep(1.5)
ctl = {p: os.path.join(work, p + ".ctl") for p in ALL}
seen = {p: 0 for p in ALL}


def out_lines(prof):
    path = ctl[prof] + ".out"
    return open(path).read().splitlines() if os.path.exists(path) else []


def wait(pred, timeout=25, step=0.5):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            if pred(): return True
        except Exception: pass
        time.sleep(step)
    return False


def prepare(prof, config):
    d = "lulupet." + prof
    for k in ("soundEnabled", "autoHideFullscreen", "bgmEnabled"):
        subprocess.run(["defaults", "write", d, k, "-bool", "false"])
    subprocess.run(["defaults", "write", d, "config", "-data", json.dumps(config, ensure_ascii=False).encode().hex()])
    open(ctl[prof], "a").close()


def launch(prof, version, notice=None, now=None, old_seen=None):
    n = len([l for l in out_lines(prof) if '"cmd":"ready"' in l])
    args = [BIN, "--profile", prof, "--offscreen", "--demo-hooks", "--pair-control", ctl[prof], "--relay-url", base_url, "--presence-fast",
            "--fake-app-version", version]
    if notice is not None: args += ["--fake-cutoff-notice", json.dumps(notice)]
    if now: args += ["--fake-now", now]
    if old_seen is not None: args += ["--fake-old-seen", str(old_seen)]
    env = dict(os.environ, LULU_RESOURCES=os.path.join(ROOT, "Resources"))
    procs[prof] = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=open(os.path.join(work, prof + ".log"), "a"), env=env, cwd=ROOT)
    return wait(lambda: len([l for l in out_lines(prof) if '"cmd":"ready"' in l]) > n, timeout=20, step=0.2)


def state(prof):
    with open(ctl[prof], "a") as f: f.write("state\n")
    t0 = time.time()
    while time.time() - t0 < 20:
        lines = out_lines(prof)
        for i in range(seen[prof], len(lines)):
            o = json.loads(lines[i])
            if o.get("cmd") == "state":
                seen[prof] = i + 1
                return o.get("state", {})
        time.sleep(0.1)
    return {}


def log(prof): return open(os.path.join(work, prof + ".log")).read() if os.path.exists(os.path.join(work, prof + ".log")) else ""
def cutoff_lines(prof): return [l for l in log(prof).splitlines() if "[lulu] cutoff:" in l]


try:
    code = new_code()
    ann = {"role": "lulu", "pairCode": code}    # legacy hosted config (no server / mode), as e2e_pairs_mac.py
    bo = {"role": "lumei", "pairCode": code}
    prepare(A, ann); prepare(B, bo)
    ymd = lambda t: time.strftime("%Y-%m-%d", time.gmtime(t + 8 * 3600))
    soon = ymd(time.time() + 14 * 86400)
    md = f"{int(soon[5:7])} 月 {int(soon[8:10])} 日"
    ok(launch(B, "0.25.1", dict(NOTICE, cutoff=soon)), "Bo (0.25.1) is up")
    ok(launch(A, "0.33.1", dict(NOTICE, cutoff=soon)), "Ann (0.33.1) is up")
    ok(wait(lambda: state(A).get("pairs", [{}])[0].get("online") is True, timeout=40), "Ann sees Bo online")
    want = f"TA 的噜噜版本太旧，{md}起将无法连接，叫 TA 更新吧 · 📣 叫 TA 升级"
    ok(wait(lambda: state(A).get("versionLine") == want, timeout=20), f"1. before the day: Ann's menu line is the red 「TA 的噜噜版本太旧…」 ({state(A).get('versionLine')})")
    ok(wait(lambda: len([l for l in cutoff_lines(A) if "a partner on v0.25.1" in l]) == 1, timeout=10), "1. one notice beside Ann's pet for Bo's version")
    time.sleep(4)
    ok(len([l for l in cutoff_lines(A) if "a partner on" in l]) == 1 and state(A).get("cutoffNotices") == 1, "1. no second notice on the next presence reads")
    ok(not any("Bo" in l or "self" in l for l in cutoff_lines(A)), "1. Ann never warns about herself")
    ok("hook: notice-show" in log(A) and "hook: notice-close" not in log(A), "1. the notice is still up after 'connected'")
    # 3. Bo himself, 0.25.1 < 0.26.0
    own = f"当前版本即将停用：{md}起将无法连接，请尽快更新"
    ok(wait(lambda: state(B).get("versionLine") == own, timeout=20), f"3. Bo (0.25.1): his own red line, before the day ({state(B).get('versionLine')})")
    ok(wait(lambda: any("my version 0.25.1 is below" in l for l in cutoff_lines(B)), timeout=10), "3. Bo: a notice about his own version")
    # 2. after the day
    stop(A)
    ok(launch(A, "0.33.1", dict(NOTICE, cutoff="2026-12-29"), now="2026-12-30T04:00:00Z"), "Ann relaunched 'after the day'")
    ok(wait(lambda: (state(A).get("versionLine") or "").startswith("TA 的噜噜版本太旧，随时会连不上，叫 TA 更新吧"), timeout=30), f"2. after the day, switch off: 「…随时会连不上…」 ({state(A).get('versionLine')})")
    stop(A)
    ok(launch(A, "0.33.1", dict(NOTICE, cutoff="2026-12-29", enforced=True), now="2026-12-30T04:00:00Z"), "Ann relaunched with the switch on")
    ok(wait(lambda: state(A).get("versionLine") == "TA 的噜噜版本太旧，已被停用，TA 更新后才能收到消息 · 点这里复制提醒给 TA", timeout=30), f"2. switch on: 「…已被停用，TA 更新后才能收到消息」 ({state(A).get('versionLine')})")
    stop(B)
    ok(launch(B, "0.25.1", dict(NOTICE, cutoff="2026-12-29", enforced=True), now="2026-12-30T04:00:00Z"), "Bo relaunched with the switch on")
    ok(wait(lambda: state(B).get("versionLine") == "此版本已停用，请更新", timeout=20), f"3. Bo after the day: 「此版本已停用，请更新」 ({state(B).get('versionLine')})")
    # 5. the relay's marker (a ≤ 0.25 client wrote on TA's seat lately); it only speaks while TA's `app` is unknown: Bo reports "dev"
    stop(A); stop(B)
    ok(launch(B, "dev", dict(NOTICE, cutoff=soon)), "Bo relaunched with an unjudgeable version (dev)")
    ok(launch(A, "0.33.1", dict(NOTICE, cutoff=soon), old_seen=3600), "Ann relaunched with the relay's marker 1 h old")
    ok(wait(lambda: state(A).get("versionLine") == want.replace("版本太旧", "版本可能太旧"), timeout=40), f"5. marker within 3 days: the red line says 可能, ping offered ({state(A).get('versionLine')})")
    ok(wait(lambda: any("a partner on vold" in l for l in cutoff_lines(A)), timeout=10), "5. one notice for the marker")
    stop(A)
    ok(launch(A, "0.33.1", dict(NOTICE, cutoff=soon), old_seen=4 * 86400), "Ann relaunched with a 4-day-old marker")
    time.sleep(8)
    ok("太旧" not in str(state(A).get("versionLine")), f"5. a marker older than 3 days warns about nothing ({state(A).get('versionLine')})")
    # 5b. TA updated: a parsable version at or above the minimum beats a fresh marker
    stop(A); stop(B)
    ok(launch(B, "0.33.1", dict(NOTICE, cutoff=soon)), "Bo relaunched as 0.33.1")
    ok(launch(A, "0.33.1", dict(NOTICE, cutoff=soon), old_seen=60), "Ann relaunched with a fresh marker")
    ok(wait(lambda: state(A).get("pairs", [{}])[0].get("online") is True, timeout=40), "Ann sees Bo online")
    time.sleep(8)
    ok("太旧" not in str(state(A).get("versionLine")), f"5b. TA at 0.33.1 → no warning although the marker is fresh ({state(A).get('versionLine')})")
    # 4. no notice
    stop(A)
    before_lines = len(cutoff_lines(A))   # the log is appended to across relaunches
    ok(launch(A, "0.33.1", None), "Ann relaunched without a notice (the Node relay has none)")
    time.sleep(6)
    st = state(A)
    ok(st.get("versionLine") in (None, "") or "太旧" not in str(st.get("versionLine")), f"4. no notice → no cutoff line ({st.get('versionLine')})")
    ok(len(cutoff_lines(A)) == before_lines, "4. no new cutoff log line")
    ok(not any(code in log(p) or code.replace("-", "") in log(p) for p in ALL), "no log contains the pair code")
finally:
    cleanup()
    fails = [n for o, n in results if not o]
    print(f"{len(results) - len(fails)} passed, {len(fails)} failed")
    sys.exit(1 if fails else 0)
