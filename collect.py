"""Puhang – andmete kogumine.

Iga käivitus:
  1. küsib Open-Meteost iga spoti kohta 9 ilmamudeli ennustuse 7 päeva ette
     (tuul, puhang, suund, temperatuur, sademed, pilvisus, äike),
  2. küsib Open-Meteo Marine'ist laine- ja veetemperatuuri ennustuse,
  3. loeb Ilmateenistuse vaatlusjaamade viimased mõõtmised,
  4. kirjutab kõik selle kuu andmebaasi data/puhang-AAAA-KK.db (topelt ei kirjuta).

Kõik ajad on UTC, tuul m/s, suunad kraadides (kust puhub).
Sõlmed (kn) saab vaadetest forecasts_kn ja observations_kn.
"""
import argparse
import json
import math
import sqlite3
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
import html
import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from pathlib import Path

import yaml

ROOT = Path(__file__).parent
DATA_DIR = ROOT / "data"
SPOTS_PATH = ROOT / "spots.yaml"

# Open-Meteo mudel -> metaandmete kausta nimi (sealt tuleb mudeli käivitusaeg).
# https://open-meteo.com/en/docs
MODELS = {
    "dmi_harmonie_arome_europe": "dmi_harmonie_arome_europe",  # DMI HARMONIE, 2 km, ~2.5 p
    "knmi_harmonie_arome_europe": "knmi_harmonie_arome_europe",  # KNMI HARMONIE, 2.5 km, ~2.5 p
    "metno_nordic": "metno_nordic_pp",                           # MET Nordic, 1 km, ~2.5 p
    "icon_eu": "dwd_icon_eu",                                    # DWD ICON-EU, 7 km, 5 p
    "arpege_europe": "meteofrance_arpege_europe",                # Météo-France ARPEGE, 10 km, 4 p
    "ecmwf_ifs": "ecmwf_ifs",                                    # ECMWF IFS HRES, 9 km, 7+ p
    "ecmwf_aifs025_single": "ecmwf_aifs025_single",              # ECMWF AIFS (tehisintellekt), 25 km, puhanguid pole
    "gfs_global": "ncep_gfs013",                                 # NOAA GFS, 13 km, 7+ p
    "ukmo_global_deterministic_10km": "ukmo_global_deterministic_10km",  # UK Met Office, 10 km, 7 p
}
WEATHER_VARS = {  # Open-Meteo muutuja -> veerg andmebaasis
    "wind_speed_10m": "wind_ms",
    "wind_gusts_10m": "gust_ms",
    "wind_direction_10m": "dir_deg",
    "temperature_2m": "temp_c",
    "precipitation": "precip_mm",
    "cloud_cover": "cloud_pct",
    "cape": "cape",              # äikese potentsiaal (J/kg)
    "weather_code": "wcode",     # WMO kood, 95–99 = äike
}
MARINE_MODELS = {
    "dwd_ewam": "dwd_ewam",                    # DWD Euroopa lainemudel, 5 km
    "ecmwf_wam025": "ecmwf_wam025",            # ECMWF lainemudel, 28 km
    "meteofrance_wave": "meteofrance_wave",    # Météo-France lainemudel
    "meteofrance_currents": "meteofrance_currents",  # ainult veetemperatuur
}
MARINE_VARS = {
    "wave_height": "wave_m",
    "wave_period": "period_s",
    "wave_direction": "wave_dir_deg",
    "wind_wave_height": "wind_wave_m",
    "swell_wave_height": "swell_m",
    "sea_surface_temperature": "water_c",
}

FORECAST_HOURS = 336          # 14 päeva (pikalt katavad ainult ECMWF, ECMWF AI ja GFS)
SHORT_HOURS = 72              # kuni 3 päeva salvestame 00/06/12/18 arvutused
MAIN_RUNS = {0, 3, 6, 9, 12, 15, 18, 21}  # mudeliarvutused, mida salvestame (iga 3 h)
LONG_RUNS = {0, 12}           # 3–7 päeva ennustus ainult nendest
EXTENDED_HOURS = 168          # üle 7 päeva salvestame ainult 00 arvutusest
EXTENDED_RUNS = {0}

OPEN_METEO = "https://api.open-meteo.com/v1/forecast"
OPEN_METEO_META = "https://api.open-meteo.com/data/{model}/static/meta.json"
MARINE = "https://marine-api.open-meteo.com/v1/marine"
MARINE_META = "https://marine-api.open-meteo.com/data/{model}/static/meta.json"
EMHI_OBS = "https://www.ilmateenistus.ee/ilma_andmed/xml/observations.php"
# Tunniarhiiv: ametlikud tunniväärtused, kellaaeg Eesti ajas. Selle abil täidame
# vahelejäänud tunnid, sest GitHub ei käivita skripti kindlalt iga tund.
EMHI_ARCHIVE = ("https://www.ilmateenistus.ee/ilm/ilmavaatlused/vaatlusandmed/tunniandmed/"
                "?filter%5Bdate%5D={date}&filter%5Bhour%5D={hour}")
ARCHIVE_LOOKBACK_H = 192      # kui kaugelt tagasi auke täidame (8 päeva)
ARCHIVE_MAX_FETCH = 40        # mitu tunnilehte ühe käivitusega maksimaalselt
EE = ZoneInfo("Europe/Tallinn")

# Tabelid: nimi -> (võtmeveerud, andmeveerud). Uue veeru lisamisel lisab
# migrate() selle ka olemasolevale andmebaasile.
KEY = ["spot", "model", "model_run", "valid_time"]
TABLES = {
    "forecasts": (KEY, ["fetched_at"] + list(WEATHER_VARS.values())),
    "marine_forecasts": (KEY, ["fetched_at"] + list(MARINE_VARS.values())),
    "observations": (["source", "station", "obs_time"],
                     ["fetched_at", "lat", "lon", "wind_ms", "gust_ms", "dir_deg",
                      "temp_c", "water_c", "precip_mm"]),
}
TEXT_COLS = {"spot", "model", "model_run", "valid_time", "fetched_at",
             "source", "station", "obs_time"}
VIEWS = """
CREATE VIEW IF NOT EXISTS forecasts_kn AS
    SELECT *, ROUND(wind_ms * 1.943844, 1) AS wind_kn,
              ROUND(gust_ms * 1.943844, 1) AS gust_kn
    FROM forecasts;
CREATE VIEW IF NOT EXISTS observations_kn AS
    SELECT *, ROUND(wind_ms * 1.943844, 1) AS wind_kn,
              ROUND(gust_ms * 1.943844, 1) AS gust_kn
    FROM observations;
"""


def iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def get(url, tries=4):
    """Laeb URL-i; ajutise vea korral (nt 429 liiga palju päringuid) proovib uuesti."""
    req = urllib.request.Request(url, headers={"User-Agent": "puhang-collector/0.2"})
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception as e:
            if attempt == tries - 1:
                raise
            wait = 10 * (attempt + 1)
            print(f"  … {e}, proovin {wait} s pärast uuesti", file=sys.stderr)
            time.sleep(wait)


def load_spots():
    return yaml.safe_load(SPOTS_PATH.read_text(encoding="utf-8"))["spots"]


def db_path(now):
    return DATA_DIR / f"puhang-{now:%Y-%m}.db"


def open_db(path):
    db = sqlite3.connect(path)
    for name, (keys, cols) in TABLES.items():
        defs = [f"{c} {'TEXT' if c in TEXT_COLS else 'REAL'}" for c in keys + cols]
        db.execute(f"CREATE TABLE IF NOT EXISTS {name} ({', '.join(defs)}, "
                   f"PRIMARY KEY ({', '.join(keys)})) WITHOUT ROWID")
        have = {r[1] for r in db.execute(f"PRAGMA table_info({name})")}
        for c in cols:
            if c not in have:
                db.execute(f"ALTER TABLE {name} ADD COLUMN {c} REAL")
    db.executescript(VIEWS)
    return db


def run_times(meta_urls):
    """Iga mudeli viimase arvutuse algusaeg; jätab välja need, mida ei salvesta."""
    runs = {}
    for model, url in meta_urls.items():
        try:
            meta = json.loads(get(url))
            t = datetime.fromtimestamp(meta["last_run_initialisation_time"], timezone.utc)
        except Exception as e:
            print(f"  ! {model}: metaandmed puuduvad ({e})", file=sys.stderr)
            continue
        if t.hour in MAIN_RUNS:
            runs[model] = t
    return runs


def horizons(db, table, runs):
    """Kui pikk ennustus on viimase 24 h arvutustest juba salvestatud: (spot, mudel) -> tunde ette."""
    out = {}
    for model, run in runs.items():
        for spot, lead in db.execute(
                f"SELECT spot, MAX((julianday(valid_time) - julianday(model_run)) * 24) FROM {table} "
                "WHERE model=? AND model_run>=? GROUP BY spot", (model, iso(run - timedelta(hours=24)))):
            out[spot, model] = round(lead)
    return out


def keep(run, valid, have=FORECAST_HOURS):
    """Kas see ennustustund salvestada (vt MAIN_RUNS / LONG_RUNS).

    have = kui pikk ennustus on viimasest ööpäevast olemas. Kui pikk osa puudub
    (kogumine seisis või spot on uus), salvestame selle igast arvutusest."""
    lead = (valid - run).total_seconds() / 3600
    if lead < 0:
        return False
    if lead <= SHORT_HOURS:
        return True
    if lead <= EXTENDED_HOURS:
        return run.hour in LONG_RUNS or have <= SHORT_HOURS
    return run.hour in EXTENDED_RUNS or have <= EXTENDED_HOURS + 24  # varu: 7 päeva loetakse küsimise ajast


def fetch(base, spot, runs, variables, now, have):
    """Üks päring spoti kohta kõigi mudelitega -> read andmebaasi jaoks."""
    url = (f"{base}?latitude={spot['lat']}&longitude={spot['lon']}"
           f"&hourly={','.join(variables)}&wind_speed_unit=ms&timezone=GMT"
           f"&forecast_hours={FORECAST_HOURS}&models={','.join(runs)}")
    try:
        h = json.loads(get(url))["hourly"]
    except Exception as e:
        print(f"  ! {spot['name']}: päring ebaõnnestus ({e})", file=sys.stderr)
        return []
    rows = []
    n = len(h["time"])
    for model, run in runs.items():
        # ühe mudeli korral jätab Open-Meteo mudeli nime veeru nimest ära
        cols = [h.get(f"{v}_{model}", h.get(v) if len(runs) == 1 else None) for v in variables]
        cols = [c or [None] * n for c in cols]
        for i, t in enumerate(h["time"]):
            values = [c[i] for c in cols]
            if all(v is None for v in values):
                continue  # mudel ei kata seda tundi
            valid = datetime.fromisoformat(t).replace(tzinfo=timezone.utc)
            if keep(run, valid, have.get((spot["name"], model), 0)):
                rows.append([spot["name"], model, iso(run), iso(valid), iso(now)] + values)
    return rows


def num(text):
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def fetch_emhi(now):
    """Ilmateenistuse kõigi tuult mõõtvate jaamade viimane mõõtmine."""
    root = ET.fromstring(get(EMHI_OBS))
    ts = datetime.fromtimestamp(int(root.get("timestamp")), timezone.utc)
    # Feed sisaldab viimase täistunni mõõtmisi; ümardame alla, et sama tund
    # ei salvestuks mitu korda, kui skript jookseb tunnis kaks korda.
    obs_time = iso(ts.replace(minute=0, second=0, microsecond=0))
    rows = []
    for s in root.findall("station"):
        wind = num(s.findtext("windspeed"))
        if wind is None:
            continue
        rows.append(["ilmateenistus", s.findtext("name"), obs_time, iso(now),
                     num(s.findtext("latitude")), num(s.findtext("longitude")),
                     wind, num(s.findtext("windspeedmax")), num(s.findtext("winddirection")),
                     num(s.findtext("airtemperature")), num(s.findtext("watertemperature")),
                     num(s.findtext("precipitations"))])
    return rows


def fetch_archive_hour(t_utc, coords):
    """Ühe tunni kõigi jaamade ametlikud väärtused Ilmateenistuse arhiivist."""
    local = t_utc.astimezone(EE)
    page = get(EMHI_ARCHIVE.format(date=f"{local:%d.%m.%Y}", hour=local.hour)).decode("utf-8", "ignore")
    rows = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S):
        c = [html.unescape(re.sub(r"<[^>]+>", "", x)).strip()
             for x in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
        if len(c) < 12:
            continue
        val = lambda k: num(c[k].replace(",", ".")) if c[k] else None
        wind = val(6)
        if wind is None:
            continue
        lat, lon = coords.get(c[0], (None, None))
        # jaam, aeg, ..., tuul, max, suund, temp, vesi (arhiivis pole), sademed
        rows.append(["ilmateenistus_tund", c[0], iso(t_utc), iso(datetime.now(timezone.utc).replace(microsecond=0)),
                     lat, lon, wind, val(7), val(5), val(1), None, val(11)])
    return rows


def backfill_archive(db, now, coords):
    """Täidab selle kuu viimase 8 päeva puuduvad tunnid arhiivist (uuemad enne)."""
    have = {r[0] for r in db.execute(
        "SELECT DISTINCT obs_time FROM observations WHERE source='ilmateenistus_tund'")}
    month_start = now.replace(day=1, hour=0, minute=0, second=0)
    last_full = now.replace(minute=0, second=0) - timedelta(hours=1)  # arhiivis on eelmine tund
    todo = []
    for k in range(ARCHIVE_LOOKBACK_H):
        t = last_full - timedelta(hours=k)
        if t < month_start:
            break
        if iso(t) not in have:
            todo.append(t)
    rows, done = [], 0
    for t in todo[:ARCHIVE_MAX_FETCH]:
        try:
            got = fetch_archive_hour(t, coords)
        except Exception as e:
            print(f"  ! arhiiv {iso(t)}: {e}", file=sys.stderr)
            continue
        if got:
            rows += got
            done += 1
    return rows, done, len(todo)


def save(db, table, rows):
    if not rows:
        return 0
    before = db.total_changes
    marks = ",".join("?" * len(rows[0]))
    db.executemany(f"INSERT OR IGNORE INTO {table} VALUES ({marks})", rows)
    return db.total_changes - before


def haversine_km(lat1, lon1, lat2, lon2):
    p = math.radians
    a = (math.sin(p(lat2 - lat1) / 2) ** 2
         + math.cos(p(lat1)) * math.cos(p(lat2)) * math.sin(p(lon2 - lon1) / 2) ** 2)
    return 6371 * 2 * math.asin(math.sqrt(a))


def print_nearest(lat, lon):
    rows = fetch_emhi(datetime.now(timezone.utc))
    for km, name in sorted((haversine_km(lat, lon, r[4], r[5]), r[1]) for r in rows)[:5]:
        print(f"{km:6.1f} km  {name}")


def main():
    ap = argparse.ArgumentParser(description="Puhang andmete kogumine")
    ap.add_argument("--nearest", nargs=2, type=float, metavar=("LAT", "LON"),
                    help="näita antud punktile lähimaid tuulejaamu")
    args = ap.parse_args()
    if args.nearest:
        print_nearest(*args.nearest)
        return

    now = datetime.now(timezone.utc).replace(microsecond=0)
    spots = load_spots()
    DATA_DIR.mkdir(exist_ok=True)
    path = db_path(now)
    db = open_db(path)
    print(f"Puhang {iso(now)} -> {path.name}")

    weather_runs = run_times({m: OPEN_METEO_META.format(model=d) for m, d in MODELS.items()})
    marine_runs = run_times({m: MARINE_META.format(model=d) for m, d in MARINE_MODELS.items()})
    print(f"  salvestatavad arvutused: {', '.join(f'{m} {r:%d.%m %H}Z' for m, r in weather_runs.items()) or '-'}")

    fc, mf = [], []
    fc_have = horizons(db, "forecasts", weather_runs)
    mf_have = horizons(db, "marine_forecasts", marine_runs)
    for spot in spots:
        if weather_runs:
            fc += fetch(OPEN_METEO, spot, weather_runs, list(WEATHER_VARS), now, fc_have)
        if marine_runs:
            mf += fetch(MARINE, spot, marine_runs, list(MARINE_VARS), now, mf_have)
    print(f"  ilm:        {len(fc)} rida, {save(db, 'forecasts', fc)} uut")
    print(f"  meri:       {len(mf)} rida, {save(db, 'marine_forecasts', mf)} uut")
    try:
        ob = fetch_emhi(now)
        print(f"  mõõtmised:  {len(ob)} jaama, {save(db, 'observations', ob)} uut")
    except Exception as e:
        ob = []
        print(f"  ! Ilmateenistus ebaõnnestus ({e})", file=sys.stderr)
    coords = {r[1]: (r[4], r[5]) for r in ob}
    if not coords:  # jaamade asukohad varasematest mõõtmistest
        coords = {r[0]: (r[1], r[2]) for r in db.execute(
            "SELECT station, lat, lon FROM observations WHERE lat IS NOT NULL GROUP BY station")}
    arch, hours, missing = backfill_archive(db, now, coords)
    print(f"  arhiiv:     {hours}/{missing} puuduvat tundi täidetud, {save(db, 'observations', arch)} uut rida")
    ob = ob or arch
    db.commit()
    db.close()
    if not ob and not fc and not mf:
        sys.exit("Ühtegi andmerida ei saadud.")


if __name__ == "__main__":
    main()
