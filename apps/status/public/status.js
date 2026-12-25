/* global document, addEventListener, scrollX, scrollY */
// The page works without this file. It adds the note over each day, and keeps an open page up to date.
const REFRESH_MS = 60_000;
const tip = document.getElementById('tip');
let read = null;

function show(bar) {
  if (bar === read) return;
  read?.classList.remove('is-read');
  read = bar;
  if (!bar) {
    tip.classList.remove('is-shown');
    return;
  }
  bar.classList.add('is-read');
  tip.firstElementChild.textContent = bar.dataset.day;
  tip.lastElementChild.textContent = bar.dataset.note;
  const { left, top, width } = bar.getBoundingClientRect();
  const edge = document.documentElement.clientWidth - tip.offsetWidth - 8;
  const x = Math.max(8, Math.min(edge, left + width / 2 - tip.offsetWidth / 2));
  // It slides from day to day, but does not fly in from where it was last seen.
  tip.classList.toggle('is-placed', !tip.classList.contains('is-shown'));
  tip.style.transform = `translate(${x + scrollX}px, ${top + scrollY - tip.offsetHeight - 10}px)`;
  tip.classList.add('is-shown');
}

const barAt = (event) =>
  document.elementFromPoint(event.clientX, event.clientY)?.closest('.days i') ?? null;
document.addEventListener('pointermove', (event) => show(barAt(event)));
document.addEventListener('pointerdown', (event) => show(barAt(event)));
document.addEventListener('pointerleave', () => show(null));
addEventListener('scroll', () => show(null), { passive: true });

async function refresh() {
  if (document.hidden) return;
  try {
    const answer = await fetch('/');
    if (!answer.ok) return;
    const next = new DOMParser().parseFromString(await answer.text(), 'text/html');
    show(null);
    document.body.classList.add('is-seen');
    document.title = next.title;
    document.getElementById('status').replaceWith(next.getElementById('status'));
  } catch {
    // Offline: the page keeps what it has, with the time of its last check.
  }
}
setInterval(refresh, REFRESH_MS);
document.addEventListener('visibilitychange', refresh);
