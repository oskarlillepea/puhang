"""Teeb failist OSM + Natural Earth andmetest kaardi aluskihi site/rand.json (käivita ainult siis, kui rannajoont on vaja uuendada).

Kasutus: python tools/rannajoon.py <kaust, kus on coast.json lakes.json roads.json ne_land.json ne_lakes.json>
Rannajoon: © OpenStreetMap contributors (ODbL). Kaugemad riigid: Natural Earth (public domain).
Väljund: rõngad täisarvudena (1e-4 kraadi, deltad). Rõnga lõigud, mis jooksevad mööda EDGES jooni, on lõikekohad, neid ei joonistata.
"""
import json, math, sys
from pathlib import Path

SRC, OUT = Path(sys.argv[1]), Path(__file__).resolve().parent.parent / "site" / "rand.json"
S0, W0, N0, E0 = 56.9, 21.0, 60.5, 28.6        # täpne ala (OSM)
S1, W1, N1, E1 = 52.0, 6.0, 67.5, 34.0         # lai ala (Natural Earth)
MX, MY = 111320 * math.cos(math.radians(59)), 110570
load = lambda n: json.loads((SRC / n).read_text())


on_edge = lambda a: a[0] in (W0, E0, W1, E1) or a[1] in (S0, N0, S1, N1)   # lõikekoha punkte ei tohi kaotada


def simplify(p, tol):
    """Douglas-Peucker meetrites, enne eemaldame väga lähestikku punktid."""
    q = [p[0]]
    for a in p[1:-1]:
        if on_edge(a) or math.hypot((a[0] - q[-1][0]) * MX, (a[1] - q[-1][1]) * MY) > tol / 3:
            q.append(a)
    q.append(p[-1])
    n = len(q)
    if n < 5:
        return q
    X, Y = [a[0] * MX for a in q], [a[1] * MY for a in q]
    keep = [False] * n
    m = max(range(n), key=lambda i: (X[i] - X[0]) ** 2 + (Y[i] - Y[0]) ** 2) if q[0] == q[-1] else 0
    keep[0] = keep[-1] = keep[m] = True
    for i in range(n):
        keep[i] = keep[i] or on_edge(q[i])
    k = [i for i in range(n) if keep[i]]
    st = list(zip(k, k[1:]))
    while st:
        a, b = st.pop()
        if b - a < 2:
            continue
        dx, dy = X[b] - X[a], Y[b] - Y[a]
        L = math.hypot(dx, dy) or 1e-9
        best, k = 0, 0
        for i in range(a + 1, b):
            d = abs(dx * (Y[i] - Y[a]) - dy * (X[i] - X[a])) / L
            if d > best:
                best, k = d, i
        if best > tol:
            keep[k] = True
            st += [(a, k), (k, b)]
    return [a for a, f in zip(q, keep) if f]


def area(r):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1])) / 2 * MX * MY / 1e6


def stitch(ways, directed=True):
    """Liidab lõigud otspunktide järgi. directed: suund loeb (rannajoon, maa on vasakul)."""
    ways = [w for w in ways if len(w) > 1]
    at, used, out = {}, [False] * len(ways), []
    for i, w in enumerate(ways):
        at.setdefault(w[0], []).append(i)
        if not directed:
            at.setdefault(w[-1], []).append(i)
    heads = set(w[0] for w in ways) - set(w[-1] for w in ways) if directed else set()
    for i in sorted(range(len(ways)), key=lambda i: ways[i][0] not in heads):
        if used[i]:
            continue
        used[i], c = True, list(ways[i])
        while c[0] != c[-1]:
            j = next((j for j in at.get(c[-1], []) if not used[j]), None)
            if j is None:
                break
            used[j] = True
            w = ways[j] if ways[j][0] == c[-1] else ways[j][::-1]
            c += w[1:]
        out.append(c)
    return out


inside = lambda p: W0 <= p[0] <= E0 and S0 <= p[1] <= N0


def cross(a, b):
    """Punkt, kus lõik a (sees) -> b (väljas) ületab ala piiri."""
    t = 1.0
    for k, lo, hi in ((0, W0, E0), (1, S0, N0)):
        if b[k] < lo: t = min(t, (lo - a[k]) / (b[k] - a[k]))
        if b[k] > hi: t = min(t, (hi - a[k]) / (b[k] - a[k]))
    p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    for k, lo, hi in ((0, W0, E0), (1, S0, N0)):
        for e in (lo, hi):
            if abs(p[k] - e) < 1e-7: p[k] = e
    return tuple(p)


def pos(p):
    """Asukoht ala äärel vastupäeva (0..4)."""
    x, y = (p[0] - W0) / (E0 - W0), (p[1] - S0) / (N0 - S0)
    if p[1] == S0: return x
    if p[0] == E0: return 1 + y
    if p[1] == N0: return 3 - x
    return 4 - y


def fine_rings():
    ways = [[(g["lon"], g["lat"]) for g in e["geometry"]] for e in load("coast.json")["elements"]]
    rings, runs = [], []
    for c in stitch(ways):
        closed = c[0] == c[-1]
        if all(map(inside, c)):
            if closed: rings.append(c)
            else: print("  hoiatus: lahtine rannajoon", c[0], c[-1])
            continue
        if closed:                              # alusta väljast, et lõigud oleks terved
            k = next(i for i, p in enumerate(c) if not inside(p))
            c = c[k:] + c[1:k + 1]
        run = []
        for a, b in zip(c, c[1:]):
            ia, ib = inside(a), inside(b)
            if ia and not run: run = [a]
            if not ia and ib: run = [cross(b, a), b]
            elif ia and ib: run.append(b)
            elif ia: runs.append(run + [cross(a, b)]); run = []
        if run: print("  hoiatus: rannajoon lõpeb ala sees", run[-1])
    corners = [(1, (E0, S0)), (2, (E0, N0)), (3, (W0, N0)), (4, (W0, S0))]
    left = list(range(len(runs)))
    while left:
        first = left.pop(0); r = list(runs[first]); start = pos(r[0])
        while True:
            t = pos(r[-1])
            cand = [((pos(runs[j][0]) - t) % 4, j) for j in left] + [((start - t) % 4, None)]
            d, j = min(cand, key=lambda c: c[0])
            r += [p for o, p in sorted(((k - t) % 4, p) for k, p in corners) if 0 < o < d]
            if j is None: break
            left.remove(j); r += runs[j]
        rings.append(r + [r[0]])
    out = []
    for r in rings:
        a = area(r); lat, lon = r[0][1], r[0][0]
        ee = 57.75 < lat < 59.75 and lon > 21.6
        if abs(a) < (0.015 if ee else 0.12): continue
        out.append(simplify(r, 25 if ee or abs(a) > 5000 else 60))
    return out


def clip(r, box):
    """Sutherland-Hodgman: hulknurk ristküliku sisse."""
    w, s, e, n = box
    for k, v, sg in ((0, w, 1), (0, e, -1), (1, s, 1), (1, n, -1)):
        out = []
        for a, b in zip(r, r[1:] + r[:1]):
            ia, ib = (a[k] - v) * sg >= 0, (b[k] - v) * sg >= 0
            if ia != ib:
                t = (v - a[k]) / (b[k] - a[k]); q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; q[k] = v
            if ia: out.append(a)
            if ia != ib: out.append(tuple(q))
        r = out
        if len(r) < 3: return []
    return r + [r[0]]


def wide(name, amin):
    boxes = [(W1, S1, E1, S0), (W1, N0, E1, N1), (W1, S0, W0, N0), (E0, S0, E1, N0)]
    out = []
    for f in load(name)["features"]:
        g = f["geometry"]
        for poly in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]):
            for ring in poly:
                r = [tuple(p[:2]) for p in ring[:-1]]
                if max(p[0] for p in r) < W1 or min(p[0] for p in r) > E1 or max(p[1] for p in r) < S1: continue
                for b in boxes:
                    c = clip(r, b)
                    if c and abs(area(c)) > amin: out.append(simplify(c, 250))
    return out


def lakes():
    out = []
    for e in load("lakes.json")["elements"]:
        ms = [[(g["lon"], g["lat"]) for g in m["geometry"]] for m in e.get("members", []) if m.get("geometry")] if e["type"] == "relation" else [[(g["lon"], g["lat"]) for g in e["geometry"]]]
        rs = [r for r in stitch(ms, False) if r[0] == r[-1] and len(r) > 3]
        big = max((abs(area(r)) for r in rs), default=0)
        if big > 0.8: out += [simplify(r, 30) for r in rs if abs(area(r)) > 0.1]
    return out


def roads():
    by = {}
    for e in load("roads.json")["elements"]:
        t = e["tags"]
        by.setdefault((t["highway"] == "primary", t.get("ref")), []).append([(g["lon"], g["lat"]) for g in e["geometry"]])
    res = [[], []]
    for (minor, _), ws in by.items():
        for c in stitch(ws, False):
            c = simplify(c, 90)
            if sum(math.hypot((a[0] - b[0]) * MX, (a[1] - b[1]) * MY) for a, b in zip(c, c[1:])) > 1500: res[minor].append(c)
    return res


def enc(lines):
    out = []
    for l in lines:
        q, px, py = [], 0, 0
        for x, y in l:
            x, y = round(x * 1e4), round(y * 1e4)
            if q and x == px and y == py: continue
            q += [x - px, y - py]; px, py = x, y
        if len(q) > 3: out.append(q)
    return out


def seams(fine, far):
    """Lõigud, kus kaks andmetükki maismaal kokku saavad: nende vahele jääks muidu peenike pilu."""
    out = []
    for k, v, rs in ((1, S0, [r for r in far if max(p[1] for p in r) <= S0]), (1, N0, [r for r in far if min(p[1] for p in r) >= N0]), (0, W0, fine), (0, E0, fine)):
        iv = [sorted((a[1 - k], b[1 - k])) for r in rs for a, b in zip(r, r[1:]) if a[k] == v == b[k]]
        xs = sorted({x for i in iv for x in i})
        for a, b in zip(xs, xs[1:]):
            m = (a + b) / 2
            if sum(i[0] < m < i[1] for i in iv) % 2:      # paaris arv = lõikamisest jäänud edasi-tagasi serv merel
                out.append([(a, v), (b, v)] if k else [(v, a), (v, b)])
    return out


main, minor = roads()
fine, far = fine_rings(), wide("ne_land.json", 1)
d = {"edges": {"lat": [S1, S0, N0, N1], "lon": [W1, W0, E0, E1]}, "land": enc(fine), "wide": enc(far), "seams": enc(seams(fine, far)),
     "lakes": enc(lakes()), "widelakes": enc(wide("ne_lakes.json", 40)), "roads": enc(main), "roads2": enc(minor)}
OUT.write_text(json.dumps(d, separators=(",", ":")))
print({k: (len(v), sum(map(len, v)) // 2) for k, v in d.items() if k != "edges"}, OUT.stat().st_size // 1024, "KB")
