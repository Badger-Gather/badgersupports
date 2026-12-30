/* Workshop previews (src/render/blocks/workshops.mjs). Without this file every workshop shows, one
   under another, and every activity still works; with it:
     - the workshop names become tabs (arrow keys move between them), one workshop at a time;
     - the network map shows one circle's list at a time, beside the map;
     - a full bingo line lights up and is announced;
     - a choice's verdict is announced as well as shown;
     - a run of situations shows one at a time: Next appears once one is answered, and Start Again at
       the end clears the answers and goes back to the first.
   Nothing is stored or sent. */

for (const ws of document.querySelectorAll("[data-ws]")) {
  const list = ws.querySelector("[data-ws-tabs]");
  const tabs = [...list.querySelectorAll("[data-tab]")];
  const panels = tabs.map((t) => ws.querySelector(`[data-panel="${t.dataset.tab}"]`));
  list.setAttribute("role", "tablist");
  list.setAttribute("aria-label", ws.closest("section").querySelector("h2").textContent);
  for (const li of list.children) li.setAttribute("role", "presentation");
  const select = (i, focus) => {
    tabs.forEach((t, j) => {
      t.setAttribute("aria-selected", String(i === j));
      t.tabIndex = i === j ? 0 : -1;
      panels[j].hidden = i !== j;
    });
    if (focus) tabs[i].focus();
  };
  tabs.forEach((t, i) => {
    t.setAttribute("role", "tab");
    t.setAttribute("aria-controls", panels[i].id);
    t.id = `${panels[i].id}-tab`;
    panels[i].setAttribute("role", "tabpanel");
    panels[i].setAttribute("aria-labelledby", t.id);
    panels[i].tabIndex = -1;
    t.addEventListener("click", (e) => { e.preventDefault(); select(i, false); });
    t.addEventListener("keydown", (e) => {
      const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (n === undefined) return;
      e.preventDefault();
      select((n + tabs.length) % tabs.length, true);
    });
  });
  /* A hash naming a nested fragment target inside a panel (its heading or an activity)
     opens that panel, not the first one (Q-3356). A malformed fragment encoding
     names nothing, as site.js reads it: the tabs still set up. */
  const panelForHash = () => {
    let hashId = "";
    try { hashId = location.hash ? decodeURIComponent(location.hash.slice(1)) : ""; } catch { return -1; }
    const target = hashId ? document.getElementById(hashId) : null;
    return panels.findIndex((p) => p.id === hashId || (target && p.contains(target)));
  };
  ws.classList.add("is-tabbed");
  select(Math.max(0, panelForHash()), false);
  /* A fragment change after load selects the panel holding its target and
     brings it into view, as the first load does. */
  window.addEventListener("hashchange", () => {
    const i = panelForHash();
    if (i < 0) return;
    select(i, false);
    panels[i].scrollIntoView();
  });
}

/* the network map: one circle open at a time */
for (const act of document.querySelectorAll('[data-act="network"]')) {
  const btns = [...act.querySelectorAll("[data-area]")];
  const panel = (b) => act.querySelector(`[data-area-panel="${b.dataset.area}"]`);
  const open = (b) => btns.forEach((x) => {
    const on = x === b;
    x.setAttribute("aria-expanded", String(on));
    panel(x).hidden = !on;
  });
  for (const b of btns) {
    b.setAttribute("role", "button");
    b.setAttribute("aria-controls", panel(b).id);
    b.addEventListener("click", (e) => { e.preventDefault(); open(b); });
    b.addEventListener("keydown", (e) => { if (e.key === " ") { e.preventDefault(); open(b); } });
  }
  /* A fragment naming an element inside an area's panel opens that area, as
     the workshop tabs open the panel holding their fragment target: the
     first area is the default only when the fragment names nothing here,
     and a fragment change after load opens the area it names. */
  const areaForHash = () => {
    let hashId = "";
    try { hashId = location.hash ? decodeURIComponent(location.hash.slice(1)) : ""; } catch { return null; }
    const target = hashId ? document.getElementById(hashId) : null;
    if (!target) return null;
    return btns.find((b) => { const p = panel(b); return p && (p === target || p.contains(target)); }) || null;
  };
  act.classList.add("is-live");
  open(areaForHash() || btns[0]);
  window.addEventListener("hashchange", () => {
    const b = areaForHash();
    if (!b) return;
    open(b);
    panel(b).scrollIntoView();
  });
}

/* bingo: three in a row, across, down or corner to corner */
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
for (const act of document.querySelectorAll('[data-act="bingo"]')) {
  const boxes = [...act.querySelectorAll("input[type=checkbox]")];
  const win = act.querySelector("[data-win]");
  act.addEventListener("change", () => {
    const lit = new Set(LINES.filter((l) => l.every((i) => boxes[i].checked)).flat());
    boxes.forEach((b, i) => b.closest("label").classList.toggle("is-line", lit.has(i)));
    const had = act.classList.contains("has-line");
    act.classList.toggle("has-line", lit.size > 0);
    if (lit.size && !had) win.textContent = win.dataset.win;
    if (!lit.size) win.textContent = "";
  });
}

/* a choice: its verdict is shown by the stylesheet and read out here */
for (const act of document.querySelectorAll('[data-act="choose"], [data-act="scenarios"]')) {
  const status = act.querySelector("[data-say-status]");
  act.addEventListener("change", (e) => {
    const v = e.target.closest("label")?.querySelector(".say-verdict");
    if (v) status.textContent = v.textContent;
  });
}

/* situations, one at a time */
for (const act of document.querySelectorAll('[data-act="scenarios"]')) {
  const scenes = [...act.querySelectorAll("[data-scene]")];
  const nav = act.querySelector("[data-scene-nav]"), next = act.querySelector("[data-scene-next]"), again = act.querySelector("[data-scene-again]");
  let at = 0;
  const show = (i, focus) => {
    /* Moving to another scene clears the shared verdict, so the previous scene's answer
       is not left standing in the live region (Q-3356). A redraw of the same scene keeps
       it: the change that answered this scene is what wrote it. */
    if (i !== at) { const status = act.querySelector("[data-say-status]"); if (status) status.textContent = ""; }
    at = i;
    scenes.forEach((s, j) => { s.hidden = j !== i; });
    const answered = !!scenes[i].querySelector("input:checked"), last = i === scenes.length - 1;
    next.hidden = last || !answered;
    again.hidden = !(last && answered);
    nav.hidden = next.hidden && again.hidden;
    if (focus) scenes[i].querySelector("legend").focus();
  };
  for (const s of scenes) s.querySelector("legend").tabIndex = -1;
  act.addEventListener("change", () => show(at, false));
  next.addEventListener("click", () => show(at + 1, true));
  again.addEventListener("click", () => { for (const i of act.querySelectorAll("input:checked")) i.checked = false; show(0, true); });
  /* A fragment naming a scene, or an element inside one, opens that scene,
     as the workshop tabs open the panel holding their fragment target: the
     first scene is the default only when the fragment names nothing here. */
  const sceneForHash = () => {
    let hashId = "";
    try { hashId = location.hash ? decodeURIComponent(location.hash.slice(1)) : ""; } catch { return -1; }
    const target = hashId ? document.getElementById(hashId) : null;
    if (!target) return -1;
    return scenes.findIndex((s) => s === target || s.contains(target));
  };
  act.classList.add("is-live");
  show(Math.max(0, sceneForHash()), false);
  window.addEventListener("hashchange", () => {
    const i = sceneForHash();
    if (i < 0) return;
    show(i, false);
    scenes[i].scrollIntoView();
  });
}
