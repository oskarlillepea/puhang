# Puhang

Tuuleennustuse äpp. **1. osa: andmete kogumine.** Iga tund salvestatakse
ilmamudelite ennustused ja päris mõõtmised, et hiljem treenida spotipõhine
täpsem mudel.

## Mida kogutakse

| Tabel | Allikas | Sisu |
|---|---|---|
| `forecasts` | [Open-Meteo](https://open-meteo.com) | 9 ilmamudelit, kuni 14 päeva ette (üle 7 päeva ainult ECMWF, ECMWF AI ja GFS), tunniti: tuul, puhang, suund, õhutemperatuur, sademed, pilvisus, äikese potentsiaal (CAPE) ja ilmakood (95–99 = äike). |
| `marine_forecasts` | [Open-Meteo Marine](https://open-meteo.com/en/docs/marine-weather-api) | 3 lainemudelit (laine kõrgus, periood, suund, tuulelaine, ummiklaine) ja veetemperatuur. |
| `observations` | [Ilmateenistus](https://www.ilmateenistus.ee/teenused/ilmainfo/eesti-vaatlusvorgu-andmed-xml/) (reaalaja feed + tunniarhiiv vahelejäänud tundide jaoks) | ~40 tuulejaama tunnimõõtmised: tuul, max puhang, suund, õhu- ja veetemperatuur, sademed. |

**Ilmamudelid:** DMI HARMONIE, KNMI HARMONIE, MET Nordic (1 km), DWD ICON-EU,
Météo-France ARPEGE, ECMWF IFS, ECMWF AIFS (tehisintellekti mudel, puhanguid ei anna),
NOAA GFS, UK Met Office. Igaüks ulatub nii kaugele, kui mudel ise ennustab
(HARMONIE ja MET Nordic umbes 2,5 päeva, ICON-EU 5, UKMO 7, ECMWF ja GFS kuni 14 päeva; üle 7 päeva salvestatakse ainult 00 UTC arvutus).

**Mida täpselt salvestatakse:** mudeli arvutused, mis algavad iga 3 tunni tagant (00, 03, … 21 UTC).
Ennustus kuni 3 päeva ette tuleb kõigist, kaugem ainult 00 ja 12 arvutusest.
Iga arvutus salvestatakse ainult üks kord.

Ajad on UTC, tuul **m/s**, suunad kraadides (kust tuul või laine tuleb).
Sõlmedes näed samu andmeid vaadetest `forecasts_kn` ja `observations_kn`
(lisaveerud `wind_kn`, `gust_kn`).

## Käivitamine oma arvutis

```bash
cd ~/CLAUDE/puhang
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python collect.py
```

Andmed lähevad selle kuu faili, näiteks `data/puhang-2026-11.db`. Vaatamiseks:

```bash
sqlite3 -header -column data/puhang-2026-11.db "select * from forecasts_kn limit 10"
```

## Äpp (veebiäpp)

`site/` kaustas on veebiäpp (index.html, app.js, style.css), mis loeb faili `site/data.json`.
`export.py` teeb selle andmebaasist: iga spoti kohta iga mudeli viimane ennustus,
mudelite keskmine, lained, viimane mõõtmine ja mudelite täpsus viimase 48 h jooksul.

```bash
.venv/bin/python export.py
cd site && python3 -m http.server 8790
```

Seejärel ava brauseris http://localhost:8790. Seaded (ühik, varustus, lemmikud)
salvestuvad brauserisse.

## Mudelite täpsus

```bash
.venv/bin/python analyze.py --kn
```

Näitab iga spoti kohta, kui palju iga mudel keskmiselt eksib (tuul ja puhang) ja kas ta
ennustab süsteemselt liiga palju (+) või liiga vähe (−).

## Spoti lisamine

1. Leia lähimad tuulejaamad: `.venv/bin/python collect.py --nearest 59.47 24.82`
2. Lisa `spots.yaml`-i uus plokk (`name`, `lat`, `lon`, `station`, `backup_stations`).
   Lainesõidukohale lisa `wave: true`. Sobivad tuulesuunad kirjuta kujul
   `good_dirs: [[alates, kuni]]` kraadides (lubatud on mitu vahemikku, parima suuna jaoks `best_dirs`).
   Kui muudad olemasoleva spoti koordinaate, kustuta andmebaasist selle vanad ennustused.
3. Käivita `collect.py`. Uus spot hakkab ennustusi saama järgmisest käivitusest.

Mõõtmisi kogutakse niikuinii kõigist jaamadest, seega `station` on infoks
mudeli treenimisel (milline jaam spotti kõige paremini kirjeldab).

## GitHub Actions

`.github/workflows/collect.yml` käivitab skripti iga tund.

**Andmed on GitHub Releases all, mitte git'is.** Iga kuu jaoks on oma release
`data-AAAA-KK` failiga `puhang-AAAA-KK.db.gz` (kokkupakitud SQLite, ~15 MB kuus).
Kord päevas tehakse sinna ka varukoopia. Git'i ajalugu ei kasva ja GitHubi 100 MB
failipiir ei sega.

**Andmete allalaadimine:** repo lehel paremal **Releases** → vali kuu → laadi alla
`puhang-AAAA-KK.db.gz` → pakid lahti topeltklõpsuga.

Seadistamine:
1. Lae repo'sse üles kõik failid peale `data/` ja `.venv/` (Add file → Upload files).
   `.github/workflows/collect.yml` tee veebis: Add file → Create new file.
2. Actions → "Kogu andmed" → **Run workflow**, et kohe proovida.

GitHubi ajastus võib hilineda või tunde vahele jätta (alguses tuli ~3 käivitust päevas). Seepärast:
- vahelejäänud mõõtmised täidetakse järgmisel käivitusel Ilmateenistuse tunniarhiivist;
- Tunniti uuenevate mudelite (MET Nordic, KNMI) 00/06/12/18 arvutus võib vahele jääda.

## Täpsus

`accuracy.py` küsib Open-Meteo Previous Runs API-st päev varem tehtud ennustused (31 päeva, `data/eelmine_paev.json`) ja `export.py` võrdleb neid põhijaama mõõtmistega: keskmine viga ja kalle mudelite kaupa (30 päeva) ning 7 päeva graafik. Jookseb kohalikus serveris, GitHub Actions seda ei vaja.
