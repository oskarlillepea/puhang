"""Puhang – kohalik arendusserver (site/ kaust).

- Brauser ei puhverda faile (alati uusim versioon).
- Taustal uuendab andmeid iga tund (collect.py → accuracy.py → export.py → mapgrid.py),
  kell XX:25, kui Ilmateenistuse tunni mõõtmised on avaldatud.
  Logi: data/uuendus.log

Kasutus:  python3 serve.py [port]   (vaikimisi 8790)
"""
import functools
import http.server
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).parent
PY = ROOT / ".venv" / "bin" / "python"
LOG = ROOT / "data" / "uuendus.log"
MINUTE = 25


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def log_message(self, *args):  # vaikne konsool
        pass


def refresh():
    LOG.parent.mkdir(exist_ok=True)
    with LOG.open("a", encoding="utf-8") as log:
        log.write(f"\n=== {datetime.now():%Y-%m-%d %H:%M} ===\n")
        for script in ("collect.py", "accuracy.py", "export.py", "mapgrid.py"):
            try:
                r = subprocess.run([str(PY), script], cwd=ROOT, capture_output=True, text=True, timeout=900)
                log.write(r.stdout[-1500:] + (r.stderr[-800:] if r.returncode else ""))
            except Exception as e:  # üks viga ei tohi serverit peatada
                log.write(f"{script}: VIGA {e}\n")
            log.flush()


def updater():
    while True:
        now = datetime.now()
        wait = ((MINUTE - now.minute) % 60) * 60 - now.second
        time.sleep(wait if wait > 0 else 3600 + wait)
        refresh()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8790
threading.Thread(target=updater, daemon=True).start()
handler = functools.partial(NoCache, directory=str(ROOT / "site"))
http.server.ThreadingHTTPServer(("", port), handler).serve_forever()
