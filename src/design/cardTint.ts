// Card glass colour without a live blur.
//
// Each card paints its own piece of a pre-blurred copy of the wallpaper, lined up with where the card sits, so the
// wallpaper seems to flow through it while everything between the cards stays sharp. No backdrop-filter runs, and
// nothing repaints while scrolling: the piece is placed once, and again when the layout changes or a scroll ends.
// (Before, one soft copy covered the whole window below the bar, which blurred the gaps too: nothing crisp was left.)
const CARDS = '.glass, .home-card, .panel:not(.sheet), .lg-card, .sidebar, .corner-btn, .today-tab';

export function startCardTint(): () => void {
  let timer = 0;
  const seen = new WeakMap<Element, string>();
  const place = () => {
    timer = 0;
    const vw = innerWidth, vh = innerHeight;
    const next: [HTMLElement, number, number, number][] = [];
    document.querySelectorAll<HTMLElement>(CARDS).forEach((el) => {
      if (el.parentElement?.closest(CARDS)) return; // a box inside a card has no picture of its own
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height) return;
      const h = Math.max(vh, b.height); // a card taller than the window stretches the picture instead of showing a seam
      next.push([el, Math.round(-b.left), Math.round(-Math.max(0, Math.min(h - b.height, b.top))), Math.round(h)]);
    });
    for (const [el, x, y, h] of next) { // reads first, writes after: one layout pass
      const key = `${x},${y},${vw},${h}`;
      if (seen.get(el) === key) continue;
      seen.set(el, key);
      el.style.setProperty('--ct-pos', `${x}px ${y}px`);
      el.style.setProperty('--ct-size', `${vw}px ${h}px`);
    }
  };
  const later = () => { clearTimeout(timer); timer = window.setTimeout(place, 90); };
  // v0.59: a new card must have its piece BEFORE it is first drawn. Waiting for the page to settle (the debounce
  // above) let every card on a page switch show the default for up to a second on a real PC: the whole wallpaper
  // shrunk into the card, which read as "faded, then frosty". A frame callback runs after React's commit and before
  // the paint, so cards are placed in the frame they appear (one layout read per frame, only while the DOM changes).
  let frame = 0;
  const now = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; place(); }); };
  const mo = new MutationObserver(() => { now(); later(); });
  mo.observe(document.body, { childList: true, subtree: true });
  addEventListener('resize', later);
  document.addEventListener('scrollend', later, true);
  document.addEventListener('animationend', later, true);
  document.addEventListener('toggle', later, true);
  place(); later();
  return () => {
    clearTimeout(timer); cancelAnimationFrame(frame); mo.disconnect();
    removeEventListener('resize', later);
    document.removeEventListener('scrollend', later, true);
    document.removeEventListener('animationend', later, true);
    document.removeEventListener('toggle', later, true);
  };
}
