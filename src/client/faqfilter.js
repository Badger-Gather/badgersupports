/* PREVIEW ONLY (branch public-faq-gap-preview-2026-11-23): the FAQ hero search field filters
   this page's questions as the visitor types — matching questions stay, the rest fold away,
   and a group or section with nothing left showing folds away with them. Nothing typed is
   sent anywhere; it all happens in the visitor's browser, like the site search. */
const form = document.querySelector("[data-faq-search]");
if (form) {
  const input = form.querySelector("[data-faq-q]");
  const clear = form.querySelector("[data-faq-clear]");
  const count = form.querySelector("[data-faq-count]");
  const items = [...document.querySelectorAll(".questions details")];
  const groups = [...document.querySelectorAll(".questions .qa-group")];
  const sections = [...document.querySelectorAll("section.questions")];
  const total = items.length;
  const apply = () => {
    const q = input.value.trim().toLowerCase();
    let shown = 0;
    for (const d of items) {
      const hit = !q || d.textContent.toLowerCase().includes(q);
      d.hidden = !hit;
      if (hit) shown += 1;
    }
    for (const g of groups) g.hidden = ![...g.querySelectorAll("details")].some((d) => !d.hidden);
    for (const s of sections) s.hidden = ![...s.querySelectorAll("details")].some((d) => !d.hidden);
    clear.hidden = !q;
    count.textContent = q ? `Showing ${shown} of ${total} questions` : `${total} questions`;
  };
  input.addEventListener("input", apply);
  clear.addEventListener("click", () => { input.value = ""; apply(); input.focus(); });
  form.addEventListener("submit", (e) => e.preventDefault());
  apply();
}
