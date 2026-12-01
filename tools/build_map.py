"""
Build the map data used by the app from GADM 4.1 boundaries of Lebanon.

  python3 tools/build_map.py

Input  (tools/source/):  gadm41_LBN_2.json  (districts / qadaa)
                         gadm41_LBN_3.json  (municipalities)
Output (data/):          districts.json            all districts, small
                         towns/<district>.json     towns of one district, loaded on zoom

Coordinates are projected once here (local equirectangular, 1 unit ~ 0.9 km
at 1000 units per degree) and simplified, so the browser only draws SVG paths.
"""
import json, math, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(HERE, "source")
OUT = os.path.join(ROOT, "data")

LON0, LAT0, K = 35.08, 34.72, 1000.0
COSL = math.cos(math.radians(33.9))

def proj(lon, lat):
    return ((lon - LON0) * K * COSL, (LAT0 - lat) * K)

# GADM name -> (id, display name, governorate)
DISTRICTS = {
    "Akkar": ("akkar", "Akkar", "Akkar"),
    "Hermel": ("hermel", "Hermel", "Baalbek-Hermel"),
    "Baalbeck": ("baalbek", "Baalbek", "Baalbek-Hermel"),
    "Minieh-Danieh": ("minieh", "Minieh-Danniyeh", "North"),
    "Tripoli": ("tripoli", "Tripoli", "North"),
    "Zgharta": ("zgharta", "Zgharta", "North"),
    "Koura": ("koura", "Koura", "North"),
    "Bcharre": ("bsharri", "Bsharri", "North"),
    "Batroun": ("batroun", "Batroun", "North"),
    "Jubail": ("jbeil", "Jbeil", "Mount Lebanon"),
    "Kasrouane": ("keserwan", "Keserwan", "Mount Lebanon"),
    "ElMetn": ("metn", "Metn", "Mount Lebanon"),
    "Baabda": ("baabda", "Baabda", "Mount Lebanon"),
    "Aley": ("aley", "Aley", "Mount Lebanon"),
    "Chouf": ("chouf", "Chouf", "Mount Lebanon"),
    "Beirut": ("beirut", "Beirut", "Beirut"),
    "Saida": ("saida", "Saida", "South"),
    "Jezzine": ("jezzine", "Jezzine", "South"),
    "Sour": ("sour", "Sour", "South"),
    "Nabatiyeh": ("nabatieh", "Nabatieh", "Nabatieh"),
    "BintJbayl": ("bintjbeil", "Bint Jbeil", "Nabatieh"),
    "Marjaayoun": ("marjayoun", "Marjayoun", "Nabatieh"),
    "Hasbaya": ("hasbaya", "Hasbaya", "Nabatieh"),
    "Zahleh": ("zahle", "Zahle", "Bekaa"),
    "WestBekaa": ("wbekaa", "West Bekaa", "Bekaa"),
    "Rachiaya": ("rashaya", "Rashaya", "Bekaa"),
}

def rdp(pts, eps):
    if len(pts) < 4:
        return pts
    stack, keep = [(0, len(pts) - 1)], [False] * len(pts)
    keep[0] = keep[-1] = True
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]; bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        L = math.hypot(dx, dy) or 1e-9
        best, idx = -1, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            d = abs(dy * px - dx * py + bx * ay - by * ax) / L
            if d > best:
                best, idx = d, i
        if best > eps:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]

def simplify_ring(r, eps):
    """RDP on a closed ring: split at the point farthest from the start so both halves have distinct ends."""
    if len(r) < 5:
        return r
    m = max(range(len(r)), key=lambda i: math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]))
    return rdp(r[:m + 1], eps) + rdp(r[m:], eps)[1:]

def rings_of(geom):
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    for poly in polys:
        for ring in poly:
            yield [proj(x, y) for x, y in ring]

def area(r):
    return sum(r[i][0] * r[i - 1][1] - r[i - 1][0] * r[i][1] for i in range(len(r))) / 2

def path_d(rings):
    out = []
    for r in rings:
        out.append("M" + "L".join(f"{x:.1f},{y:.1f}" for x, y in r[:-1] if True) + "Z")
    return "".join(out)

def inside(pt, rings):
    x, y = pt; c = False
    for r in rings:
        for i in range(len(r)):
            (x1, y1), (x2, y2) = r[i - 1], r[i]
            if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                c = not c
    return c

def seg_dist(p, a, b):
    (px, py), (ax, ay), (bx, by) = p, a, b
    dx, dy = bx - ax, by - ay
    t = 0 if dx == dy == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)

def label_point(rings):
    """Pole of inaccessibility by coarse-to-fine grid search: a point well inside the shape."""
    main = max(rings, key=lambda r: abs(area(r)))
    xs = [p[0] for p in main]; ys = [p[1] for p in main]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    edges = [(main[i - 1], main[i]) for i in range(len(main))]
    best, bp = -1, ((x0 + x1) / 2, (y0 + y1) / 2)
    cx, cy, w, h = (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0
    for _ in range(4):
        n = 12
        for i in range(n + 1):
            for j in range(n + 1):
                p = (cx - w / 2 + w * i / n, cy - h / 2 + h * j / n)
                if not inside(p, [main]):
                    continue
                d = min(seg_dist(p, a, b) for a, b in edges)
                if d > best:
                    best, bp = d, p
        cx, cy, w, h = bp[0], bp[1], w / 3, h / 3
    return [round(bp[0], 1), round(bp[1], 1)], round(best, 1)

def bbox(rings):
    xs = [p[0] for r in rings for p in r]; ys = [p[1] for r in rings for p in r]
    return [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)]

def pretty(name):
    name = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", name)
    return name.replace("(", " (").replace("  ", " ").strip()

def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")

def main():
    d2 = json.load(open(os.path.join(SRC, "gadm41_LBN_2.json")))
    d3 = json.load(open(os.path.join(SRC, "gadm41_LBN_3.json")))
    os.makedirs(os.path.join(OUT, "towns"), exist_ok=True)

    parts = {}
    for f in d2["features"]:
        did = DISTRICTS[f["properties"]["NAME_2"]][0]
        parts.setdefault(did, []).extend(rings_of(f["geometry"]))
    districts = []
    for gname, (did, name, gov) in DISTRICTS.items():
        rings = [simplify_ring(r, 0.35) for r in parts[did]]
        rings = [r for r in rings if len(r) >= 4 and abs(area(r)) > 2]
        lp, r = label_point(rings)
        districts.append({"id": did, "name": name, "gov": gov, "d": path_d(rings),
                          "c": lp, "r": r, "b": bbox(rings)})

    towns = {}
    for f in d3["features"]:
        p = f["properties"]
        did = DISTRICTS[p["NAME_2"]][0]
        if p["NAME_3"] == "Conflict":  # GADM's placeholder for an unassigned strip, not a town
            continue
        rings = [simplify_ring(r, 0.12) for r in rings_of(f["geometry"])]
        rings = [r for r in rings if len(r) >= 4 and abs(area(r)) > 0.02]
        if not rings:
            continue
        lp, rad = label_point(rings)
        name = pretty(p["NAME_3"])
        tid = did + "--" + slug(name)
        lst = towns.setdefault(did, [])
        if any(t["id"] == tid for t in lst):
            tid += "-" + str(len(lst))
        lst.append({"id": tid, "name": name, "d": path_d(rings), "c": lp, "r": rad,
                    "a": round(sum(abs(area(r)) for r in rings), 1)})

    xs = [d["b"] for d in districts]
    view = [min(b[0] for b in xs), min(b[1] for b in xs), max(b[2] for b in xs), max(b[3] for b in xs)]
    meta = {"source": "GADM 4.1 (gadm.org)", "projection": {"lon0": LON0, "lat0": LAT0, "k": K, "cos": COSL},
            "view": view, "districts": districts,
            "towns": {k: [{"id": t["id"], "name": t["name"], "c": t["c"]} for t in v] for k, v in towns.items()}}
    json.dump(meta, open(os.path.join(OUT, "districts.json"), "w"), separators=(",", ":"))
    for did, lst in towns.items():
        json.dump(lst, open(os.path.join(OUT, "towns", did + ".json"), "w"), separators=(",", ":"))
    total = sum(len(v) for v in towns.values())
    print(f"{len(districts)} districts, {total} towns")

if __name__ == "__main__":
    main()
