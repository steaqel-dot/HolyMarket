// Pauses CSS animations of cards that are off screen, so only what the user
// sees keeps the GPU busy (lanes, scenes, conveyor).
const SEL = ".hub-card, .acc-card, .hit, [data-motion]";

export function startMotionGate() {
  if (typeof IntersectionObserver === "undefined") return;
  const io = new IntersectionObserver((es) => {
    for (const e of es) e.target.classList.toggle("mo-off", !e.isIntersecting);
  }, { rootMargin: "80px 0px" });
  const seen = new WeakSet<Element>();
  const scan = () => document.querySelectorAll(SEL).forEach((el) => { if (!seen.has(el)) { seen.add(el); io.observe(el); } });
  scan();
  let t = 0;
  new MutationObserver(() => { if (!t) t = requestAnimationFrame(() => { t = 0; scan(); }); })
    .observe(document.body, { childList: true, subtree: true });
}
