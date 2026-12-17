#!/usr/bin/env python3
"""多个配对 (multi-pair, phase 1) end-to-end on the Mac: offscreen instances on the local Node relay (relay/node,
127.0.0.1, SQLite file in a temp dir), driven through the hidden `--pair-control` hooks (Sources/LuluPet/PairHooks.swift).

    python3 tools/e2e_pairs_mac.py [--shots DIR] [--keep-logs DIR]

Profiles: tmp-mp-a (Ann), tmp-mp-b (Bo, Ann's couple partner), tmp-mp-c (Cy, Ann's friend), tmp-mp-d (a fresh install,
no config). Instances: `.build/debug/LuluPet --offscreen --demo-hooks --profile tmp-mp-<x> --pair-control FILE
--relay-url <local relay>` with sound, music and autoHideFullscreen off. Pair codes are made here and kept in memory only
(never printed). Never touches /Applications/LuluPet.app, com.lulupet.app, the default profile or the live relay.
Everything (processes, relaunched ones too, the relay, profiles, defaults domains, plists, logs) is removed on exit.

--shots DIR also takes `settings-pairs.png` (Settings 「配对」) and `menu.png` (the 和谁玩 submenu, which pops up on the
real screen for about a second; on macOS 27 the window-server capture of a menu window comes back blank, the same as
`--demo-menu`, so the submenu is checked through `state.menuRows`, the real item titles). LULU_E2E_PORT_BASE moves the
relay port (default 18795).

Phase 2 (the recipient picker; hooks `sendto`, `explicit`, `picker`): step 7b opens it with 2 pairs and sends through it
(Esc, ↓ + Enter, click, an intimate sticker to a friend pair, ⌃⌥M taking over a 传话 picker's text, a held or early
Return that never sends, a reminder, 去找TA, a reply that never asks), then its edge
cases: switching the current pair and a partner going offline keep it open with the same selection; a visitor from
another pair on the desk makes the picked send go directly (`send: direct to pair 0`, no trip); a pair removed while it
is open cancels it; no pair code appears in any tmp-mp-* log. --shots also takes `picker.png`.

Phase 3 (hook `panel`): the panel's 「设置」 tab with one pair (step 3b), two pairs (step 4) and solo (step 10): the card
is 420 wide, the panel's height follows the settings page, and 传话 gets its old size back. Hook `settings` (step 4b):
every "open Settings" entry opens that tab (in place when the panel is open), unsaved edits survive ⌃⌥M and a pair
switch, hiding the pet moves 设置 to the window (draft kept) and the panel takes it back, fullscreen auto-hide (hook
`fullscreen`) never pops the window (clean: closes; unsaved: parked, nothing reopens by itself, the next panel adopts it); the header title
beside the 传话 | 记录 | 小工具 | 设置 pills is never truncated on any tab (1 / 2 pairs, clean / unsaved; --shots
`header-*.png`), and a long name in 记录's is cut in the middle, never squeezed below 12 pt (step 7c); a refused 保存
keeps the edit unsaved and 设置 open (hook `panel edit taken`); recording a shortcut and
leaving / closing 设置 re-registers the hotkeys; 解除 closes it (step 8). --shots `settings-pairs.png` is the panel.
Hook `visits maxwait` (step 7d): another pair's message waits while a visitor is on the desk and walks in with its own
visitor after it leaves (the reply goes back to it); a wait past maxwait goes to the home pet on time, while the first
visitor is still there; a waiting pair that
is removed never walks in (step 8); with one pair nothing ever waits (step 3). Hooks `history`, `chat`, `historycard`: one pair has no 记录 person switcher (step 3); with two (step 7c) 记录 opens on the
current pair, picking another shows its records without changing the current pair, the chat bar sends to the pair
viewed and a card's 「看看」 opens the pair its messages came from; the viewed pair removed falls back (step 8b).
Looking at 记录 reads it: opening it on a pair, picking a pair, or a message of the viewed pair arriving while it is open
clears that pair's unread, never another's (one pair: step 3; two: step 7c).
"""
import glob, json, os, secrets, shutil, signal, socket, subprocess, sys, tempfile, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.environ.get("LULU_E2E_BIN") or os.path.join(ROOT, ".build/debug/LuluPet")   # LULU_E2E_BIN=<path to a binary, e.g. dist/LuluPet.app/Contents/MacOS/LuluPet>
ARCH = os.environ.get("LULU_E2E_ARCH")   # arm64 | x86_64: run the binary through `arch -<ARCH>` (x86_64 = Rosetta; needs a universal binary)
LAUNCH = ["arch", "-" + ARCH, BIN] if ARCH else [BIN]
A, B, C, D = "tmp-mp-a", "tmp-mp-b", "tmp-mp-c", "tmp-mp-d"
ALL = [A, B, C, D]
PORT = int(os.environ.get("LULU_E2E_PORT_BASE", "18795"))
SUPPORT = os.path.expanduser("~/Library/Application Support/LuluPet")
LOGS = os.path.expanduser("~/Library/Logs/LuluPet")
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # PairCode.alphabet

shots = sys.argv[sys.argv.index("--shots") + 1] if "--shots" in sys.argv else None
keep_logs = sys.argv[sys.argv.index("--keep-logs") + 1] if "--keep-logs" in sys.argv else None
work = tempfile.mkdtemp(prefix="lulu-mp-")
procs, server = {}, None
results = []


def ok(cond, name):
    results.append((bool(cond), name))
    print(("PASS " if cond else "FAIL ") + name, flush=True)
    return cond


def new_code():
    s = "".join(secrets.choice(ALPHABET) for _ in range(24))
    return "R1-" + "-".join(s[i:i + 6] for i in range(0, 24, 6))


def cleanup(*_):
    subprocess.run(["pkill", "-TERM", "-f", "--", "--profile tmp-mp-"], capture_output=True)
    if server:
        try: server.send_signal(signal.SIGTERM)
        except Exception: pass
    time.sleep(1.5)
    subprocess.run(["pkill", "-KILL", "-f", "--", "--profile tmp-mp-"], capture_output=True)
    if server:
        try: server.kill()
        except Exception: pass
    if keep_logs:
        os.makedirs(keep_logs, exist_ok=True)
        for f in os.listdir(work):
            if f.endswith(".log"): shutil.copy(os.path.join(work, f), os.path.join(keep_logs, "stderr-" + f))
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
if subprocess.run(["pgrep", "-f", "--", "--profile tmp-mp-"], capture_output=True).returncode == 0:
    print("tmp-mp-* instances are already running: stop them first"); shutil.rmtree(work, ignore_errors=True); sys.exit(2)

server = subprocess.Popen(["node", os.path.join(ROOT, "relay/node/server.mjs"), "--port", str(PORT), "--host", "127.0.0.1",
                           "--db", os.path.join(work, "relay.sqlite")], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
base_url = f"http://127.0.0.1:{PORT}"
time.sleep(1.5)

ctl = {p: os.path.join(work, p + ".ctl") for p in ALL}
seen = {p: 0 for p in ALL}


def out_lines(prof):
    path = ctl[prof] + ".out"
    return open(path).read().splitlines() if os.path.exists(path) else []


def readies(prof): return [json.loads(l) for l in out_lines(prof) if '"cmd":"ready"' in l]


def prepare(prof, config=None):
    d = "lulupet." + prof
    for k in ("soundEnabled", "autoHideFullscreen", "bgmEnabled"):
        subprocess.run(["defaults", "write", d, k, "-bool", "false"])
    if config is not None:
        subprocess.run(["defaults", "write", d, "config", "-data", json.dumps(config, ensure_ascii=False).encode().hex()])
    open(ctl[prof], "a").close()


def launch(prof):
    """Starts the instance and waits for its hooks' `ready` line (commands before it would be skipped)."""
    n = len(readies(prof))
    args = LAUNCH + ["--profile", prof, "--offscreen", "--demo-hooks", "--pair-control", ctl[prof], "--relay-url", base_url, "--presence-fast"]
    env = dict(os.environ, LULU_RESOURCES=os.path.join(ROOT, "Resources"))
    procs[prof] = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=open(os.path.join(work, prof + ".log"), "a"), env=env, cwd=ROOT)
    return wait(lambda: len(readies(prof)) > n, timeout=20, step=0.2)


def cmd(prof, line, timeout=20):
    """Appends a command and waits for its answer line in <ctl>.out."""
    with open(ctl[prof], "a") as f: f.write(line + "\n")
    name = line.split(" ")[0]
    t0 = time.time()
    while time.time() - t0 < timeout:
        lines = out_lines(prof)
        for i in range(seen[prof], len(lines)):
            o = json.loads(lines[i])
            if o.get("cmd") == name:
                seen[prof] = i + 1
                return o
        time.sleep(0.1)
    return {"ok": False, "error": "timeout " + name}


def state(prof): return cmd(prof, "state").get("state", {})
def pairs(prof): return state(prof).get("pairs", [])
def received(prof): return state(prof).get("received", [])


def wait(pred, timeout=25, step=0.5):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            if pred(): return True
        except Exception: pass
        time.sleep(step)
    return False


def online(prof, i):
    return wait(lambda: pairs(prof)[i]["online"] is True, timeout=30)


def bubble_from(prof, i):
    return wait(lambda: any(b["pair"] == i for b in state(prof).get("bubbles", [])), timeout=30)


def panel(prof): return state(prof).get("compose", {})
def compose_of(s): return {k: (s.get("compose") or {}).get(k) for k in ("open", "draft")}   # (state also has tab, size, …)


def panel_settings_check(prof, label):
    """The panel's 「设置」 tab: the card is 420 wide (panel 448 with its 14 pt margins), the panel's height follows the
    settings content (onFit: a page switch refits it), and leaving the tab gives back the size the 传话 tab had."""
    ok(cmd(prof, "panel compose").get("ok") and wait(lambda: panel(prof).get("open"), timeout=5), f"{label}: panel open on 传话")
    time.sleep(0.5)   # its first layout settled
    c0 = panel(prof)
    ok(c0["open"] and c0["tab"] == "compose" and c0["size"][0] == 324, f"{label}: 传话 is the 296-wide card as before ({c0})")
    ok(cmd(prof, "panel settings general").get("ok"), f"{label}: 设置 tab selected (it exists)")
    ok(wait(lambda: panel(prof)["settingsPage"] == "general" and panel(prof)["size"][0] == 448 and panel(prof)["fits"], timeout=5),
       f"{label}: 设置 → 通用: 420-wide card, panel fits its content ({panel(prof)})")
    h_general = panel(prof)["size"][1]
    ok(cmd(prof, "panel settings pairs").get("ok")
       and wait(lambda: panel(prof)["settingsPage"] == "pairs" and panel(prof)["fits"] and panel(prof)["size"][1] != h_general, timeout=5),
       f"{label}: 设置 → 配对: the panel's height follows the page ({h_general} → {panel(prof).get('size')})")
    ok(cmd(prof, "panel compose").get("ok") and wait(lambda: panel(prof)["tab"] == "compose" and panel(prof)["size"] == c0["size"], timeout=5),
       f"{label}: back on 传话 the panel has its old size ({c0['size']} → {panel(prof).get('size')})")
    cmd(prof, "panel close")
    ok(wait(lambda: not panel(prof)["open"], timeout=5), f"{label}: panel closed")


def header_title_check(prof, label):
    """The header title (给…传话 / 噜妹的记录 / 🧰 小工具 / ⚙️ 设置) is shown whole on the same line as the 传话 | 记录 | 小工具 |
    设置 pills (the 「设置」 pill is the word again; the pills are sized so the title keeps its room). Leaves the panel
    open on 设置."""
    for tab, name in (("compose", "传话"), ("history", "记录"), ("tools", "小工具"), ("settings", "设置")):
        ok(cmd(prof, "panel " + tab).get("ok") and wait(lambda: panel(prof)["tab"] == tab, timeout=5), f"{label}: panel on {name}")
        time.sleep(0.6)   # laid out
        c = panel(prof)
        ok(c["titleWhole"] and c["titleWidths"][1] > 0, f"{label}: the {name} title is not truncated (shown / natural width {c['titleWidths']})")
        if tab in ("compose", "history"):   # typical names: full size, not even shrunk
            ok(c["titleWidths"][0] >= c["titleWidths"][1] - 0.5, f"{label}: the {name} title is at full size ({c['titleWidths']})")
        if shots:
            os.makedirs(shots, exist_ok=True)
            cmd(prof, f"panel snapshot {os.path.abspath(shots)}/header-{label.replace(' ', '-').replace(',', '')}-{tab}.png")


def log_of(prof): return open(os.path.join(work, prof + ".log"), errors="replace").read()


code1, code2, code3 = new_code(), new_code(), new_code()
try:
    # --- Step 3: migration of a legacy single-pair profile; nothing changes for it ---
    prepare(A, {"role": "lulu", "pairCode": code1})                      # Ann: legacy hosted config, no mode
    prepare(B, {"role": "lumei", "pairCode": code1})                     # Bo: the other seat
    prepare(C, {"role": "lumei", "mode": "friend", "character": "lulu", "pairCode": code2})   # Cy: legacy friend
    cfg_before = subprocess.run(["defaults", "read", "lulupet." + A, "config"], capture_output=True, text=True).stdout
    ok(all(launch(p) for p in (A, B, C)), "launch A, B, C (hooks ready)")
    sa = state(A)
    ok(len(sa.get("pairs", [])) == 1 and sa.get("menuRows") == [] and sa.get("configMatchesPrimary") is True,
       f"migration: one pair, no 和谁玩 menu ({len(sa.get('pairs', []))} pairs, menuRows {sa.get('menuRows')}, configMatchesPrimary {sa.get('configMatchesPrimary')})")
    ok(sa.get("launch") == "paired" and sa["pairs"][0]["dir"] == "root" and sa["pairs"][0]["primary"] and sa.get("current") == 0,
       "migration: the one pair is the primary on the profile root's files")
    cfg_after = subprocess.run(["defaults", "read", "lulupet." + A, "config"], capture_output=True, text=True).stdout
    ok(cfg_before == cfg_after and cfg_before.strip() != "", "migration: the legacy `config` key is unchanged")
    ok(online(A, 0) and online(B, 0), "A and B see each other online")
    # phase 2: with one pair an explicit send is exactly today's (no picker, no picker log line)
    nb = len(received(B))
    r = cmd(A, "explicit text 一个人")
    ok(r.get("ok") and r.get("picker") is False and state(A).get("picker") is None, f"single pair: explicit text opens no picker ({r})")
    ok(wait(lambda: len(received(B)) > nb and received(B)[-1] == {"pair": 0, "kind": "text", "header": "噜噜说："}),
       f"single pair: B received 一个人 as 「噜噜说：」 ({received(B)[-1:]})")
    ok("picker:" not in log_of(A), "single pair: no picker log line")
    nb = len(received(B))
    ok(cmd(A, "send text 你好").get("ok"), "A send text 你好")
    ok(wait(lambda: len(received(B)) > nb and received(B)[-1] == {"pair": 0, "kind": "text", "header": "噜噜说："}),
       f"single pair: B received it as 「噜噜说：」 ({received(B)[-1:]})")
    # phase 3: with one pair the visitor's own pair never waits (B's text joins B's visit, as before)
    ok(wait(lambda: state(A)["visitor"] == "absent" and state(A)["home"] == "home" and state(B)["home"] == "home", timeout=40),
       "single pair: A's desk is quiet, both pets home")
    ok(cmd(B, "explicit visit").get("ok") and wait(lambda: state(A)["visitorPair"] == 0, timeout=20), "single pair: B's visitor is on A's desk")
    cmd(B, "send text 又来啦")
    ok(wait(lambda: any(b["pair"] == 0 and b["header"] == "噜妹说：" for b in state(A)["bubbles"]), timeout=10),
       f"single pair: B's text arrives while its visitor is here ({state(A)['bubbles']})")
    sa = state(A)
    ok(sa["waitingVisitors"] == [] and sa["visitorPair"] == 0, f"single pair: nothing waits, B's visitor stays ({sa['waitingVisitors']}, {sa['visitorPair']})")
    ok("waits for the visitor" not in log_of(A), "single pair: no 「waits for the visitor」 log line")
    cmd(A, "ack")
    ok(wait(lambda: state(A)["visitor"] == "absent", timeout=60), "single pair: B's visitor left")
    # phase 3: with one pair 记录 has no person switcher and the chat bar goes to that pair
    cmd(B, "send text 去看记录"); ok(wait(lambda: pairs(A)[0]["unread"] >= 1, timeout=10), "single pair: B's text is unread")
    ok(cmd(A, "history current").get("ok"), "single pair: open 记录")
    ok(wait(lambda: pairs(A)[0]["unread"] == 0, timeout=3), f"single pair: opening 记录 reads it (unread {pairs(A)[0]['unread']})")
    nr = len(received(A)); cmd(B, "send text 正在看")
    ok(wait(lambda: len(received(A)) > nr, timeout=10) and wait(lambda: pairs(A)[0]["unread"] == 0, timeout=3),
       f"single pair: a text arriving while 记录 is open is read (unread {pairs(A)[0]['unread']})")
    ok("history: pair 0 read on view" in log_of(A), "log: history: pair 0 read on view")
    c = panel(A)
    ok(c.get("tab") == "history" and c.get("switcher") == [] and c.get("chatTo") == 0 and c.get("viewed") == 0,
       f"single pair: no switcher, the chat bar goes to pair 0 ({c})")
    nb = len(received(B))
    ok(cmd(A, "chat text 一对一").get("ok") and wait(lambda: len(received(B)) > nb and received(B)[-1] == {"pair": 0, "kind": "text", "header": "噜噜说："}),
       f"single pair: the chat bar's text reaches B as 「噜噜说：」 ({received(B)[-1:]})")
    cmd(A, "panel close")
    ok(wait(lambda: not panel(A)["open"], timeout=5), "single pair: 记录 closed")
    # (read in 记录, B's bubbles are still on screen: dismissing them sends its visitor home)
    ok(wait(lambda: cmd(A, "ack").get("ok") and state(A)["visitor"] == "absent", timeout=60, step=2), "single pair: B's bubbles dismissed, its visitor left")
    ok("history: viewing" not in log_of(A), "single pair: no 「history: viewing」 log line")

    # --- Step 3b: the panel's 「设置」 tab (one pair): 420-wide card, height follows the settings, back on leaving ---
    panel_settings_check(A, "one pair")
    header_title_check(A, "one pair")
    cmd(A, "panel close")
    # unsaved 设置 edits keep the panel open on every tab (an outside click, a send); ✕ discards them
    ok(cmd(A, "panel settings general").get("ok") and cmd(A, "panel edit").get("ok")
       and wait(lambda: panel(A).get("settingsDirty") is True, timeout=5), f"dirty: an edit of 通用 is unsaved ({panel(A)})")
    header_title_check(A, "one pair, unsaved 设置")
    ok(cmd(A, "panel compose").get("ok") and cmd(A, "panel outside").get("ok"), "dirty: on 传话, a click outside")
    time.sleep(0.5)
    ok(panel(A)["open"] and panel(A)["tab"] == "compose" and panel(A)["settingsDirty"] is True,
       f"dirty: the panel stays open, the edit kept ({panel(A)})")
    nb = len(received(B))
    ok(cmd(A, "panel send 还在吗").get("ok") and wait(lambda: len(received(B)) > nb), "dirty: 传话 sends 还在吗 (B got it)")
    ok(panel(A)["open"] and panel(A)["settingsDirty"] is True, f"dirty: after the send the panel is still open, edit kept ({panel(A)})")
    cmd(A, "panel close")
    ok(wait(lambda: not panel(A)["open"], timeout=5), "dirty: ✕ closes it (the edit is dropped)")
    ok(cmd(A, "panel settings general").get("ok") and panel(A).get("settingsDirty") is False, "dirty: reopened, 设置 starts clean")
    ok(cmd(A, "panel compose").get("ok") and cmd(A, "panel outside").get("ok") and wait(lambda: not panel(A)["open"], timeout=5),
       "clean: an outside click on 传话 closes the panel as before")

    # --- Step 4: a friend added; a non-current pair's message plays in full ---
    r = cmd(A, "add " + code2 + " friend gen 小C")
    ok(r.get("ok"), f"A adds Cy as a friend (alias 小C) ({r.get('error', '')})")
    ok(wait(lambda: len(state(A).get("menuRows", [])) == 2, timeout=5), f"和谁玩 appears with 2 rows ({state(A).get('menuRows')})")
    sa = state(A)
    ok(len(sa["pairs"]) == 2 and sa["current"] == 0 and sa["pairs"][1]["dir"] == "pairs" and not sa["pairs"][1]["primary"],
       "2 pairs, the current one is still the first, the friend lives under pairs/")
    ok(online(C, 0) and online(A, 1), "A and C see each other online")
    h0 = pairs(A)[0]["historyCount"]
    ok(cmd(C, "send sticker hug").get("ok"), "C send sticker hug")
    ok(wait(lambda: received(A)[-1] == {"pair": 1, "kind": "sticker", "header": "小C说："}), f"A received the sticker from pair 1 as 「小C说：」 ({received(A)[-1:]})")
    p = pairs(A)
    ok(p[1]["unread"] == 1 and p[1]["historyCount"] >= 1 and p[1]["dir"] == "pairs" and p[0]["historyCount"] == h0,
       f"pair 1: 1 unread, in its own history; pair 0's history unchanged ({p})")
    ok(bubble_from(A, 1), "the sticker's bubble is on A's pet")
    cmd(A, "ack")
    ok(wait(lambda: pairs(A)[1]["unread"] == 0, timeout=5), "ack: pair 1 read")

    panel_settings_check(A, "two pairs")
    header_title_check(A, "two pairs")
    cmd(A, "panel close")

    if shots:
        os.makedirs(shots, exist_ok=True)
        cmd(A, "settings pairs")
        time.sleep(1.5)
        ok(cmd(A, f"snapshot {os.path.abspath(shots)}/settings-pairs.png").get("ok"), "snapshot: Settings 「配对」")
        ok(cmd(A, f"menu {os.path.abspath(shots)}/menu.png").get("ok"), "snapshot: 和谁玩 submenu (file written; see the docstring about blank menu captures)")
        cmd(A, "settings close")

    # --- Step 4b: Settings live in the panel's 「设置」 tab (every "open Settings" entry, hiding, hooks) ---
    ok(cmd(A, "settings pairs").get("ok"), "settings pairs")
    c = panel(A)
    ok(c["open"] and c["tab"] == "settings" and c["settingsPage"] == "pairs" and state(A)["settingsWindow"] is False,
       f"settings: 配对 opens in the panel, no window ({c})")
    serial = c["serial"]
    ok(cmd(A, "settings tools-entry").get("ok") and panel(A)["settingsPage"] == "tools" and panel(A)["open"] and panel(A)["serial"] == serial,
       f"settings: 小工具 「调时长…」 switches the open panel to 设置 → 小工具 in place ({panel(A)})")
    ok(cmd(A, "seatconfirm cancel").get("ok") and cmd(A, "settings general").get("ok"), "settings general, seat confirm = cancel")
    s0 = state(A)
    ch0, asks0 = s0["character"], s0["seatConfirmAsks"]
    other = "lumei" if ch0 == "lulu" else "lulu"
    cmd(A, "settings character " + other)
    ok(wait(lambda: state(A)["seatConfirmAsks"] == asks0 + 1, timeout=5) and state(A)["character"] == ch0
       and panel(A)["tab"] == "settings" and panel(A)["settingsDirty"] is False,
       f"settings: a cancelled 我的角色 move was asked once and changes nothing, 设置 stays open ({state(A)['seatConfirmAsks']} asks, {panel(A)})")
    # an applied 我的角色 change is saved at once: no false 「设置 ●」 (the dirty baseline follows); then back
    ok(cmd(A, "seatconfirm accept").get("ok") and cmd(A, "settings character " + other).get("ok")
       and wait(lambda: state(A)["character"] == other, timeout=5), f"settings: 我的角色 → {other} (accepted)")
    time.sleep(0.5)
    ok(panel(A)["open"] and panel(A)["settingsDirty"] is False, f"settings: the applied 我的角色 change leaves the draft clean ({panel(A)})")
    ok(cmd(A, "settings character " + ch0).get("ok") and wait(lambda: state(A)["character"] == ch0, timeout=5), f"settings: 我的角色 back to {ch0}")
    time.sleep(0.5)
    ok(panel(A)["settingsDirty"] is False, f"settings: …and clean again ({panel(A)})")
    cmd(A, "seatconfirm cancel")
    # a refused 保存 (the code is already another pair's) keeps the edit unsaved and 设置 open
    nrefused = log_of(A).count("re-pairing refused")
    ok(cmd(A, "panel edit taken 1").get("ok") and wait(lambda: panel(A)["settingsDirty"] is True, timeout=5),
       f"settings: 通用's code edited to pair 1's ({panel(A)})")
    ok(cmd(A, "panel save").get("ok") and wait(lambda: log_of(A).count("re-pairing refused") == nrefused + 1, timeout=5),
       "settings: 保存 is refused (the code is another pair's)")
    time.sleep(0.5)
    ok(panel(A)["open"] and panel(A)["tab"] == "settings" and panel(A)["settingsDirty"] is True and len(state(A)["pairs"]) == 2,
       f"settings: after the refused 保存 设置 stays open with the edit unsaved, both pairs kept ({panel(A)})")
    cmd(A, "settings close")
    ok(wait(lambda: not panel(A)["open"], timeout=5), "settings: closed (the refused edit is dropped)")
    # recording a shortcut releases the hotkeys; leaving the tab or closing 设置 registers them again
    ok(state(A)["hotkeysRegistered"] is True, "settings: hotkeys registered before recording")
    ok(cmd(A, "settings record").get("ok") and state(A)["hotkeysRegistered"] is False, "settings: recording a shortcut releases the hotkeys")
    ok(cmd(A, "panel compose").get("ok") and state(A)["hotkeysRegistered"] is True, "settings: switching away while recording re-registers the hotkeys")
    ok(cmd(A, "settings record").get("ok") and state(A)["hotkeysRegistered"] is False and panel(A)["tab"] == "settings",
       "settings: recording again (设置 is back on 通用)")
    cmd(A, "settings close")
    ok(wait(lambda: not panel(A)["open"], timeout=5) and state(A)["hotkeysRegistered"] is True, "settings: close while recording re-registers hotkeys")
    # an unsaved edit survives every rebuild of the panel (⌃⌥M; a pair switch keeps the 设置 tab)
    ok(cmd(A, "settings general").get("ok") and cmd(A, "panel edit").get("ok") and wait(lambda: panel(A)["settingsDirty"] is True, timeout=5),
       "settings: an unsaved 通用 edit")
    serial = panel(A)["serial"]
    ok(cmd(A, "compose").get("ok") and wait(lambda: panel(A)["serial"] > serial, timeout=5)
       and panel(A)["open"] and panel(A)["tab"] == "compose" and panel(A)["settingsDirty"] is True,
       f"settings: ⌃⌥M rebuilds the panel and it adopts the unsaved edit ({panel(A)})")
    header_title_check(A, "two pairs, unsaved 设置")
    ok(cmd(A, "settings pairs").get("ok") and panel(A)["settingsPage"] == "pairs", "settings: back on 设置 → 配对")
    serial = panel(A)["serial"]
    cmd(A, "current 1")
    ok(wait(lambda: state(A)["current"] == 1 and panel(A)["serial"] > serial, timeout=5)
       and panel(A)["open"] and panel(A)["tab"] == "settings" and panel(A)["settingsPage"] == "pairs",
       f"settings: a pair switch rebuilds the panel on 设置 → 配对 ({panel(A)})")
    serial = panel(A)["serial"]
    cmd(A, "current 0")
    ok(wait(lambda: state(A)["current"] == 0 and panel(A)["serial"] > serial and panel(A)["tab"] == "settings", timeout=5), "settings: back to pair 0, still on 设置")
    # hiding the pet moves 设置 (and its draft) to the window; 设置 in the panel takes it back (never both)
    ok(cmd(A, "settings general").get("ok") and cmd(A, "panel edit").get("ok") and wait(lambda: panel(A)["settingsDirty"] is True, timeout=5),
       "settings: an unsaved 通用 edit (again)")
    ok(cmd(A, "hide").get("ok") and wait(lambda: state(A)["settingsWindow"] is True and not panel(A)["open"], timeout=5)
       and state(A)["settingsWindowDirty"] is True,
       "settings: hiding the pet moves 设置 to the window, draft kept")
    ok(cmd(A, "show").get("ok") and state(A)["settingsWindow"] is True, "settings: shown again, the window stays")
    ok(cmd(A, "panel settings general").get("ok") and state(A)["settingsWindow"] is False and panel(A)["settingsDirty"] is True,
       f"settings: the panel's 设置 takes the window's Settings over, draft kept ({panel(A)})")
    cmd(A, "settings close")
    ok(wait(lambda: not state(A)["settingsWindow"] and not panel(A)["open"], timeout=5) and state(A)["hotkeysRegistered"],
       "settings: close leaves no window, no panel, hotkeys registered")
    # fullscreen auto-hide never pops the window (it would pull the user out of fullscreen): a clean 设置 closes with the
    # panel; unsaved edits are parked in memory and come back in the panel with the pet
    ok(cmd(A, "settings general").get("ok") and panel(A)["tab"] == "settings" and panel(A)["settingsDirty"] is False, "fullscreen: 设置 open, clean")
    ok(cmd(A, "fullscreen on").get("ok") and wait(lambda: not panel(A)["open"], timeout=5), "fullscreen on: the pet hides, the panel closes")
    time.sleep(0.5); sa = state(A)
    ok(sa["settingsWindow"] is False and sa["settingsParked"] is False, f"fullscreen: a clean 设置 just closes (no window, nothing parked)")
    ok(cmd(A, "fullscreen off").get("ok"), "fullscreen off")
    time.sleep(1); sa = state(A)
    ok(not sa["compose"]["open"] and sa["settingsWindow"] is False, "fullscreen off: nothing comes back for a clean 设置")
    ok(cmd(A, "settings general").get("ok") and cmd(A, "panel edit").get("ok") and wait(lambda: panel(A)["settingsDirty"] is True, timeout=5)
       and cmd(A, "settings pairs").get("ok") and panel(A)["settingsPage"] == "pairs" and panel(A)["settingsDirty"] is True,
       "fullscreen: an unsaved 通用 edit, 设置 on 配对")
    ok(cmd(A, "fullscreen on").get("ok") and wait(lambda: not panel(A)["open"], timeout=5), "fullscreen on (unsaved edit): the panel closes")
    time.sleep(0.5); sa = state(A)
    ok(sa["settingsWindow"] is False and sa["settingsParked"] is True, f"fullscreen: the unsaved edit is parked, no window ({sa['settingsWindow']}, {sa['settingsParked']})")
    ok("unsaved edits parked while fullscreen hides the pet" in log_of(A), "log: settings: unsaved edits parked while fullscreen hides the pet")
    ok(cmd(A, "fullscreen off").get("ok"), "fullscreen off (unsaved edit)")
    time.sleep(1); sa = state(A)
    ok(not sa["compose"]["open"] and sa["settingsWindow"] is False and sa["settingsParked"] is True,
       f"fullscreen off: the pet is back, no panel reopens by itself, the edit is still parked ({sa['compose'].get('open')}, {sa['settingsParked']})")
    ok(cmd(A, "compose").get("ok") and wait(lambda: panel(A)["open"], timeout=5), "fullscreen: ⌃⌥M opens the panel")
    c, sa = panel(A), state(A)
    ok(c["tab"] == "compose" and c["settingsDirty"] is True and sa["settingsParked"] is False and sa["settingsWindow"] is False,
       f"fullscreen: the new panel adopts the parked edit (设置 dot), nothing parked, no window ({c})")
    ok(cmd(A, "settings").get("ok") and panel(A)["tab"] == "settings" and panel(A)["settingsDirty"] is True,
       f"fullscreen: 设置 shows the unsaved edit ({panel(A)})")
    cmd(A, "settings close")
    ok(wait(lambda: not state(A)["settingsWindow"] and not panel(A)["open"], timeout=5) and state(A)["hotkeysRegistered"],
       "fullscreen: close leaves no window, no panel, hotkeys registered")

    # --- Step 5: a reply goes back to the pair it came from ---
    nb, nc = len(received(B)), len(received(C))
    cmd(C, "send text hi")
    ok(bubble_from(A, 1), "C's text is a bubble on A's pet")
    ok(cmd(A, "reply 1 收到").get("ok"), "A replies to pair 1's bubble")
    ok(wait(lambda: len(received(C)) > nc and received(C)[-1]["kind"] == "text" and received(C)[-1]["header"].endswith("回复说："), timeout=15),
       f"C received the reply as 「…回复说：」 ({received(C)[-1:]})")
    time.sleep(5)
    ok(len(received(B)) == nb, "B received nothing (the reply went to its own pair)")
    cmd(A, "ack")

    # --- Step 6: a send goes to the current pair only; a switch mid-trip ends the trip ---
    # (C's visitor has left and A's pet is home: the send below is a trip, not a meeting on A's desk)
    ok(wait(lambda: state(A).get("visitor") == "absent" and state(A).get("home") == "home", timeout=40), "A's desk is quiet again")
    nb, nc = len(received(B)), len(received(C))
    ok(cmd(A, "send text 给Bo").get("ok"), "A send text 给Bo")
    ok(wait(lambda: state(A).get("home") != "home", timeout=6, step=0.2), "A's pet sets off to Bo")
    # --- Step 7: switching ---
    cmd(A, "current 1")
    sa = state(A)
    ok(sa.get("current") == 1 and sa.get("menuRows", ["", ""])[1].startswith("✓ ") and not sa.get("menuRows", [""])[0].startswith("✓ "),
       f"current 1: the checkmark is on row 1 ({sa.get('menuRows')})")
    ok(wait(lambda: state(A).get("home") == "home" and state(A).get("tripPair") is None, timeout=3, step=0.2),
       "switching mid-trip brings the pet home and ends the trip")
    ok(wait(lambda: len(received(B)) > nb and received(B)[-1]["kind"] == "text"), "B received 给Bo")
    ok(len(received(C)) == nc, "C did not")
    nb, nc = len(received(B)), len(received(C))
    ok(cmd(A, "send text 给小C").get("ok"), "A send text 给小C (current 1)")
    ok(wait(lambda: len(received(C)) > nc and received(C)[-1] == {"pair": 0, "kind": "text", "header": "噜噜说："}), "C received 给小C")
    time.sleep(3)
    ok(len(received(B)) == nb, "B did not")
    # phase 2: an explicit send to a chosen pair (not the current one) — the pet's trip goes to that pair
    ok(wait(lambda: state(A).get("visitor") == "absent" and state(A).get("home") == "home", timeout=40), "A's pet is home from 小C")
    nb, nc = len(received(B)), len(received(C))
    ok(cmd(A, "sendto 0 text 指定给Bo").get("ok"), "A sendto 0 text 指定给Bo (current is 1)")
    ok(wait(lambda: state(A).get("home") != "home" and state(A).get("tripPair") == 0, timeout=6, step=0.2),
       f"A's pet sets off to pair 0 (tripPair {state(A).get('tripPair')})")
    ok(wait(lambda: len(received(B)) > nb and received(B)[-1] == {"pair": 0, "kind": "text", "header": "噜噜说："}),
       f"B received 指定给Bo as 「噜噜说：」 ({received(B)[-1:]})")
    time.sleep(3)
    ok(len(received(C)) == nc, "C did not (the current pair)")
    ok(cmd(B, "send poke").get("ok"), "B send poke")
    ok(wait(lambda: received(A)[-1]["pair"] == 0 and received(A)[-1]["kind"] == "poke" and "噜妹" in received(A)[-1]["header"]),
       f"A received B's poke from pair 0 (not current) as 噜妹 ({received(A)[-1:]})")

    # --- Step 7b: an explicit send with 2 pairs asks who (the recipient picker) ---
    def quiet(label):
        """A's desk is quiet and stays so: no visitor, the pet home, no partner message held back for a card (it would
        walk in later, in the middle of the next step). Bubbles are read on the way, so a visitor leaves after its
        short dwell instead of waiting out its 45 s stay (the old flake: B's poke held for the trip card walked in with
        an unread card right after 选人 and stayed ~53 s of the 60)."""
        def calm():
            cmd(A, "ack")
            s = state(A)
            return s.get("visitor") == "absent" and s.get("home") == "home" and s.get("awayQueued") == 0
        ok(wait(calm, timeout=60, step=1),
           f"{label} (visitor {state(A).get('visitor')}, home {state(A).get('home')}, tripPair {state(A).get('tripPair')}, awayQueued {state(A).get('awayQueued')})")

    cmd(A, "ack")
    cmd(A, "current 0")   # A's pet was still out at Bo's: the switch ends the trip, B's poke meanwhile walks in on a card now
    quiet("A's desk is quiet again")
    nb, nc = len(received(B)), len(received(C))
    r = cmd(A, "explicit poke")
    ok(r.get("ok") and r.get("picker") is True, f"explicit poke opens the picker ({r})")
    pk = state(A).get("picker") or {}
    rows = pk.get("rows", [])
    ok([x.get("name") for x in rows] == ["噜妹", "小C"] and [x.get("tag") for x in rows] == ["情侣", "朋友"],
       f"picker rows: 噜妹 情侣, 小C 朋友 ({[(x.get('name'), x.get('tag')) for x in rows]})")
    ok([x.get("current") for x in rows] == [True, False] and pk.get("selected") == 0 and [x.get("selected") for x in rows] == [True, False],
       f"the current pair is marked and preselected (selected {pk.get('selected')})")
    ok(all(x.get("online") is True for x in rows) and all(x.get("hasThumb") for x in rows), f"both online, both have a thumbnail ({rows})")
    ok(wait(lambda: [x.get("outfit") for x in (state(A).get("picker") or {}).get("rows", [])] == [state(B).get("outfit"), state(C).get("outfit")], timeout=10),
       f"each row wears the partner's current outfit ({[x.get('outfit') for x in rows]} vs B {state(B).get('outfit')}, C {state(C).get('outfit')})")
    if shots:
        ok(cmd(A, f"picker snapshot {os.path.abspath(shots)}/picker.png").get("ok"), "snapshot: the recipient picker")
    ok(cmd(A, "picker key esc").get("ok"), "picker key esc")
    ok(wait(lambda: state(A).get("picker") is None, timeout=3, step=0.2), "esc closes the picker")
    time.sleep(3)
    ok(len(received(B)) == nb and len(received(C)) == nc, "esc sends nothing (B and C received nothing new)")
    ok("picker: heart, 2 rows, preselected 0" in log_of(A) and "picker: cancelled" in log_of(A), "log: picker opened and cancelled")

    # 1. text: ↓ selects 小C, Enter sends; a second Enter sends nothing more
    nb, nc = len(received(B)), len(received(C))
    r = cmd(A, "explicit text 选人")
    ok(r.get("ok") and r.get("picker") is True, f"explicit text 选人 opens the picker ({r})")
    ok(cmd(A, "picker key down").get("ok") and (state(A).get("picker") or {}).get("selected") == 1, "picker key down selects row 1 (小C)")
    ok(cmd(A, "picker key enter").get("ok"), "picker key enter")
    cmd(A, "picker key enter")   # the picker is already gone: nothing (no second message)
    ok(wait(lambda: len(received(C)) > nc and received(C)[-1] == {"pair": 0, "kind": "text", "header": "噜噜说："}),
       f"C received 选人 ({received(C)[-1:]})")
    time.sleep(3)
    ok(len(received(C)) == nc + 1 and len(received(B)) == nb, f"Enter twice: C got exactly one, B none ({len(received(C)) - nc}, {len(received(B)) - nb})")
    ok(state(A).get("picker") is None, "the picker is closed")
    quiet("A's desk is quiet again (after 选人)")

    # 2. an intimate sticker: the 朋友 row can be picked like any row
    nb, nc = len(received(B)), len(received(C))
    r = cmd(A, "explicit sticker hug")
    ok(r.get("ok") and r.get("picker") is True, f"explicit sticker hug opens the picker ({r})")
    ok(cmd(A, "picker click 1").get("ok"), "picker click 1 (小C, 朋友)")
    ok(wait(lambda: len(received(C)) > nc and received(C)[-1]["kind"] == "sticker"), f"C (a friend pair) received the hug ({received(C)[-1:]})")
    ok(len(received(B)) == nb, "B did not")
    quiet("A's desk is quiet again (after hug)")

    # 3. Esc on a sticker sends nothing
    nb, nc = len(received(B)), len(received(C))
    ok(cmd(A, "explicit sticker missyou").get("picker") is True, "explicit sticker missyou opens the picker")
    ok(cmd(A, "picker key esc").get("ok"), "picker key esc")
    time.sleep(3)
    ok(len(received(B)) == nb and len(received(C)) == nc, "esc on a sticker: nothing sent")

    # 4. Esc on a text keeps the draft: compose reopens with it
    ok(cmd(A, "explicit text 草稿").get("picker") is True, "explicit text 草稿 opens the picker")
    ok(cmd(A, "picker key esc").get("ok"), "picker key esc")
    ok(wait(lambda: compose_of(state(A)) == {"open": True, "draft": "草稿"}, timeout=5, step=0.2),
       f"compose reopens with the draft ({state(A).get('compose')})")
    time.sleep(2)
    ok(len(received(B)) == nb and len(received(C)) == nc, "esc on a text: nothing sent")

    # 4b. ⌃⌥M while a 传话 picker asks: the picker is cancelled first and its text moves into the one compose it opens
    nb, nc = len(received(B)), len(received(C))
    ncancel = log_of(A).count("picker: cancelled")
    ok(cmd(A, "explicit text 接着写").get("picker") is True, "explicit text 接着写 opens the picker")
    ok(cmd(A, "compose").get("ok"), "the compose shortcut while the picker is open")
    sa = state(A)
    ok(sa.get("picker") is None and compose_of(sa) == {"open": True, "draft": "接着写"},
       f"the picker is gone and compose has its text (picker {sa.get('picker')}, compose {sa.get('compose')})")
    time.sleep(2)
    ok(compose_of(state(A)) == {"open": True, "draft": "接着写"}, f"no second compose replaces it ({state(A).get('compose')})")
    ok(log_of(A).count("picker: cancelled") == ncancel + 1, "log: the picker was cancelled once")
    ok(len(received(B)) == nb and len(received(C)) == nc, "the compose shortcut sends nothing")

    # 4d. a 传话 picker, then 去找TA (the 🍊 menu): the visit picker takes the text over and stays open; Esc gives it to compose
    ok(cmd(A, "explicit text 先别走").get("picker") is True, "explicit text 先别走 opens the picker")
    ok(cmd(A, "explicit visit").get("picker") is True, "explicit visit opens the visit picker")
    time.sleep(1)
    ok((state(A).get("picker") or {}).get("item") == "visit", f"the visit picker is still open ({state(A).get('picker')})")
    ok(cmd(A, "picker key esc").get("ok") and wait(lambda: state(A).get("picker") is None, timeout=3, step=0.2), "picker key esc")
    ok(wait(lambda: compose_of(state(A)) == {"open": True, "draft": "先别走"}, timeout=5, step=0.2),
       f"compose reopens with 先别走 ({state(A).get('compose')})")
    ok(len(received(B)) == nb and len(received(C)) == nc, "nothing sent")

    # 4c. a held (auto-repeat) Return, or one pressed before the picker was up, never sends
    ok(cmd(A, "explicit sticker missyou").get("picker") is True, "explicit sticker missyou opens the picker")
    ok(cmd(A, "picker key enter-repeat").get("ok") and cmd(A, "picker key enter-early").get("ok"), "picker key enter-repeat, enter-early")
    time.sleep(1)
    ok(state(A).get("picker") is not None, "a held / early Return leaves the picker open")
    ok(cmd(A, "picker key esc").get("ok") and wait(lambda: state(A).get("picker") is None, timeout=3, step=0.2), "picker key esc")
    time.sleep(2)
    ok(len(received(B)) == nb and len(received(C)) == nc, "a held / early Return sent nothing")

    # 5. a reminder: Enter sends to the preselected current pair (Bo)
    nb, nc = len(received(B)), len(received(C))
    ok(cmd(A, "explicit remind water").get("picker") is True, "explicit remind water opens the picker")
    ok(cmd(A, "picker key enter").get("ok"), "picker key enter")
    ok(wait(lambda: len(received(B)) > nb and received(B)[-1]["kind"] == "remind"), f"B received the reminder ({received(B)[-1:]})")
    ok(len(received(C)) == nc, "C did not")
    quiet("A's desk is quiet again (after the reminder)")

    # 6. 去找TA: the picked pair is visited
    ok(cmd(A, "explicit visit").get("picker") is True, "explicit visit opens the picker")
    ok(cmd(A, "picker click 1").get("ok"), "picker click 1 (小C)")
    ok(wait(lambda: state(A).get("tripPair") == 1, timeout=6, step=0.2), f"A's pet sets off to pair 1 (tripPair {state(A).get('tripPair')})")
    ok(wait(lambda: state(C).get("visitor") != "absent", timeout=20, step=0.5), f"A's pet arrives on C's desk ({state(C).get('visitor')})")
    quiet("A's desk is quiet again (after the visit)")

    # 7. a reply never asks
    nc = len(received(C))
    cmd(C, "send text 回我")
    ok(bubble_from(A, 1), "C's 回我 is a bubble on A's pet")
    ok(cmd(A, "reply 1 好").get("ok"), "A replies 好 to pair 1")
    ok(state(A).get("picker") is None, "the reply opened no picker")
    ok(wait(lambda: len(received(C)) > nc and received(C)[-1]["kind"] == "text" and received(C)[-1]["header"].endswith("回复说："), timeout=15),
       f"C received the reply ({received(C)[-1:]})")
    cmd(A, "ack")
    quiet("A's desk is quiet again (after the reply)")

    # 8. switching the current pair keeps an open picker open, with the same selection
    r = cmd(A, "explicit poke")
    ok(r.get("ok") and r.get("picker") is True and (state(A).get("picker") or {}).get("selected") == 0,
       f"explicit poke opens the picker, row 0 selected ({r})")
    cmd(A, "current 1")
    ok(wait(lambda: state(A).get("current") == 1, timeout=5, step=0.2), "current 1")
    pk = state(A).get("picker")
    ok(pk is not None and [x.get("current") for x in pk.get("rows", [])] == [False, True] and pk.get("selected") == 0,
       f"after current 1 the picker is still open: row 1 is current, row 0 still selected ({pk})")
    ok(cmd(A, "picker key esc").get("ok") and wait(lambda: state(A).get("picker") is None, timeout=3, step=0.2), "picker key esc")
    cmd(A, "current 0")
    ok(wait(lambda: state(A).get("current") == 0, timeout=5, step=0.2), "current 0 again")

    # 9. a presence change keeps it open: C quits, row 1 goes offline, same selection
    ok(online(A, 1), "A sees C online (before C quits)")
    r = cmd(A, "explicit poke")
    ok(r.get("picker") is True and ((state(A).get("picker") or {}).get("rows") or [{}, {}])[1].get("online") is True,
       f"explicit poke opens the picker; row 1 (小C) online ({state(A).get('picker')})")
    procs[C].send_signal(signal.SIGTERM)
    procs[C].wait(timeout=10)
    ok(wait(lambda: state(A)["picker"]["rows"][1]["online"] is False, timeout=30),
       f"C quit: row 1 goes offline in the open picker ({state(A).get('picker')})")
    pk = state(A).get("picker")
    ok(pk is not None and pk.get("selected") == 0 and len(pk.get("rows", [])) == 2, f"the picker is still open, row 0 still selected ({pk})")
    ok(cmd(A, "picker key esc").get("ok") and wait(lambda: state(A).get("picker") is None, timeout=3, step=0.2), "picker key esc")
    ok(launch(C), "C relaunched")
    ok(online(A, 1) and online(C, 0), "A and C see each other online again")

    # 10. a visitor from another pair (C, pair 1) sits on A's desk: picking Bo (pair 0) sends directly, no trip
    ok(cmd(C, "explicit visit").get("picker") is False, "C (one pair) explicit visit: no picker")
    ok(wait(lambda: state(A).get("visitor") != "absent" and state(A).get("visitorPair") == 1, timeout=25),
       f"C's pet is on A's desk, from pair 1 (visitor {state(A).get('visitor')}, visitorPair {state(A).get('visitorPair')})")
    nb, nc = len(received(B)), len(received(C))
    nd = log_of(A).count("send: direct to pair 0")
    ok(cmd(A, "explicit text 给Bo").get("picker") is True, "explicit text 给Bo opens the picker")
    ok((state(A).get("picker") or {}).get("selected") == 0, "row 0 (噜妹) is preselected")
    ok(cmd(A, "picker key enter").get("ok"), "picker key enter")
    ok(wait(lambda: len(received(B)) > nb and received(B)[-1] == {"pair": 0, "kind": "text", "header": "噜噜说："}),
       f"B received 给Bo as 「噜噜说：」 ({received(B)[-1:]})")
    sa = state(A)
    ok(sa.get("home") == "home" and sa.get("tripPair") is None and sa.get("visitor") != "absent",
       f"sent directly: A's pet stayed home, no trip, C's visitor still here (home {sa.get('home')}, tripPair {sa.get('tripPair')}, visitor {sa.get('visitor')})")
    ok(log_of(A).count("send: direct to pair 0") == nd + 1, "log: send: direct to pair 0")
    ok(len(received(C)) == nc, "C received nothing")
    quiet("A's desk is quiet again (C's visitor left)")

    # 11. a pair removed while the picker is open cancels it; nothing is sent
    code_tmp = new_code()
    ok(cmd(A, "add " + code_tmp + " friend gen 临时").get("ok") and wait(lambda: len(pairs(A)) == 3, timeout=5), "A adds a 3rd pair (临时)")
    nb, nc = len(received(B)), len(received(C))
    r = cmd(A, "explicit poke")
    ok(r.get("picker") is True and len((state(A).get("picker") or {}).get("rows", [])) == 3, f"explicit poke: the picker has 3 rows ({state(A).get('picker')})")
    ok(cmd(A, "remove 2 keep").get("ok"), "A removes pair 2 while the picker is open")
    ok(wait(lambda: state(A).get("picker") is None, timeout=3, step=0.2), "the picker closes within 3 s")
    ok(wait(lambda: len(pairs(A)) == 2, timeout=5), "2 pairs again")
    time.sleep(3)
    ok(len(received(B)) == nb and len(received(C)) == nc, "B and C received nothing new")

    # 12. privacy: no pair code in any tmp-mp-* log (stderr and the app's own log files)
    logs = [log_of(p) for p in (A, B, C)] + [open(f, errors="replace").read() for f in glob.glob(os.path.join(LOGS, "*tmp-mp-*"))]
    ok(all(logs[:3]) and "picker:" in logs[0], f"the logs were read ({len(logs)} files, A's has picker lines)")
    leaks = [c for c in (code1, code2, code_tmp) for t in logs if c in t or c[3:] in t]
    ok(not leaks, f"no pair code in any tmp-mp-* log ({len(leaks)} hits)")

    # --- Step 7c: 记录 person switcher ---
    cmd(A, "ack")
    cmd(A, "current 1"); nb = len(received(B)); nc = len(received(C))
    cmd(B, "send text 给记录"); ok(wait(lambda: pairs(A)[0]["unread"] >= 1), "B's text is unread on pair 0")
    ok(cmd(A, "history current").get("ok"), "open 记录 (current = C)")
    c = state(A).get("compose", {})
    ok(c.get("tab") == "history" and c.get("viewed") == 1 and [r["i"] for r in c.get("switcher") or []] == [0, 1] and (c.get("switcher") or [{}])[0].get("unread", 0) >= 1
       and [r["selected"] for r in c.get("switcher") or []] == [False, True] and c.get("chatTo") == 1,
       f"记录 opens on the current pair; the bar lists both, B with its unread ({c})")
    nr = len(received(A)); cmd(C, "send text 正看着C")
    ok(wait(lambda: len(received(A)) > nr, timeout=10) and wait(lambda: pairs(A)[1]["unread"] == 0, timeout=3) and pairs(A)[0]["unread"] >= 1,
       f"viewing C: C's text arriving is read, B's stays unread ({[p['unread'] for p in pairs(A)]})")
    ok(cmd(A, "history pick 0").get("ok") and state(A).get("compose", {}).get("viewed") == 0 and state(A).get("compose", {}).get("chatTo") == 0 and state(A).get("current") == 1,
       "picking B shows B's history; the current pair is still C")
    ok(wait(lambda: pairs(A)[0]["unread"] == 0, timeout=3) and (state(A).get("compose", {}).get("switcher") or [{}])[0].get("unread") == 0,
       f"picking B reads B (its badge gone) ({[p['unread'] for p in pairs(A)]})")
    rows = state(A).get("menuRows", [])
    ok(len(rows) == 2 and "噜妹" in rows[0] and not rows[0].rstrip()[-1:].isdigit(), f"和谁玩: B's row shows no unread count ({rows})")
    ok("history: viewing pair 0 (2 pairs)" in log_of(A), "log: history: viewing pair 0 (2 pairs)")
    ok(cmd(A, "chat text 记录回B").get("ok"), "chat bar sends while viewing B")
    ok(wait(lambda: len(received(B)) > nb and received(B)[-1]["kind"] == "text"), "B received the chat-bar text")
    time.sleep(3); ok(len(received(C)) == nc, "C received nothing (the chat bar follows the viewed pair)")
    ok(cmd(A, "historycard 0,0").get("ok") and state(A).get("compose", {}).get("viewed") == 0 and state(A).get("current") == 1, "a card of B's messages opens B's 记录")
    ok(cmd(A, "historycard 0,1").get("ok") and state(A).get("compose", {}).get("viewed") == 1, "a mixed card opens the current pair's 记录")
    # a long name in 记录's header: 4 characters at full size; 6 no longer fit, so they are cut in the middle rather
    # than squeezed below 12 pt (the old rule shrank them to 10.4 pt); the switcher row shows the name whole
    for name, whole in (("小可爱呀", True), ("小可爱呀宝贝", False)):
        cmd(A, "alias 1 " + name)
        ok(wait(lambda: pairs(A)[1]["name"] == name, timeout=5) and cmd(A, "history pick 1").get("ok"), f"pair 1 is now {name}, viewed")
        time.sleep(0.6)
        c = panel(A)
        w = c.get("titleWidths") or [0, 0]
        ok(c.get("viewed") == 1 and c.get("titleWhole") is whole and (w[0] >= w[1] - 0.5 if whole else w[0] < w[1] * 12 / 13 - 0.5),
           f"记录's title for {name}: {'whole at full size' if whole else 'cut, not squeezed'} (shown / natural width {w})")
    cmd(A, "alias 1 小C")
    ok(wait(lambda: pairs(A)[1]["name"] == "小C", timeout=5), "pair 1 is 小C again")
    cmd(A, "panel close")
    cmd(A, "ack")
    cmd(A, "current 0")
    quiet("A's desk is quiet again (after 记录)")

    # --- Step 7d: a second pair's visitor waits for the first ---
    # (B = pair 0, C = pair 1; B's visit also brings a text, so its visitor stays until A reads it)
    cmd(A, "ack"); ok(wait(lambda: state(A)["visitor"] == "absent" and state(A)["home"] == "home" and state(B)["home"] == "home", timeout=60),
                      "7d: A's desk is quiet, A's and B's pets home")
    ok(cmd(B, "explicit visit").get("ok") and wait(lambda: state(A)["visitorPair"] == 0, timeout=20), "B's visitor is on A's desk")
    cmd(B, "send text 先别走"); ok(wait(lambda: any(b["pair"] == 0 and b["header"] == "噜妹说：" for b in state(A)["bubbles"]), timeout=10), "B's text keeps its visitor here")
    cmd(C, "send text 排队中")
    ok(wait(lambda: state(A)["waitingVisitors"] == [1], timeout=10) and state(A)["visitorPair"] == 0, f"C waits behind B's visitor (not on the home pet) ({state(A)['waitingVisitors']})")
    ok("waits for the visitor (1 pair(s) waiting)" in log_of(A), "log: text waits for the visitor (1 pair(s) waiting)")
    time.sleep(2)
    ok(not any(b["pair"] == 1 for b in state(A)["bubbles"]), "no bubble from C yet")
    cmd(A, "ack")   # B's bubbles read → B's visitor leaves after its dwell
    ok(wait(lambda: state(A)["visitorPair"] == 1, timeout=30), "after B's visitor leaves, C's visitor walks in")
    ok(state(A)["waitingVisitors"] == [], "nobody waits any more")
    ok(wait(lambda: bubble_from(A, 1), timeout=10), "C's text is said by C's visitor")
    nb, nc = len(received(B)), len(received(C)); ok(cmd(A, "reply 1 收到排队").get("ok"), "A replies to C's bubble")
    ok(wait(lambda: len(received(C)) > nc and received(C)[-1]["header"].endswith("回复说：")), "the reply reaches C")
    time.sleep(2); ok(len(received(B)) == nb, "B received nothing")
    cmd(A, "ack"); ok(wait(lambda: state(A)["visitor"] == "absent", timeout=60), "C's visitor left")
    # stale: a wait longer than maxwait goes to the home pet, unread, under C's name
    ok(cmd(A, "visits maxwait 3").get("ok") and wait(lambda: state(B)["home"] == "home", timeout=30), "visits maxwait 3 (B's pet is home)")
    ok(cmd(B, "explicit visit").get("ok") and wait(lambda: state(A)["visitorPair"] == 0, timeout=20), "B visits again")
    cmd(B, "send text 再等等"); ok(wait(lambda: any(b["pair"] == 0 for b in state(A)["bubbles"]), timeout=10), "B's text keeps its visitor here")
    cmd(C, "send text 等太久"); ok(wait(lambda: state(A)["waitingVisitors"] == [1], timeout=10), "C waits again")
    # the limit fires on time while B's visitor is still here (no ack: B's unread text keeps it on the desk)
    ok(wait(lambda: state(A)["waitingVisitors"] == [] and any(b["pair"] == 1 and b["header"] == "小C说：" for b in state(A)["bubbles"]), timeout=12),
       f"a wait past maxwait → C's text on the home pet ({state(A)['bubbles']})")
    ok(state(A)["visitorPair"] == 0 and state(A)["visitor"] != "absent",
       f"…while B's visitor is still on the desk ({state(A)['visitorPair']}, {state(A)['visitor']})")
    ok("waited over 3 s: shown on the home pet" in log_of(A), "log: waited over 3 s: shown on the home pet")
    ok(pairs(A)[1]["unread"] >= 1, "the late text is still unread")
    nc = len(received(C)); ok(cmd(A, "reply 1 晚到也回").get("ok"), "A replies to C's late bubble")
    ok(wait(lambda: len(received(C)) > nc and received(C)[-1]["header"].endswith("回复说：")), "the late bubble's reply reaches C")
    cmd(A, "ack"); ok(wait(lambda: state(A)["visitor"] == "absent", timeout=60), "B's visitor left")
    time.sleep(2); sa = state(A)
    ok(sa["visitorPair"] != 1 and sa["waitingVisitors"] == [], f"C's visitor never walked in late ({sa['visitorPair']}, {sa['waitingVisitors']})")
    ok(cmd(A, "visits maxwait 120").get("ok"), "visits maxwait 120")
    cmd(A, "ack")
    quiet("A's desk is quiet again (after the queue)")

    # --- Step 8: removing the primary promotes the next pair ---
    cmd(A, "ack")
    cmd(A, "eyedrop")
    # pair 0 (B) waits behind C's visitor when it is removed: it never walks in
    ok(wait(lambda: state(C)["home"] == "home", timeout=30), "C's pet is home")
    ok(cmd(C, "explicit visit").get("ok") and wait(lambda: state(A)["visitorPair"] == 1, timeout=20), "C's visitor is on A's desk")
    cmd(C, "send text 陪你"); ok(wait(lambda: any(b["pair"] == 1 for b in state(A)["bubbles"]), timeout=10), "C's text keeps its visitor here")
    cmd(B, "send text 我在排队"); ok(wait(lambda: state(A)["waitingVisitors"] == [0], timeout=10), "B (pair 0) waits behind C's visitor")
    h1 = pairs(A)[1]["historyCount"]
    ok(cmd(A, "settings pairs").get("ok") and panel(A)["open"] and panel(A)["tab"] == "settings", "Settings 「配对」 open (in the panel) before 解除")
    ok(cmd(A, "remove 0 keep").get("ok"), "A removes pair 0 (Bo, keep the chat)")
    ok(wait(lambda: len(pairs(A)) == 1, timeout=10), "one pair left")
    ok(not panel(A)["open"] and state(A)["settingsWindow"] is False, f"解除 closes the panel's 设置 ({panel(A)})")
    time.sleep(3)
    sa = state(A)
    ok(sa["waitingVisitors"] == [] and not any(b["header"] == "噜妹说：" for b in sa["bubbles"]),
       f"remove waiting pair → nothing walks in ({sa['waitingVisitors']}, {sa['bubbles']}, visitor {sa['visitor']})")
    ok("waiting message(s) of a removed pair dropped" in log_of(A), "log: the removed pair's waiting message dropped")
    sa = state(A)
    p0 = sa["pairs"][0]
    ok(p0["primary"] and p0["dir"] == "root" and p0["historyCount"] == h1 and sa.get("configMatchesPrimary") is True and sa.get("current") == 0,
       f"Cy is the primary now: on the root files, same history ({h1} → {p0['historyCount']}), `config` follows")
    ok(wait(lambda: state(A).get("eyedropsTarget") == "primary", timeout=5), f"eye drops sync with the new primary ({state(A).get('eyedropsTarget')})")
    archived = glob.glob(os.path.join(SUPPORT, A, "pairs", "*", "history.jsonl"))
    ok(len(archived) >= 1, f"the old primary's history is archived under pairs/<id>/ ({len(archived)})")
    ok("eyedrops: primary changed, local copy re-published" in log_of(A), "log: eyedrops re-published to the new primary")
    procs[A].send_signal(signal.SIGTERM)
    procs[A].wait(timeout=10)
    ok(launch(A), "A restarted")
    sa = state(A)
    ok(len(sa.get("pairs", [])) == 1 and sa.get("current") == 0 and sa["pairs"][0]["dir"] == "root" and sa.get("configMatchesPrimary") is True,
       "after the restart: one pair, current 0, root files, `config` is the primary's")
    ok(online(A, 0) and online(C, 0), "A and C online again")
    nc = len(received(C))
    cmd(C, "send text 还在吗")
    ok(wait(lambda: received(A)[-1:] == [{"pair": 0, "kind": "text", "header": "小C说："}]), "after the restart C's text arrives (alias kept)")
    cmd(A, "send text 在")
    ok(wait(lambda: len(received(C)) > nc and received(C)[-1]["kind"] == "text"), "…and A's reaches C")

    # --- Step 8b: the viewed pair is removed while 记录 shows it: back to the current pair, nothing sent to the removed one ---
    code_v = new_code()
    ok(cmd(A, "add " + code_v + " friend gen 要删").get("ok") and wait(lambda: len(pairs(A)) == 2, timeout=5), "A adds a 2nd pair (要删)")
    ok(cmd(A, "history current").get("ok") and cmd(A, "history pick 1").get("ok"), "记录 open, pair 1 (要删) picked")
    c = panel(A)
    ok(c.get("viewed") == 1 and c.get("chatTo") == 1 and state(A).get("current") == 0, f"记录 shows pair 1; the current pair is 0 ({c})")
    ok(cmd(A, "remove 1 keep").get("ok") and wait(lambda: len(pairs(A)) == 1, timeout=10), "A removes pair 1 while 记录 shows it")
    ok(wait(lambda: panel(A).get("viewed") == 0, timeout=5), f"记录 falls back to the current pair ({panel(A)})")
    c = panel(A)
    ok(c.get("open") and c.get("tab") == "history" and c.get("chatTo") == 0 and c.get("switcher") == [],
       f"the panel stays open on 记录, no switcher with one pair, the chat bar answers pair 0 ({c})")
    nb, nc = len(received(B)), len(received(C))
    ok(cmd(A, "chat text 已删").get("ok"), "chat text 已删 after the removal")
    ok(wait(lambda: len(received(C)) > nc and received(C)[-1]["kind"] == "text"), "it went to the pair shown now (C)")
    time.sleep(3); ok(len(received(B)) == nb, "B received nothing")
    cmd(A, "panel close")

    # --- Step 9: at most 5; a duplicate is refused; quitting with 5 pairs is quick ---
    adds = [cmd(A, "add " + new_code() + " friend gen -") for _ in range(4)]
    ok(all(r.get("ok") for r in adds) and len(pairs(A)) == 5, f"4 more pairs: 5 in all ({[r.get('error') for r in adds]})")
    r = cmd(A, "add " + new_code() + " friend gen -")
    ok(not r.get("ok") and r.get("error") == "full", f"a 6th is refused: full ({r})")
    r = cmd(A, "add " + code2 + " friend gen -")
    ok(not r.get("ok") and r.get("error") == "duplicate", f"an existing code is refused: duplicate ({r})")
    time.sleep(3)
    # The relay stops answering (SIGSTOP: connections are accepted, nothing comes back), so every sign-off runs into
    # its 1.5 s timeout: one shared deadline ≈ 1.5 s, one after another would be 7.5 s.
    server.send_signal(signal.SIGSTOP)
    t0 = time.time()
    procs[A].send_signal(signal.SIGTERM)
    try: procs[A].wait(timeout=15)
    except subprocess.TimeoutExpired: pass
    dt = time.time() - t0
    server.send_signal(signal.SIGCONT)
    ok(1.2 < dt < 2.5, f"quit with 5 pairs and an unresponsive relay took {dt:.2f} s (one shared 1.5 s deadline, < 2.5 s)")

    # --- Step 10: a fresh install ---
    prepare(D)
    ok(launch(D), "launch D (no config)")
    ok(state(D).get("launch") == "welcome", "D starts at the welcome window")
    ok(cmd(D, "welcome solo lumei").get("ok"), "D chooses 一个人 (噜妹)")
    sd = state(D)
    ok(sd.get("launch") == "solo" and sd.get("pairs") == [] and sd.get("menuRows") == [], f"D is solo with no pairs ({sd.get('launch')})")
    ok(cmd(D, "panel tools").get("ok") and cmd(D, "panel settings general").get("ok")
       and wait(lambda: panel(D).get("size", [0])[0] == 448 and panel(D).get("fits"), timeout=5),
       f"solo: 表情 | 小工具 | 设置, 设置 is the 420-wide card ({panel(D)})")
    ok(cmd(D, "panel edit").get("ok") and cmd(D, "panel compose").get("ok") and cmd(D, "panel outside").get("ok"),
       "solo: edit 通用, then a click outside on 表情")
    time.sleep(0.5)
    ok(panel(D)["open"] and panel(D)["settingsDirty"] is True, f"solo: unsaved edit keeps the panel open ({panel(D)})")
    ok(cmd(D, "panel save").get("ok") and wait(lambda: not panel(D)["open"], timeout=5), "solo: 保存 closes the panel")
    ok(cmd(D, "panel settings general").get("ok") and panel(D)["settingsDirty"] is False
       and cmd(D, "panel compose").get("ok") and cmd(D, "panel outside").get("ok") and wait(lambda: not panel(D)["open"], timeout=5),
       f"solo: after 保存 the draft is clean and an outside click closes the panel again ({panel(D)})")
    ok(state(D).get("launch") == "solo", "solo: still solo after 保存")
    r1, r2 = cmd(D, "add " + code3 + " friend gen -"), cmd(B, "add " + code3 + " friend join -")
    ok(r1.get("ok") and r2.get("ok"), f"D adds a friend, B joins it ({r1.get('error', '')}{r2.get('error', '')})")
    sd = state(D)
    ok(sd.get("launch") == "paired" and len(sd.get("pairs", [])) == 1 and sd.get("character") == "lumei", "D: 1 pair, still 噜妹")
    ok(len(pairs(B)) == 2 and state(B).get("current") == 0, "B: 2 pairs, current unchanged")
    ok(online(D, 0) and online(B, 1), "B and D see each other online")
    nb = len(received(B))
    ok(cmd(D, "send text 你好呀").get("ok"), "D send text")
    ok(wait(lambda: len(received(B)) > nb and received(B)[-1]["pair"] == 1 and received(B)[-1]["kind"] == "text") and state(B).get("current") == 0,
       f"B received D's text on pair 1, current pair unchanged ({received(B)[-1:]})")

    # A reply to a pair removed meanwhile is dropped (never goes to another pair)
    cmd(B, "ack")
    nd = len(received(D))
    cmd(D, "send text 等你回")
    ok(bubble_from(B, 1), "D's text is a bubble on B's pet")
    b0 = pairs(B)[0]["historyCount"]
    ok(cmd(B, "remove 1 keep").get("ok") and wait(lambda: len(pairs(B)) == 1, timeout=10), "B removes the pair with D")
    r = cmd(B, "reply last 晚了")
    time.sleep(5)
    ok(len(received(D)) == nd and pairs(B)[0]["historyCount"] == b0,
       f"a reply to the removed pair's bubble goes nowhere (bubble still there: {r.get('ok')}; D +{len(received(D)) - nd}, B pair 0 history {b0} → {pairs(B)[0]['historyCount']})")

    # Final review I1: a pair removed with its chat wiped and added again records its history again
    ok(cmd(B, "add " + code3 + " friend join -").get("ok") and wait(lambda: len(pairs(B)) == 2, timeout=10), "B adds D's pair back")
    ok(cmd(B, "remove 1 wipe").get("ok") and wait(lambda: len(pairs(B)) == 1, timeout=10), "B removes it again, wiping the chat")
    ok(cmd(B, "add " + code3 + " friend join -").get("ok") and wait(lambda: len(pairs(B)) == 2, timeout=10), "…and adds it back once more")
    ok(online(B, 1), "B and D see each other online again")
    nb = len(received(B))
    ok(cmd(D, "send text 又见面了").get("ok"), "D send text")
    ok(wait(lambda: len(received(B)) > nb and received(B)[-1]["pair"] == 1), "B received it on pair 1")
    ok(wait(lambda: pairs(B)[1]["historyCount"] == 1, timeout=5),
       f"after the wipe only the new message is in that pair's history ({pairs(B)[1]['historyCount']})")

    # Removing the last pair: back to the welcome window in a new process
    old_pid = (readies(D)[-1:] or [{}])[0].get("pid")
    n = len(readies(D))
    ok(cmd(D, "remove 0 keep").get("ok"), "D removes its only pair")
    # (`poll` reaps the old process: a zombie still answers the relaunch's `kill -0`; launchd reaps at once)
    ok(wait(lambda: procs[D].poll() is not None and len(readies(D)) > n, timeout=10, step=0.2), "within 10 s a new tmp-mp-d process is up")
    new_pid = readies(D)[-1].get("pid")
    alive = subprocess.run(["pgrep", "-f", "--", "--profile tmp-mp-d"], capture_output=True, text=True).stdout.split()
    ok(new_pid != old_pid and str(new_pid) in alive, f"…a different process ({old_pid} → {new_pid})")
    ok(state(D).get("launch") == "welcome", "…and it starts at the welcome window")
finally:
    cleanup()

fails = [n for good, n in results if not good]
print(f"{len(results) - len(fails)} passed, {len(fails)} failed")
sys.exit(1 if fails else 0)
