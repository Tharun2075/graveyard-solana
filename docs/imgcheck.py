# Pixel palette check: dominant colours of each image vs BRAND.lock (CIE76 delta E in Lab).
import json, sys
from PIL import Image
lock = json.load(open(sys.argv[1])); imgs = sys.argv[2:]
pal = {}
for mode in ("light", "dark"):
    for k, v in lock[mode].items(): pal.setdefault(v.upper(), f"{mode}.{k}")
for i, v in enumerate(lock["chart"]): pal.setdefault(v.upper(), f"chart[{i}]")
for e in lock.get("allow_external", []): pal.setdefault(e["colour"].upper(), "external:" + e["reason"].split(":")[0])
def lab(rgb):
    def f(c):
        c /= 255; return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = map(f, rgb)
    x = (r*0.4124 + g*0.3576 + b*0.1805) / 0.95047; y = r*0.2126 + g*0.7152 + b*0.0722; z = (r*0.0193 + g*0.1192 + b*0.9505) / 1.08883
    t = lambda u: u ** (1/3) if u > 0.008856 else 7.787*u + 16/116
    return 116*t(y) - 16, 500*(t(x) - t(y)), 200*(t(y) - t(z))
plab = {h: lab(tuple(int(h[i:i+2], 16) for i in (1, 3, 5))) for h in pal}
def near(rgb):
    L = lab(rgb); best = min(plab, key=lambda h: sum((a-b)**2 for a, b in zip(L, plab[h])))
    return best, sum((a-b)**2 for a, b in zip(L, plab[best])) ** .5
TOL, MIN = 10.0, 0.01
worst = 0
for path in imgs:
    name, p = path.split("=", 1)
    im = Image.open(p).convert("RGB"); im.thumbnail((800, 800))
    q = im.quantize(colors=24, method=Image.Quantize.MEDIANCUT); qp = q.getpalette(); n = im.width * im.height
    rows = []; on = 0; off = []
    for cnt, idx in sorted(q.getcolors(), reverse=True):
        share = cnt / n
        if share < MIN: continue
        rgb = tuple(qp[idx*3:idx*3+3]); h, d = near(rgb)
        hexs = "#%02X%02X%02X" % rgb
        if d <= TOL: on += share
        else: off.append(f"{hexs} {share:.0%} (nearest {pal[h]} {h}, dE {d:.0f})")
        rows.append(f"    {hexs} {share:5.1%} -> {pal[h]} {h} dE={d:4.1f}{'' if d <= TOL else '  OFF-LOCK'}")
    big = sum(float(o.split()[1].rstrip('%'))/100 for o in off)
    status = "PASS" if big < 0.05 else "DRIFT"
    if status != "PASS": worst = 1
    print(f"{name}: {status}  {on:.0%} of area within dE<={TOL:.0f} of a BRAND.lock colour; off-lock clusters >=1%: {len(off)}")
    print("\n".join(rows))
sys.exit(worst)
