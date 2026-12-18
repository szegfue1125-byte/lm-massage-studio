// Belépési pont: navigáció, szekciók, popup és foglalás indítása
import { renderServices } from './services.js';
import { initPhotos } from './photos.js';
import { initPromo } from './promo.js';
import { initBooking } from './booking.js';

function initNav() {
  const header = document.getElementById('fejlec');
  const burger = header.querySelector('.burger');
  const menu = document.getElementById('menu');
  const setOpen = (open) => {
    menu.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'Menü bezárása' : 'Menü megnyitása');
  };
  burger.addEventListener('click', () => setOpen(!menu.classList.contains('open')));
  menu.addEventListener('click', (e) => { if (e.target.closest('a, button')) setOpen(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
  window.matchMedia('(min-width: 961px)').addEventListener('change', (m) => { if (m.matches) setOpen(false); });
  const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 10);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

initNav();
initPhotos();
const y = document.getElementById('year');
if (y) y.textContent = String(new Date().getFullYear());
renderServices().then(() => initBooking());
initPromo();
