import json, pathlib

W = pathlib.Path("/Users/nicholassinn/Documents/Claude/Projects/Badger Supports (2)/Public Website/site/_work/wt-ribbons-hero-preview-2026-11-23")
p = W / "content/pages/ribbons.json"
data = json.loads(p.read_text())
head = next(b for b in data["blocks"] if b["id"] == "b-rb-head")
head["heroRibbons"] = ["red", "gold", "lime", "blue", "purple"]
head["heroRibbonsStyle"] = "clean"
p.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
print("content set: clean")
