"""Puhang – päev varem tehtud ennustused täpsuse arvutamiseks.

Open-Meteo Previous Runs API hoiab alles, mida iga mudel ~24 h varem ennustas.
Kirjutab viimased 31 päeva faili data/eelmine_paev.json, export.py võrdleb neid
mõõdetud tuulega. Nii ei jää täpsusesse auku ka siis, kui kogumine vahepeal seisis.

Esimesel korral küsib 31 päeva, edaspidi ainult puuduvad päevad (iga 5 h järel).
"""
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from collect import DATA_DIR, MODELS, get, iso, load_spots

API = "https://previous-runs-api.open-meteo.com/v1/forecast"
VAR = "wind_speed_10m_previous_day1"
OUT = DATA_DIR / "eelmine_paev.json"
KEEP_DAYS = 31
MAX_AGE_H = 5


def fetch(spot, days):
    """{mudel: {aeg: m/s}} viimase `days` päeva kohta."""
    url = (f"{API}?latitude={spot['lat']}&longitude={spot['lon']}&hourly={VAR}"
           f"&wind_speed_unit=ms&timezone=GMT&past_days={days}&forecast_days=1&models={','.join(MODELS)}")
    h = json.loads(get(url))["hourly"]
    return {m: {t + ":00Z": v for t, v in zip(h["time"], h.get(f"{VAR}_{m}") or []) if v is not None}
            for m in MODELS}


def main():
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {"spots": {}}
    age_h = (time.time() - OUT.stat().st_mtime) / 3600 if OUT.exists() else 1e9
    spots = load_spots()
    # asukoht on võtmes, et spoti koordinaatide muutmisel küsitaks andmed uuesti
    key = lambda s: f"{s['name']}|{s['lat']}|{s['lon']}"
    todo = [s for s in spots if key(s) not in old["spots"] or age_h > MAX_AGE_H]
    if not todo:
        print("  eelmise päeva ennustused on värsked")
        return
    now = datetime.now(timezone.utc)
    cut = iso(now - timedelta(days=KEEP_DAYS))
    recent = min(KEEP_DAYS, int(age_h / 24) + 2)

    def job(s):
        have = old["spots"].get(key(s))
        try:
            new = fetch(s, recent if have else KEEP_DAYS)
        except Exception as e:
            print(f"  ! {s['name']}: {e}", file=sys.stderr)
            return key(s), have
        merged = {m: {**(have or {}).get(m, {}), **v} for m, v in new.items()}
        return key(s), {m: {t: w for t, w in v.items() if t >= cut} for m, v in merged.items()}

    with ThreadPoolExecutor(4) as ex:
        got = dict(ex.map(job, todo))
    known = {key(s) for s in spots}
    result = {k: v for k, v in {**old["spots"], **got}.items() if v and k in known}
    if any(v is None for v in got.values()) and not result:
        sys.exit("Eelmise päeva ennustusi ei saadud.")
    OUT.write_text(json.dumps({"spots": result}, separators=(",", ":")), encoding="utf-8")
    print(f"  eelmise päeva ennustused: {len(result)} spotti, {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
