"""Puhang – äpi andmefail.

Loeb kuu andmebaasi(d) ja kirjutab site/data.json: iga spoti kohta iga mudeli
viimane ennustus, mudelite keskmine, lained, viimane mõõtmine ja mudelite
täpsus viimase 30 päeva jooksul (accuracy.py andmetest).

Ajatelg: algab 24 h tagasi ja ulatub 14 päeva ette, samm 1 tund.
Kõik tuuled m/s (äpp teisendab sõlmedeks), ajad UTC.
"""
import json
import math
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

import yaml

ROOT = Path(__file__).parent
DATA_DIR = ROOT / "data"
OUT = ROOT / "site" / "data.json"

PAST_HOURS = 24
FUTURE_HOURS = 336       # 14 päeva
FILL_HOURS = 24           # pika ennustuse saba võib tulla kuni 24 h vanemast arvutusest
SKILL_DAYS = 30           # täpsuse arvutamise aken
PAST_CHART_HOURS = 168    # ennustatud vs mõõdetud graafik: 7 päeva

MODEL_INFO = {  # nimi äpis, lahutusvõime
    "dmi_harmonie_arome_europe": ("DMI HARMONIE", "2 km"),
    "knmi_harmonie_arome_europe": ("KNMI HARMONIE", "2,5 km"),
    "metno_nordic": ("MET Nordic", "1 km"),
    "icon_eu": ("ICON-EU", "7 km"),
    "arpege_europe": ("ARPEGE", "10 km"),
    "ecmwf_ifs": ("ECMWF", "9 km"),
    "ecmwf_aifs025_single": ("ECMWF AI", "25 km"),
    "gfs_global": ("GFS", "13 km"),
    "ukmo_global_deterministic_10km": ("UK Met Office", "10 km"),
    "dwd_ewam": ("DWD laine", "5 km"),
    "ecmwf_wam025": ("ECMWF laine", "28 km"),
    "meteofrance_wave": ("Météo-France laine", "10 km"),
}
WX = {"w": "wind_ms", "g": "gust_ms", "d": "dir_deg", "t": "temp_c",
      "p": "precip_mm", "c": "cloud_pct", "cape": "cape", "code": "wcode"}
SEA = {"h": "wave_m", "per": "period_s", "dir": "wave_dir_deg"}


def iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def parse(s):
    return datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def r1(x):
    return None if x is None else round(x, 1)


def open_dbs(now):
    """Selle ja eelmise kuu andmebaas ühe ühendusena (kuu vahetusel on vaja mõlemat)."""
    prev = (now.replace(day=1) - timedelta(days=1))
    paths = [DATA_DIR / f"puhang-{d:%Y-%m}.db" for d in (prev, now)]
    paths = [p for p in paths if p.exists()]
    if not paths:
        raise SystemExit("Andmebaasi pole. Käivita enne collect.py.")
    db = sqlite3.connect(":memory:")
    for i, p in enumerate(paths):
        db.execute(f"ATTACH DATABASE ? AS m{i}", (str(p),))
    for table in ("forecasts", "marine_forecasts", "observations"):
        parts = [f"SELECT * FROM m{i}.{table}" for i in range(len(paths))]
        db.execute(f"CREATE TEMP VIEW {table} AS {' UNION ALL '.join(parts)}")
    # Mõõtmised: eelista arhiivi ametlikku tunniväärtust, muidu reaalaja feedi näit.
    db.execute("""CREATE TEMP VIEW obs AS SELECT * FROM observations o
                  WHERE source='ilmateenistus_tund' OR NOT EXISTS (
                    SELECT 1 FROM observations t WHERE t.source='ilmateenistus_tund'
                    AND t.station=o.station AND t.obs_time=o.obs_time)""")
    db.row_factory = sqlite3.Row
    return db


def latest_series(db, table, spot, cols, axis_index, n):
    """Iga mudeli viimane arvutus -> {mudel: {run, väli: [väärtused ajateljel]}}.

    Vahepealsetest arvutustest (06, 18 jne) salvestame ainult 3 päeva, seega
    tunnid, mida viimases arvutuses pole, täidame eelmiste arvutustega."""
    out = {}
    runs = db.execute(f"SELECT model, MAX(model_run) run FROM {table} WHERE spot=? GROUP BY model",
                      (spot,)).fetchall()
    for r in runs:
        rows, seen, first = [], set(), ""
        oldest = iso(parse(r["run"]) - timedelta(hours=FILL_HOURS))
        for q in db.execute(f"SELECT DISTINCT model_run FROM {table} WHERE spot=? AND model=? "
                            "AND model_run>=? ORDER BY model_run DESC", (spot, r["model"], oldest)).fetchall():
            more = [x for x in db.execute(f"SELECT * FROM {table} WHERE spot=? AND model=? AND model_run=? "
                                          "AND valid_time>?", (spot, r["model"], q["model_run"], first))
                    if x["valid_time"] not in seen]
            rows += more
            seen.update(x["valid_time"] for x in more)
            first = first or min((x["valid_time"] for x in more), default="")
        series = {k: [None] * n for k in cols}
        for row in rows:
            i = axis_index.get(row["valid_time"])
            if i is None:
                continue
            for k, col in cols.items():
                series[k][i] = r1(row[col])
        if any(v is not None for vals in series.values() for v in vals):
            out[r["model"]] = {"run": r["run"], **series}
    return out


def mean_series(models, n):
    """Mudelite keskmine: tuul ja puhang aritmeetiline, suund vektorkeskmine."""
    mean = {k: [None] * n for k in ("w", "g", "d", "t", "p", "n")}
    for i in range(n):
        w = [m["w"][i] for m in models.values() if m["w"][i] is not None]
        if not w:
            continue
        g = [m["g"][i] for m in models.values() if m["g"][i] is not None]
        t = [m["t"][i] for m in models.values() if m["t"][i] is not None]
        p = [m["p"][i] for m in models.values() if m["p"][i] is not None]
        u = v = 0.0
        for m in models.values():
            if m["w"][i] is not None and m["d"][i] is not None:
                rad = math.radians(m["d"][i])
                u += m["w"][i] * math.sin(rad)
                v += m["w"][i] * math.cos(rad)
        mean["w"][i] = r1(sum(w) / len(w))
        mean["g"][i] = r1(sum(g) / len(g)) if g else None
        mean["d"][i] = round(math.degrees(math.atan2(u, v)) % 360) if (u or v) else None
        mean["t"][i] = r1(sum(t) / len(t)) if t else None
        mean["p"][i] = r1(sum(p) / len(p)) if p else None
        mean["n"][i] = len(w)  # mitu mudelit selles tunnis
    return mean


def observations(db, stations, axis, axis_index, n):
    """Viimane mõõtmine (esimene jaam, millel on värske näit) + põhijaama ajalugu."""
    latest = None
    for st in stations:
        row = db.execute("SELECT * FROM obs WHERE station=? ORDER BY obs_time DESC LIMIT 1",
                         (st,)).fetchone()
        if row and (axis[PAST_HOURS] - parse(row["obs_time"])) <= timedelta(hours=3):
            latest = {"station": st, "time": row["obs_time"], "w": r1(row["wind_ms"]),
                      "g": r1(row["gust_ms"]), "d": r1(row["dir_deg"]), "t": r1(row["temp_c"]),
                      "water": r1(row["water_c"])}
            break
    hist = {"w": [None] * n, "g": [None] * n, "d": [None] * n}
    for row in db.execute("SELECT * FROM obs WHERE station=? AND obs_time>=?",
                          (stations[0], iso(axis[0]))):
        i = axis_index.get(row["obs_time"])
        if i is not None:
            hist["w"][i], hist["g"][i], hist["d"][i] = r1(row["wind_ms"]), r1(row["gust_ms"]), r1(row["dir_deg"])
    return latest, hist


def load_previous():
    """accuracy.py fail: päev varem tehtud ennustused {spot: {mudel: {aeg: m/s}}}."""
    p = DATA_DIR / "eelmine_paev.json"
    if not p.exists():
        return {}
    return {k.split("|")[0]: v for k, v in json.loads(p.read_text(encoding="utf-8"))["spots"].items()}


def accuracy(db, spot, prev, now):
    """Päev varem tehtud ennustus vs jaamas mõõdetud tuul viimase 30 päeva jooksul.

    mae = keskmine viga, bias = ennustus miinus mõõdetud (alla nulli: ennustati liiga vähe)."""
    rows = db.execute("SELECT obs_time, wind_ms, lat, lon FROM obs WHERE station=? AND obs_time>=? AND obs_time<=?",
                      (spot["station"], iso(now - timedelta(days=SKILL_DAYS)), iso(now))).fetchall()
    obs = {r["obs_time"]: r["wind_ms"] for r in rows if r["wind_ms"] is not None}
    if not obs or not prev:
        return None
    mean = {}
    for t in {t for v in prev.values() for t in v}:
        w = [v[t] for v in prev.values() if t in v]
        mean[t] = sum(w) / len(w)

    def score(fc):
        e = [fc[t] - w for t, w in obs.items() if t in fc]
        return {"mae": round(sum(map(abs, e)) / len(e), 2), "bias": round(sum(e) / len(e), 2), "n": len(e)} if e else None

    models = [{"model": m, **sc} for m, v in prev.items() if (sc := score(v))]
    most = max((m["n"] for m in models), default=0)
    models = sorted((m for m in models if m["n"] >= 0.8 * most), key=lambda x: x["mae"])  # ainult võrreldavad
    start = now - timedelta(hours=PAST_CHART_HOURS)
    axis = [iso(start + timedelta(hours=i)) for i in range(PAST_CHART_HOURS + 1)]
    pos = next(((r["lat"], r["lon"]) for r in rows if r["lat"] is not None), None)
    return {"station": spot["station"], "km": round(km(spot["lat"], spot["lon"], *pos), 1) if pos else None,
            "days": round(len(obs) / 24), "mean": score(mean), "models": models,
            "start": axis[0], "fc": [r1(mean.get(t)) for t in axis], "obs": [r1(obs.get(t)) for t in axis]}


def km(lat1, lon1, lat2, lon2):
    x = math.radians(lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2))
    return 6371 * math.hypot(x, math.radians(lat2 - lat1))


def main():
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    start = now - timedelta(hours=PAST_HOURS)
    n = PAST_HOURS + FUTURE_HOURS
    axis = [start + timedelta(hours=i) for i in range(n)]
    axis_index = {iso(t): i for i, t in enumerate(axis)}

    spots = yaml.safe_load((ROOT / "spots.yaml").read_text(encoding="utf-8"))["spots"]
    db = open_dbs(now)
    prev = load_previous()
    out_spots = []
    for s in spots:
        wx = latest_series(db, "forecasts", s["name"], WX, axis_index, n)
        sea = latest_series(db, "marine_forecasts", s["name"], SEA, axis_index, n)
        water = latest_series(db, "marine_forecasts", s["name"], {"water": "water_c"}, axis_index, n)
        water = next((m["water"] for m in water.values() if any(v is not None for v in m["water"])), None)
        sea = {m: v for m, v in sea.items() if any(x is not None for x in v["h"])}
        stations = [s["station"]] + s.get("backup_stations", [])
        latest, hist = observations(db, stations, axis, axis_index, n)
        out_spots.append({
            "name": s["name"], "lat": s["lat"], "lon": s["lon"],
            "wave": bool(s.get("wave")), "good_dirs": s.get("good_dirs", []),
            "best_dirs": s.get("best_dirs", []), "station": s["station"],
            "wx": wx, "mean": mean_series(wx, n), "sea": sea, "water": water,
            "obs": latest, "obs_hist": hist, "acc": accuracy(db, s, prev.get(s["name"]), now),
        })
    data = {
        "generated": iso(datetime.now(timezone.utc).replace(microsecond=0)),
        "start": iso(start), "now_index": PAST_HOURS, "hours": n,
        "models": {k: {"name": v[0], "res": v[1]} for k, v in MODEL_INFO.items()},
        "spots": out_spots,
    }
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{OUT.relative_to(ROOT)}: {OUT.stat().st_size // 1024} KB, {len(out_spots)} spotti")


if __name__ == "__main__":
    main()
