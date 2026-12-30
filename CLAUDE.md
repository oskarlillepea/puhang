# Puhang

Tuuleennustuse äpp Eesti lohe-/purjelaua- ja lainespottidele. Eesmärk: koguda
ilmamudelite ennustused + päris mõõtmised ja treenida nende põhjal
spotipõhine täpsem mudel. Kasutaja suhtleb eesti keeles ja on algaja.
Hoia lahendused lihtsad.

## Seis
- **1. osa (tehtud): andmete kogumine.** `collect.py` jookseb iga tund GitHub Actionsis.
- **Äpp (tehtud):** `site/` + `export.py`, avaldab GitHub Pages (`collect.yml` lõpus).
- Tulemas: alarmid ja kokkuvõtted (vajab serverit), täpsuse analüüs, oma parandatud mudel.

## Failid
- `collect.py`: kogu loogika. Open-Meteo (ilm + meri) + Ilmateenistuse XML → SQLite.
- `spots.yaml`: spotid (nimi, lat, lon, lähim EMHI jaam, varujaamad, `wave`, `good_dirs`, `best_dirs`).
- `export.py`: andmebaas → `site/data.json` (ajatelg -24 h … +336 h, iga mudeli viimane arvutus, keskmine,
  lained, viimane mõõtmine põhijaamast või varujaamast, täpsus viimase 30 päeva kohta).
- `accuracy.py`: päev varem tehtud ennustused (Open-Meteo Previous Runs API) → `data/eelmine_paev.json`, millest `export.py` arvutab täpsuse.
- `site/`: vanilla JS veebiäpp kujunduse järgi, 4 vaadet: #/ (Spotid), #/spot/Nimi, #/kaart, #/alarmid, #/profiil.
  Kaart: Leaflet, OSM halltoonides (`mix-blend-mode: multiply`) värvilise tuulevälja peal + liikuvad tuulejooned
  (canvas'id Leafleti pane'ides). Tuuleväli: Open-Meteo ruudustik (11×17 punkti, 72 h) laetakse BRAUSERIS,
  vahemälu localStorage'is 1 h. Värviskaala `STOPS` (sõlmed) on kujundusest. CARTO plaadid vajavad API-võtit, ära kasuta.
  Alarmid: reeglid localStorage'is, kontrollitakse äpis (push-teavitusi veel pole).
  Seaded localStorage'is. Alad ja algvarustus: `SPORT_TEMPLATES` (purjelaud, wingfoil, lohe; wave-alad vajavad lainet). Kujundus: https://claude.ai/artifact/BkugBUignA4DWpCeexzc6i
- `SPEC.md`: äpi funktsioonid (kasutaja seaded, varustus, alarmid, kokkuvõtted, lained).
- `data/puhang-AAAA-KK.db`: kuu andmebaas, tabelid `forecasts`, `marine_forecasts`, `observations`.
  Skeem on `collect.py` failis `TABLES`; `open_db()` lisab puuduvad veerud ise (ALTER TABLE).
- `.github/workflows/collect.yml`: tunnine käivitus. Andmebaas on GitHub Release'is `data-AAAA-KK`
  (`puhang-AAAA-KK.db.gz`, `gh release download/upload --clobber`, päevane varukoopia kell 00 UTC).
  Kui release on olemas, aga allalaadimine ebaõnnestub, siis töö katkeb meelega (et kuud üle ei kirjutataks).

## Olulised detailid
- Ilmamudelid ja metaandmete kaustad on `collect.py` failis `MODELS`. Need erinevad API nimest:
  `icon_eu`→`dwd_icon_eu`, `metno_nordic`→`metno_nordic_pp`, `gfs_global`→`ncep_gfs013`,
  `arpege_europe`→`meteofrance_arpege_europe`. Marine meta on marine-api.open-meteo.com all.
- Veetemperatuur tuleb mudelist `meteofrance_currents` (laine veerud tühjad), lainemudelites on see tühi.
  Marine andmed kogutakse kõigile spottidele, `wave: true` on äpi jaoks (lainesõidukoht).
- Salvestatakse arvutused, mis algavad iga 3 h (`MAIN_RUNS` 00,03,…,21 UTC). Kuni 72 h ette
  kõigist, kaugem ainult 00/12 (`LONG_RUNS`). Põhjus: andmemaht (~4–5 MB päevas pakkimata).
  Mudel, mille viimane arvutus pole põhiarvutus, jäetakse sel tunnil vahele.
- ECMWF AIFS ei anna puhanguid ega CAPE-t, MET Nordic ja KNMI ei anna CAPE-t (NULL).
- Topelt ridu ei teki: PRIMARY KEY (WITHOUT ROWID) + `INSERT OR IGNORE`. Ennustuse võti on
  (spot, model, model_run, valid_time), mõõtmise võti (source, station, obs_time).
- Kui olemasoleva spoti koordinaate muuta, kustuta selle vanad read, muidu jäävad sama
  mudeliarvutuse vanad read alles.
- `good_dirs` / `best_dirs: [[alates, kuni], ...]` = sobivad / parimad tuulesuunad kraadides.
  Kasutaja kirjeldas neid sõnadega, kraadid on tõlgendus.
- Tuul salvestatakse m/s. Sõlmed vaadetest `forecasts_kn` / `observations_kn` (×1.943844).
  `obs_time` = EMHI feedi aeg ümardatud alla täistunnini.
- **GitHubi ajastus on ebausaldusväärne:** 16.–23.11 käivitus skript ainult ~3 korda päevas. Seepärast
  täidab `backfill_archive()` iga käivitusega puuduvad tunnid Ilmateenistuse tunniarhiivist
  (HTML-tabel, kellaaeg Eesti ajas, max 40 tundi korraga, 8 päeva tagasi, ainult jooksev kuu),
  allikas `ilmateenistus_tund`. Arhiivis pole veetemperatuuri. `export.py` ja `analyze.py`
  eelistavad arhiiviridu (feedi `ilmateenistus` hetkenäit erineb veidi ametlikust tunniväärtusest).
- Cron on `9,29,49 * * * *`, aga alla 45 min vanade andmete korral lõpetab töö kohe. Eeldab avalikku repot (privaatsel on 2000 tasuta minutit kuus).
- `analyze.py`: iga mudeli MAE/nihe spoti jaama vastu (ennustus 3–30 h ette), `--kn` sõlmedes.
- Kõik ajad UTC ISO-vormingus (`2026-11-16T18:00:00Z`).
- Open-Meteo `forecast_hours` algab praegusest tunnist, seega mineviku ennustustunde (enne kogumist) andmebaasis pole.
- Lokaalselt Python 3.9 (ära kasuta 3.10+ süntaksit), Actionsis 3.12. Ainus sõltuvus: pyyaml.
- Mõõtmisallikad, mida ei kasuta enne luba:
  - gis.ee (`api.gis.ee/v2/stations`) koondab teiste allikate jaamu (Windguru jt), sh jaamad
    Laulasmaa ja Vääna-Jõesuu spotil. Küsida info@gis.ee.
  - TalTech MSI jaamad (on-line.msi.ttu.ee): avalikult on ainult meretase, tuulefeedi pole.
    Küsida jaamad@taltech.ee.
- Windguru ennustusi ei kasutata: avalikku API-t pole ja kraapimine on nende tingimustega keelatud.
- Kasutajal pole `gh` CLI-d. Muudatused jõuavad GitHubi käsitsi üleslaadimisega veebis.

## Kaardi ruudustik (mapgrid.py)
- `mapgrid.py` kirjutab `site/grid-{best,ecmwf,icon,gfs,sea}.json` (Eesti ümbrus, tihe) ja `grid-{wide,seawide}.json` (Läänemeri 53–66°N, 9–31°E, ~50 km). Kaart kasutab laia ala seal, kus tihedat pole. Äpi kaart loeb ainult neid faile – telefonid ei küsi Open-Meteost otse (tasuta limiit ~10 000 punkti-päringut päevas).
- Uuendab ainult kui fail on vanem kui 5 h (`--force` sunnib). Mudelite vahel 15 s paus, muidu Open-Meteo 429.
- GitHub Actionsis hoiab failid käivituste vahel alles `actions/cache`.

## Kaardi aluskiht (30.12.2026)
- Kaart on Windguru moodi: valgest algav värviskaala (tumedas režiimis tumesinisest), tume rannajoon, järved, suured teed, linnanimed, tumedad tuulekriipsud.
- Rannajoon tuleb failist `site/rand.json` (OSM + Natural Earth), selle teeb `tools/rannajoon.py`. Faili pole vaja iga päev uuendada.
- OSM-i tänavakaart laetakse suurel kaardil alles suumist 11.
