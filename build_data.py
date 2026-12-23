"""Build items.json and store.json from a downloaded copy of ilovetraderjoes.com.

Usage: python3 -I build_data.py <dir holding index.html and finder.json>
"""
import html, json, re, sys
from collections import Counter, defaultdict
from pathlib import Path

src = Path(sys.argv[1])
out = Path(__file__).resolve().parent
page = (src / "index.html").read_text()
finder = json.loads((src / "finder.json").read_text())

# The source site uses British spelling; the data files use American.
US = {"centre": "center", "centrepiece": "centerpiece", "centrepieces": "centerpieces",
      "grey": "gray", "colour": "color", "colours": "colors", "flavour": "flavor", "flavours": "flavors"}
def us(text):
    def fix(m):
        w = m.group(0)
        if w == "Grey" and text[:m.start()].endswith("Earl "):
            return w  # Earl Grey is a product name
        r = US.get(w.lower())
        return w if r is None else (r.capitalize() if w[0].isupper() else r)
    return re.sub(r"[A-Za-z]+", fix, text)

secs = [us(s) for s in finder["secs"]]

# ---- floor plan -----------------------------------------------------------
svg = page[page.find("<svg"):page.find("</svg>")]
fixtures = []
for m in re.finditer(r'<g class="(fx[^"]*|rc|nf)"([^>]*)>(.*?)</g>', svg, flags=re.S):
    cls, attrs, body = m.groups()
    s = re.search(r'data-s="([^"]*)"', attrs)
    t = re.search(r"translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\)", attrs)
    r = re.search(r'<rect x="[-\d.]+" y="[-\d.]+" width="([\d.]+)" height="([\d.]+)"', body)
    label = " ".join(re.findall(r"<tspan[^>]*>([^<]*)</tspan>", body))
    title = html.unescape(re.search(r"<title>(.*?)</title>", body, flags=re.S).group(1))
    fixtures.append({
        "sec": secs.index(us(html.unescape(s.group(1)))) if s else -1,
        "kind": cls.split()[0],
        "x": float(t.group(1)), "y": float(t.group(2)), "rot": float(t.group(3)),
        "w": float(r.group(1)), "h": float(r.group(2)),
        "label": us(html.unescape(label)),
        "title": us(title.split(".")[0]),
    })

def poly(cls):
    pts = re.search(r'<polygon class="%s"[^>]*points="([^"]*)"' % cls, svg).group(1)
    return [[float(v) for v in p.split(",")] for p in pts.split()]

store = {
    "name": "Long Island City",
    "viewBox": [60, 40, 1320, 830],
    "wall": poly("wall"),
    "off": poly("off"),
    "entrance": [1340, 125],
    "checkout": [778, 545],
    "secs": secs,
    "fixtures": fixtures,
}
(out / "store.json").write_text(json.dumps(store, separators=(",", ":")))

# ---- items ----------------------------------------------------------------
# kind: 0 located, 1 probably, 2 best guess, 3 seen on the shelf,
#       4 placed by its category, -1 not on the map
STOP = set("a an and the of with in for to made from style trader joe joes s organic".split())
def words(name):
    return {w for w in re.sub(r"[^a-z0-9]+", " ", name.lower()).split() if w not in STOP and len(w) > 2}

by_cat = defaultdict(list)
for p in finder["p"]:
    if p[7]:
        by_cat[p[4].split("/")[0]].append((words(p[0]), p[7][0][0]))

items = []
for name, size, price, slug, img, in_stock, conf, locs in finder["p"]:
    sec, note, kind = -1, "", -1
    if locs:
        sec, note, kind = locs[0][0], locs[0][1], conf
        if len(locs) > 1:
            note = (note + "; " if note else "") + "also at " + secs[locs[1][0]]
    else:
        peers = by_cat.get(img.split("/")[0] if img else "", [])
        if len(peers) >= 3:
            w = words(name)
            votes = Counter()
            for pw, ps in peers:
                votes[ps] += 1 + 4 * len(w & pw)
            sec, kind = votes.most_common(1)[0][0], 4
    items.append([us(name), sec, us(note), kind, in_stock])
for name, price, sec, note, crop in finder["s"]:
    items.append([us(name), sec, us(note), 3, 1])

with open(out / "items.json", "w") as f:
    f.write("[\n" + ",\n".join(json.dumps(i, ensure_ascii=False, separators=(",", ":")) for i in items) + "\n]\n")
print(len(items), "items;", Counter(i[3] for i in items), "; fixtures", len(fixtures))
