"""Puhang – kaardi ruudustik.

Tõmbab Open-Meteost Eesti ümbruse ruudustiku (tuul, puhang, suund, temperatuur,
vihm + lained) ja kirjutab site/grid-<mudel>.json ning site/grid-sea.json.
Äpp loeb kaarti nendest failidest, mitte ei küsi igas telefonis eraldi
Open-Meteost (see ei mahuks tasuta päringulimiidi sisse).

Väärtused on täisarvud (kompaktne fail): tuul/puhang/temp/vihm/laine × 10,
suund kraadides. Puuduv väärtus = null.

Kasutus:  .venv/bin/python mapgrid.py [--force]
Uuendab faili ainult siis, kui see on vanem kui MODELS-is antud vanus (mudelid uuenevad 6–12 h järel).
"""
import argparse
import json
import time
from datetime import datetime, timezone
from pathlib import Path

import urllib.parse
import urllib.request

ROOT = Path(__file__).parent
OUT = ROOT / "site"
# Tihe ruudustik (~22 x 17 km) põhikaardile ja lainetele, hõredam teistele mudelitele.
# Open-Meteo tasuta limiit on ~10 000 punkti päevas, sellepärast uuendame harvem:
# tihe "best" iga 6 h (680 p), lained, teised mudelid ja lai Läänemere ala (675 p) iga 12 h -> ~8700 päevas.
GRIDS = {
    "fine": {"lat0": 56.9, "dlat": 0.2, "nlat": 20, "lon0": 19.5, "dlon": 0.3, "nlon": 34},
    "coarse": {"lat0": 56.9, "dlat": 0.3, "nlat": 14, "lon0": 19.5, "dlon": 0.5, "nlon": 21},
    # Läänemeri ja Põhja-Euroopa (~50 km): kaart näitab seda väljaspool Eesti tihedat ala
    "wide": {"lat0": 53.0, "dlat": 0.5, "nlat": 27, "lon0": 9.0, "dlon": 0.9, "nlon": 25},
}
HOURS = 120
CHUNK = 200           # punkte ühes päringus (minutilimiit 600)
CHUNK_PAUSE = 25      # sekundit päringute vahel
MODELS = {  # failinimi -> (Open-Meteo mudel või None = parim valik, ruudustik, max vanus h)
    "best": (None, "fine", 5),
    "ecmwf": ("ecmwf_ifs", "coarse", 11),
    "icon": ("icon_eu", "coarse", 11),
    "gfs": ("gfs_global", "coarse", 11),
    "wide": (None, "wide", 11),
}
SEAS = {"sea": ("fine", 11), "seawide": ("wide", 11)}
WX = {"w": "wind_speed_10m", "g": "wind_gusts_10m", "d": "wind_direction_10m",
      "t": "temperature_2m", "p": "precipitation"}


def points(G):
    lats, lons = [], []
    for j in range(G["nlat"]):
        for i in range(G["nlon"]):
            lats.append(round(G["lat0"] + j * G["dlat"], 3))
            lons.append(round(G["lon0"] + i * G["dlon"], 3))
    return lats, lons


def get_many(url, params, lats, lons):
    """Pikk punktide nimekiri tükkidena (Open-Meteo minutilimiit)."""
    out = []
    for k in range(0, len(lats), CHUNK):
        if k:
            time.sleep(CHUNK_PAUSE)
        p = dict(params, latitude=",".join(map(str, lats[k:k + CHUNK])),
                 longitude=",".join(map(str, lons[k:k + CHUNK])))
        data = get(url, p)
        out.extend(data if isinstance(data, list) else [data])
    return out


def get(url, params):
    for k in range(4):
        try:
            req = urllib.request.Request(url + "?" + urllib.parse.urlencode(params, safe=","),
                                         headers={"User-Agent": "puhang-mapgrid"})
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.load(r)
        except Exception as e:
            if k == 3:
                raise
            print(f"  viga ({e}), proovin uuesti")
            time.sleep(10 * (k + 1))


def pack(rows, keys, scale):
    """[[punkt][tund]] -> {võti: [[tund][punkt]]} täisarvudena."""
    out = {}
    for k, var in keys.items():
        f = 1 if k == "d" else scale
        out[k] = [[None if r[var][t] is None else round(r[var][t] * f) for r in rows]
                  for t in range(len(rows[0][var]))]
    return out


def fetch_wx(model, lats, lons):
    p = {"hourly": ",".join(WX.values()), "forecast_hours": HOURS,
         "wind_speed_unit": "ms", "timezone": "GMT"}
    if model:
        p["models"] = model
    data = get_many("https://api.open-meteo.com/v1/forecast", p, lats, lons)
    rows = [d["hourly"] for d in data]
    return data[0]["hourly"]["time"][0], pack(rows, WX, 10)


def fetch_sea(lats, lons):
    p = {"hourly": "wave_height", "forecast_hours": HOURS, "timezone": "GMT"}
    data = get_many("https://marine-api.open-meteo.com/v1/marine", p, lats, lons)
    rows = [d["hourly"] for d in data]
    return data[0]["hourly"]["time"][0], pack(rows, {"h": "wave_height"}, 10)


def write(name, grid, start, fields):
    doc = {"start": start + ":00Z", "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "grid": GRIDS[grid], **fields}
    path = OUT / f"grid-{name}.json"
    path.write_text(json.dumps(doc, separators=(",", ":")), encoding="utf-8")
    print(f"  {path.relative_to(ROOT)}: {path.stat().st_size // 1024} KB")


def fresh(name, max_age_h):
    p = OUT / f"grid-{name}.json"
    return p.exists() and time.time() - p.stat().st_mtime < max_age_h * 3600


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    first = True
    jobs = [(n, m, g, age) for n, (m, g, age) in MODELS.items()] + [(n, "sea", g, age) for n, (g, age) in SEAS.items()]
    for name, model, grid, age in jobs:
        if not a.force and fresh(name, age):
            print(f"  grid-{name}.json on värske")
            continue
        if not first:
            time.sleep(CHUNK_PAUSE)
        first = False
        lats, lons = points(GRIDS[grid])
        print(f"  {name}: {len(lats)} punkti")
        try:
            if model == "sea":
                write(name, grid, *fetch_sea(lats, lons))
            else:
                write(name, grid, *fetch_wx(model, lats, lons))
        except Exception as e:  # üks mudel ei tohi teisi peatada
            print(f"  {name}: VIGA {e}")


if __name__ == "__main__":
    main()
