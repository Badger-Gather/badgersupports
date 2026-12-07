import json, pathlib, sys

W = pathlib.Path("/Users/nicholassinn/Documents/Claude/Projects/Badger Supports (2)/Public Website/site/_work/wt-ribbons-hero-preview-2026-11-23")
p = W / "content/pages/ribbons.json"
data = json.loads(p.read_text())
head = next(b for b in data["blocks"] if b["id"] == "b-rb-head")
variant = sys.argv[1]
if variant == "a":
    head["heroRibbons"] = ["red", "gold", "teal-purple", "pink", "blue", "lime", "purple", "orange", "jade", "maroon", "turquoise", "lavender", "pink-blue"]
    head["heroRibbonsStyle"] = "scatter"
elif variant == "b":
    head["heroRibbons"] = ["red", "orange", "gold", "lime", "teal", "blue", "purple", "pink", "jade", "maroon", "turquoise", "lavender", "pink-blue", "teal-purple", "two-tone-blue"]
    head["heroRibbonsStyle"] = "frame"
elif variant == "off":
    head.pop("heroRibbons", None)
    head.pop("heroRibbonsStyle", None)
else:
    raise SystemExit("unknown variant " + variant)
p.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
print("variant set:", variant)
