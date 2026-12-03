/* "Show other notes": swaps the visible notes for others from the same list. Nothing rotates
   by itself; a note changes only when someone asks. Sets already shown are kept in a history
   (WF89-55), so "Show previous notes" brings back the set a visitor was just reading instead
   of losing it to the shuffle. */

for (const wall of document.querySelectorAll("[data-wall]")) {
  const btn = wall.querySelector("[data-wall-more]");
  const back = wall.querySelector("[data-wall-back]");
  const data = wall.querySelector('script[type="application/json"]');
  if (!btn || !data) continue;
  const all = JSON.parse(data.textContent);
  const n = Number(wall.dataset.wall) || 8;
  const list = wall.querySelector(".notes");
  const draw = (texts) => list.replaceChildren(...texts.map((t) => { const li = document.createElement("li"); li.className = "note"; li.textContent = t; return li; }));
  let seen = new Set([...list.children].map((li) => li.textContent));
  const history = [];
  const syncBack = () => { if (back) back.hidden = !history.length; };
  btn.hidden = false;
  btn.addEventListener("click", () => {
    history.push([...list.children].map((li) => li.textContent));
    let pool = all.filter((t) => !seen.has(t));
    if (pool.length < n) { seen = new Set(); pool = all.slice(); }
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const next = pool.slice(0, n);
    next.forEach((t) => seen.add(t));
    draw(next);
    syncBack();
  });
  if (back) back.addEventListener("click", () => {
    const prev = history.pop();
    if (!prev) return;
    draw(prev);
    syncBack();
  });
}
