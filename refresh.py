"""
FPL Edge - data refresh script
==============================
Pulls everything the dashboard needs from the official FPL API, plus results, team xG and
closing odds from football-data.co.uk, links them together, and writes data/fpl_data.js
which index.html loads. Those two are the only sources it downloads from. A few static
past-season blocks (other-league priors, past Premier League non-penalty xG, last season's
team and player stat leaderboards) are read from a local data/fotmob_snapshot.json when that
file exists; it is not distributed with this repository, and without it those blocks are
simply empty.

Run it by double-clicking refresh.bat, or from a terminal:  python refresh.py
The first interactive run asks for your FPL team ID and saves it in config.json (git-ignored).
Without an ID everything still works except the My Team screens. No API keys are needed.
Optional:  python refresh.py --team 1234567     (sets and saves your FPL team ID)
           python refresh.py --quick            (skip per-player FPL history; faster)

Fails safely: if the FPL API cannot be read, nothing is written and the last good data file
stays (exit code 1); if football-data.co.uk cannot be read, the previous file's block is
reused and marked stale.

Standard library only - nothing to install.
"""
import csv
import gzip
import io
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "data")
CACHE_DIR = os.path.join(DATA_DIR, "cache")
CONFIG_PATH = os.path.join(ROOT, "config.json")
OUT_JS = os.path.join(DATA_DIR, "fpl_data.js")
OUT_JSON = os.path.join(DATA_DIR, "fpl_data.json")

FPL = "https://fantasy.premierleague.com/api"
UA = "fpl-edge-refresh/1.0"  # names this script honestly; both sources are public and need no API key
FD = "https://football-data.co.uk"
FD_PAST_SEASONS = 5   # finished seasons of results kept (small files, cached for good); the model uses the last three
FD_ALIASES = {"manunited": "manutd", "tottenham": "spurs"}  # football-data name -> FPL name where a prefix match fails
# Optional local file of past-season Fotmob statistics, read by fotmob_from_snapshot when present. This script
# downloads nothing from Fotmob; the file is git-ignored and not distributed with the repository.
FM_SNAPSHOT = os.path.join(DATA_DIR, "fotmob_snapshot.json")


# ----------------------------------------------------------------------------- helpers
def log(msg):
    print(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}", flush=True)


def norm(s):
    """lowercase, strip accents and non-alphanumerics"""
    if not s:
        return ""
    s = unicodedata.normalize("NFKD", str(s))
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]", "", s.lower())


def fetch(url, retries=3, headers=None, quiet=False):
    """GET url, transparently gunzip, return bytes. Raises on final failure."""
    hdrs = {"User-Agent": UA, "Accept": "*/*"}
    if headers:
        hdrs.update(headers)
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=hdrs)
            with urllib.request.urlopen(req, timeout=40) as r:
                b = r.read()
            if b[:2] == b"\x1f\x8b":
                b = gzip.decompress(b)
            return b
        except urllib.error.HTTPError as e:
            last = e
            if e.code in (401, 403, 404):
                break
            time.sleep(1.5 * (attempt + 1))
        except Exception as e:  # network hiccup
            last = e
            time.sleep(1.5 * (attempt + 1))
    if not quiet:
        log(f"  ! failed {url}: {last}")
    raise RuntimeError(f"fetch failed: {url} ({last})")


def fetch_json(url, **kw):
    return json.loads(fetch(url, **kw).decode("utf-8"))


def load_config():
    cfg = {"team_id": None}
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                cfg.update(json.load(f))
        except Exception:
            pass
    return cfg


def save_config(cfg):
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)


def num(v):
    try:
        if v is None or v == "":
            return None
        return float(v)
    except Exception:
        return None


# ----------------------------------------------------------------------------- FPL
ELEMENT_DROP = {"photo", "region", "has_temporary_code", "special", "removed", "squad_number",
                "team_join_date", "birth_date", "scout_risks"}


def fetch_fpl(team_id, quick=False):
    log("FPL: bootstrap-static")
    boot = fetch_json(f"{FPL}/bootstrap-static/")
    log("FPL: fixtures")
    fixtures = fetch_json(f"{FPL}/fixtures/")

    events = boot["events"]
    current = next((e["id"] for e in events if e["is_current"]), None)
    nxt = next((e["id"] for e in events if e["is_next"]), None)
    finished_gws = [e["id"] for e in events if e["finished"]]

    elements = []
    for p in boot["elements"]:
        q = {k: v for k, v in p.items() if k not in ELEMENT_DROP}
        elements.append(q)

    # per-player history (this season per-GW + last seasons) ------------------
    summaries = {}
    if not quick:
        ids = [p["id"] for p in elements]
        log(f"FPL: per-player history for {len(ids)} players (this takes ~30-60s)")
        done = [0]

        def one(pid):
            for attempt in range(3):
                try:
                    d = fetch_json(f"{FPL}/element-summary/{pid}/", quiet=True)
                    hist = []
                    for h in d.get("history", []):
                        hist.append({
                            "gw": h["round"], "fix": h["fixture"], "opp": h["opponent_team"],
                            "home": h["was_home"], "min": h["minutes"], "pts": h["total_points"],
                            "g": h["goals_scored"], "a": h["assists"], "cs": h["clean_sheets"],
                            "gc": h["goals_conceded"], "og": h["own_goals"], "ps": h["penalties_saved"],
                            "pm": h["penalties_missed"], "yc": h["yellow_cards"], "rc": h["red_cards"],
                            "sv": h["saves"], "bonus": h["bonus"], "bps": h["bps"],
                            "xg": num(h.get("expected_goals")), "xa": num(h.get("expected_assists")),
                            "xgi": num(h.get("expected_goal_involvements")),
                            "xgc": num(h.get("expected_goals_conceded")),
                            "dc": h.get("defensive_contribution"), "cbi": h.get("clearances_blocks_interceptions"),
                            "tkl": h.get("tackles"), "rec": h.get("recoveries"),
                            "starts": h.get("starts"), "inf": num(h.get("influence")),
                            "cre": num(h.get("creativity")), "thr": num(h.get("threat")),
                            "ict": num(h.get("ict_index")), "val": h.get("value"),
                            "sel": h.get("selected"), "tin": h.get("transfers_in"),
                            "tout": h.get("transfers_out"), "hs": h.get("team_h_score"),
                            "as": h.get("team_a_score"), "ko": h.get("kickoff_time"),
                        })
                    past = []
                    for h in d.get("history_past", []):
                        past.append({
                            "season": h["season_name"], "min": h["minutes"], "pts": h["total_points"],
                            "g": h["goals_scored"], "a": h["assists"], "cs": h["clean_sheets"],
                            "gc": h["goals_conceded"], "yc": h["yellow_cards"], "rc": h["red_cards"],
                            "sv": h["saves"], "bonus": h["bonus"], "bps": h["bps"],
                            "xg": num(h.get("expected_goals")), "xa": num(h.get("expected_assists")),
                            "xgc": num(h.get("expected_goals_conceded")),
                            "dc": h.get("defensive_contribution"), "cbi": h.get("clearances_blocks_interceptions"),
                            "tkl": h.get("tackles"), "rec": h.get("recoveries"), "starts": h.get("starts"),
                            "start_cost": h.get("start_cost"), "end_cost": h.get("end_cost"),
                            "pm": h.get("penalties_missed"), "ps": h.get("penalties_saved"),
                            "og": h.get("own_goals"),
                        })
                    return pid, {"h": hist, "past": past}
                except Exception:
                    time.sleep(1 + attempt)
            return pid, None

        with ThreadPoolExecutor(max_workers=8) as ex:
            for pid, s in ex.map(one, ids):
                if s is not None:
                    summaries[pid] = s
                done[0] += 1
                if done[0] % 100 == 0:
                    log(f"  ... {done[0]}/{len(ids)}")
        log(f"FPL: got history for {len(summaries)} players")

    # entry (your team) -------------------------------------------------------
    entry = None
    if team_id:
        try:
            log(f"FPL: loading team {team_id}")
            info = fetch_json(f"{FPL}/entry/{team_id}/")
            hist = fetch_json(f"{FPL}/entry/{team_id}/history/")
            transfers = fetch_json(f"{FPL}/entry/{team_id}/transfers/")
            picks = None
            picks_event = None
            # try the current GW first, then walk back
            for gw in [g for g in [current, (current or 1) - 1, (current or 2) - 2] if g and g >= 1]:
                try:
                    picks = fetch_json(f"{FPL}/entry/{team_id}/event/{gw}/picks/", quiet=True)
                    picks_event = gw
                    break
                except Exception:
                    continue
            entry = {
                "id": team_id, "info": info, "history": hist, "transfers": transfers,
                "picks": picks, "picks_event": picks_event,
            }
            log(f"FPL: team '{info.get('name')}' loaded (picks from GW{picks_event})")
        except Exception as e:
            log(f"FPL: could not load team {team_id}: {e}")
            entry = {"id": team_id, "error": str(e)}

    gc = boot.get("game_config", {})
    return {
        "events": [{k: e.get(k) for k in (
            "id", "name", "deadline_time", "finished", "data_checked", "is_previous", "is_current",
            "is_next", "average_entry_score", "highest_score", "most_captained", "most_selected",
            "most_transferred_in", "top_element", "chip_plays", "transfers_made")} for e in events],
        "current_event": current, "next_event": nxt, "finished_events": finished_gws,
        "teams": boot["teams"],
        "element_types": boot["element_types"],
        "elements": elements,
        "fixtures": fixtures,
        "chips": boot.get("chips", []),
        "scoring": gc.get("scoring", {}),
        "rules": gc.get("rules", {}),
        "price_change_deadlines": gc.get("settings", {}).get("price_change_deadlines", []),
        "total_players": boot.get("total_players"),
        "summaries": summaries,
        "entry": entry,
    }


# ----------------------------------------------------------------------------- optional local snapshot
FM_SNAPSHOT_KEYS = ("snapshot_from", "season", "prev_season", "teams", "team_map", "player_map", "priors",
                    "pl_seasons", "stats_prev")


def fotmob_from_snapshot(fpl_events):
    """The data file's fotmob block. Nothing is downloaded for it: ok is false, the static past-season blocks
    (team and player id maps, other-league priors, PL season non-penalty xG, last season's stat leaderboards) come
    from the local data/fotmob_snapshot.json when that file exists, and the current-season parts (matches, stat
    leaderboards, club schedules) are empty. model.js reads each block only where present, so without the file
    the model runs on FPL and football-data.co.uk alone. The snapshot belongs to one season (its team map holds
    that season's FPL team ids and its priors are the season before's numbers), so it is used only while the FPL
    game is in that season."""
    fm = {"ok": False, "off_reason": "not downloaded: past-season blocks come only from a local snapshot file",
          "errors": [], "matches": [], "stats": {"players": {}, "teams": {}}, "schedules": {}, "priors": {},
          "pl_seasons": {}}
    if not os.path.exists(FM_SNAPSHOT):
        log("Fotmob snapshot: none (data/fotmob_snapshot.json is optional); no other-league priors or "
            "last-season team stats")
        return fm
    try:
        with open(FM_SNAPSHOT, "r", encoding="utf-8") as f:
            snap = json.load(f)
        if not isinstance(snap, dict):
            raise ValueError("not a JSON object")
    except Exception as e:
        log(f"Fotmob snapshot: could not be read ({e}); no other-league priors or last-season team stats")
        fm["errors"].append(f"snapshot: {e}")
        return fm
    first = next((e.get("deadline_time") for e in (fpl_events or []) if e.get("deadline_time")), None)
    fpl_year = None
    try:
        d = datetime.fromisoformat(first.replace("Z", "+00:00"))
        fpl_year = d.year if d.month >= 7 else d.year - 1
    except Exception:
        pass
    snap_year = str(snap.get("season") or "")[:4]
    if fpl_year is not None and snap_year != str(fpl_year):
        log(f"Fotmob snapshot: it is for {snap.get('season')}, not the FPL season starting {fpl_year}, "
            f"so it is not used")
        fm["errors"].append(f"snapshot is for season {snap.get('season')}, FPL season starts {fpl_year}: not used")
        return fm
    for k in FM_SNAPSHOT_KEYS:
        if k in snap:
            fm[k] = snap[k]
    log(f"Fotmob snapshot: past-season blocks from the {snap.get('snapshot_from')} snapshot: "
        f"{len(fm['priors'])} other-league priors, {len(fm['pl_seasons'])} PL season npxG, "
        f"{len(fm.get('player_map') or {})} players and {len(fm.get('team_map') or {})} clubs mapped")
    return fm


# ----------------------------------------------------------------------------- football-data.co.uk
def fd_season_codes(n_past):
    """Season codes the way football-data.co.uk writes them ('2627' = 2026/27), current season first."""
    now = datetime.now()
    start = now.year if now.month >= 7 else now.year - 1
    return [f"{str(y)[2:]}{str(y + 1)[2:]}" for y in range(start, start - n_past - 1, -1)]


def fd_parse_csv(raw, name_to_id, results=True):
    """Rows from a football-data.co.uk CSV: date, teams (FPL ids where the club is in the league now), goals,
    xG where the file has it, and one set of prices: market-average closing first, Bet365 closing, then pre-match."""
    text = raw.decode("utf-8-sig", errors="replace")
    rows = []
    for r in csv.DictReader(io.StringIO(text)):
        if not r.get("HomeTeam") or (r.get("Div") or "E0") != "E0":
            continue
        if results and r.get("FTHG") in (None, ""):
            continue
        try:
            d = datetime.strptime(r["Date"].strip(), "%d/%m/%Y").strftime("%Y-%m-%d")
        except Exception:
            d = None
        row = {"d": d, "hn": r["HomeTeam"].strip(), "an": r["AwayTeam"].strip(),
               "h": name_to_id(r["HomeTeam"]), "a": name_to_id(r["AwayTeam"])}
        if results:
            row["hg"] = num(r.get("FTHG"))
            row["ag"] = num(r.get("FTAG"))
            if num(r.get("HxG")) is not None:
                row["hxg"] = num(r.get("HxG"))
                row["axg"] = num(r.get("AxG"))
        for pre in (("AvgC", "B365C", "Avg", "B365") if results else ("Avg", "B365")):
            h, dd, a = num(r.get(pre + "H")), num(r.get(pre + "D")), num(r.get(pre + "A"))
            if h and dd and a:
                o = {"src": pre, "h": h, "d": dd, "a": a}
                ov, un = num(r.get(pre + ">2.5")), num(r.get(pre + "<2.5"))
                if ov and un:
                    o["o25"] = ov
                    o["u25"] = un
                row["o"] = o
                break
        rows.append(row)
    return rows


def fd_cache_upcoming(rows, fpl_events, fpl_fixtures):
    """Keep the upcoming-odds rows per gameweek under data/cache/fd_upcoming_<gw>.json (not git-ignored).
    football-data.co.uk overwrites fixtures.csv every week, so without this copy the pre-match prices are gone
    once the games are played; data/backtest.js replays these files to measure the match-day odds blend
    (ROADMAP item 2). Each row is filed under the gameweek of its FPL fixture (else the next unfinished
    gameweek), and an existing file is merged into rather than replaced, so an empty or partial download never
    loses rows saved earlier in the week. Returns [(gw, rows in file)]."""
    if not rows:
        return []
    by_pair = {(f.get("team_h"), f.get("team_a")): f["event"] for f in (fpl_fixtures or []) if f.get("event")}
    fallback = next((e["id"] for e in (fpl_events or []) if e.get("is_next")), None) \
        or next((e["id"] for e in (fpl_events or []) if not e.get("finished")), None)
    groups = {}
    for r in rows:
        gw = by_pair.get((r.get("h"), r.get("a"))) or fallback
        if gw:
            groups.setdefault(gw, []).append(r)
    os.makedirs(CACHE_DIR, exist_ok=True)
    written = []
    for gw, new in sorted(groups.items()):
        path = os.path.join(CACHE_DIR, f"fd_upcoming_{gw}.json")
        merged = {}
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    for r in json.load(f):
                        merged[(r.get("hn"), r.get("an"))] = r
            except Exception:
                pass
        for r in new:
            merged[(r.get("hn"), r.get("an"))] = r  # the later download wins: closer to kickoff
        out = sorted(merged.values(), key=lambda r: (r.get("d") or "", r.get("hn") or ""))
        with open(path, "w", encoding="utf-8") as f:
            json.dump(out, f)
        written.append((gw, len(out)))
    return written


def fetch_football_data(fpl_teams, fpl_events=None, fpl_fixtures=None):
    """Results, goals, xG (where published) and closing odds from football-data.co.uk: the league-wide home
    factor, the club home-advantage study (data/ha_test.js) and the betting-market backtest (data/backtest.js).
    fpl_events / fpl_fixtures only file the upcoming-odds rows under their gameweek (fd_cache_upcoming)."""
    by_norm = {}
    for t in fpl_teams:
        by_norm[norm(t["name"])] = t["id"]
        by_norm[norm(t["short_name"])] = t["id"]

    def name_to_id(name):
        n = norm(name)
        n = FD_ALIASES.get(n, n)
        if n in by_norm:
            return by_norm[n]
        for k, v in by_norm.items():
            if len(n) >= 4 and len(k) >= 4 and (k.startswith(n) or n.startswith(k)):
                return v
        return None  # a club not in the league this season

    out = {"ok": False, "seasons": {}, "upcoming": [], "errors": [], "cur_fresh": False}
    os.makedirs(CACHE_DIR, exist_ok=True)
    codes = fd_season_codes(FD_PAST_SEASONS)
    for i, code in enumerate(codes):
        cache = os.path.join(CACHE_DIR, f"fd_E0_{code}.json")
        if i > 0 and os.path.exists(cache):  # finished seasons never change
            with open(cache, "r", encoding="utf-8") as f:
                out["seasons"][code] = json.load(f)
            continue
        try:
            rows = fd_parse_csv(fetch(f"{FD}/mmz4281/{code}/E0.csv", quiet=True), name_to_id)
            out["seasons"][code] = rows
            with open(cache, "w", encoding="utf-8") as f:
                json.dump(rows, f)
            if i == 0:
                out["cur_fresh"] = True  # this season's results, xG and closing odds read just now
        except Exception as e:
            if i == 0:
                log(f"  ! football-data.co.uk: this season's results could not be read ({e})")
            if os.path.exists(cache):
                with open(cache, "r", encoding="utf-8") as f:
                    out["seasons"][code] = json.load(f)
            if i == 0 or not os.path.exists(cache):
                out["errors"].append(f"{code}: {e}")
    try:
        out["upcoming"] = fd_parse_csv(fetch(f"{FD}/fixtures.csv", quiet=True), name_to_id, results=False)
    except Exception as e:
        out["errors"].append(f"fixtures: {e}")
    try:
        for gw, n in fd_cache_upcoming(out["upcoming"], fpl_events, fpl_fixtures):
            log(f"football-data.co.uk: {n} upcoming rows kept in data/cache/fd_upcoming_{gw}.json")
    except Exception as e:
        out["errors"].append(f"fixtures cache: {e}")
    out["ok"] = len(out["seasons"]) >= 2
    cur = out["seasons"].get(codes[0], [])
    unmapped = sorted({r[k] for r in cur for k, idk in (("hn", "h"), ("an", "a")) if r[idk] is None})
    if unmapped:
        out["errors"].append("unmapped clubs this season: " + ", ".join(unmapped))
        log(f"  ! football-data.co.uk: could not map {', '.join(unmapped)} to FPL teams")
    n = sum(len(v) for v in out["seasons"].values())
    log(f"football-data.co.uk: {len(out['seasons'])} seasons, {n} results, {len(cur)} this season, "
        f"{len(out['upcoming'])} upcoming PL fixtures with odds")
    return out


# ----------------------------------------------------------------------------- main
def main():
    args = sys.argv[1:]
    cfg = load_config()
    quick = "--quick" in args
    if "--team" in args:
        try:
            cfg["team_id"] = int(args[args.index("--team") + 1])
            save_config(cfg)
        except Exception:
            log("usage: python refresh.py --team 1234567")
            return 2
    if not cfg.get("team_id") and sys.stdin and sys.stdin.isatty():
        print("\nNo FPL team ID saved yet. Find it on fantasy.premierleague.com: click 'Points' and look at")
        print("the web address, e.g. fantasy.premierleague.com/entry/1234567/event/3  ->  ID is 1234567")
        try:
            raw = input("Enter your team ID (or press Enter to skip for now): ").strip()
        except EOFError:
            raw = ""
        if raw.isdigit():
            cfg["team_id"] = int(raw)
            save_config(cfg)
    team_id = cfg.get("team_id")
    os.makedirs(DATA_DIR, exist_ok=True)

    t0 = time.time()
    # the FPL API is the one source the dashboard cannot do without: if it fails, write nothing and keep the last
    # good data file. A full refresh that got history for under 90% of players counts as failed too (rate limiting
    # or an API outage mid-run), since the players left out would silently lose this season and their priors
    try:
        fpl = fetch_fpl(team_id, quick=quick)
        n_el, n_hist = len(fpl["elements"]), len(fpl["summaries"])
        if not quick and n_hist < 0.9 * n_el:
            raise RuntimeError(f"per-player history for only {n_hist} of {n_el} players")
    except Exception as e:
        log(f"FPL fetch failed: {e}")
        if os.path.exists(OUT_JSON):
            kept = datetime.fromtimestamp(os.path.getmtime(OUT_JSON)).strftime("%a %d %b %H:%M")
            log(f"Nothing written: the last good data file (written {kept}) stays in place. Try again later.")
        else:
            log("Nothing written, and there is no earlier data file yet. Try again later.")
        return 1

    # past-season blocks from the optional local snapshot (no download); empty blocks without it
    fotmob = fotmob_from_snapshot(fpl["events"])

    now_iso = datetime.now(timezone.utc).isoformat()
    fd = {"ok": False, "seasons": {}, "upcoming": [], "errors": []}
    try:
        fd = fetch_football_data(fpl["teams"], fpl["events"], fpl["fixtures"])
    except Exception as e:
        log(f"football-data.co.uk failed: {e}")
        fd["errors"].append(str(e))
    fresh = bool(fd.pop("cur_fresh", False)) and fd.get("ok")
    if fresh:
        fd["stale"] = False
        fd["as_of"] = now_iso
    else:
        # this season's results, team xG and closing odds could not be read: reuse the previous data file's block
        # (its own as_of if it was already stale, else that file's refresh time) rather than a partial one
        prev = None
        try:
            with open(OUT_JSON, "r", encoding="utf-8") as f:
                prev = json.load(f)
        except Exception:
            pass
        prev_fd = (prev or {}).get("fd") or {}
        if prev_fd.get("ok") and prev_fd.get("seasons"):
            prev_fd["errors"] = list(fd.get("errors") or []) + [e for e in (prev_fd.get("errors") or []) if e not in (fd.get("errors") or [])]
            prev_fd["stale"] = True
            prev_fd["as_of"] = prev_fd.get("as_of") or prev.get("generated_at")
            fd = prev_fd
            log(f"football-data.co.uk: reusing the previous data file's block, marked stale (as of {fd['as_of']})")
        else:
            fd["stale"] = True
            fd["as_of"] = None
            log("football-data.co.uk: no fresh results and no earlier block to fall back on; using what the cache had")

    out = {
        "generated_at": now_iso,
        "team_id": team_id,
        "fpl": fpl,
        "fotmob": fotmob,
        "fd": fd,
    }
    payload = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    # write to temporary files and swap them in, so an interrupted run never leaves a half-written data file
    for path, head, tail in ((OUT_JS, "window.FPL_DATA = ", ";\n"), (OUT_JSON, "", "")):
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(head)
            f.write(payload)
            f.write(tail)
        os.replace(tmp, path)
    log(f"Done in {time.time() - t0:.0f}s -> {OUT_JS} ({len(payload) / 1e6:.1f} MB)")
    if fotmob.get("errors"):
        log(f"Fotmob snapshot warnings: {len(fotmob['errors'])} (first: {fotmob['errors'][0]})")
    if fd.get("stale"):
        log(f"football-data.co.uk is stale (as of {fd.get('as_of')}): {'; '.join(fd.get('errors') or [])[:200]}")
    return 0


if __name__ == "__main__":
    code = main()
    if sys.stdin and sys.stdin.isatty() and os.name == "nt" and "--no-pause" not in sys.argv:
        try:
            input("\nPress Enter to close...")
        except EOFError:
            pass
    sys.exit(code or 0)
