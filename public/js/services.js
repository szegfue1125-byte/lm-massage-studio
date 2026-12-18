// Szolgáltatáskártyák: az adatok a szerverről jönnek (Levente az adminban szerkeszti őket).
// Ha a szerver nem érhető el (pl. statikus tárhelyen), a data.js tartalma jelenik meg.
import { SERVICES as FALLBACK, formatPrice } from './data.js';
import { getServices } from './api.js';
import { initPhotos } from './photos.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let current = FALLBACK.map((s) => ({ ...s, durationMin: s.duration, description: s.text }));
export const services = () => current;

function draw() {
  const grid = document.getElementById('service-grid');
  if (!grid) return;
  grid.innerHTML = current.map((s) => `
    <article class="service" id="kezeles-${esc(s.id)}">
      <div class="photo" data-photo="${esc(s.photo)}" data-label="${esc(s.name)}"></div>
      <div class="service-body">
        <h3>${esc(s.name)}</h3>
        <p>${esc(s.description)}</p>
        <div class="service-meta">
          <div class="facts-inline">
            <span>Időtartam: <b>${s.durationMin ? esc(s.durationMin + ' perc') : 'hamarosan'}</b></span>
            <span>Ár: <b>${s.price != null ? esc(formatPrice(s.price)) : 'hamarosan'}</b></span>
          </div>
          <a href="#foglalas" data-book="${esc(s.id)}">Foglalás →</a>
        </div>
      </div>
    </article>`).join('');
  initPhotos(grid);
}

export async function renderServices() {
  draw();
  try {
    current = await getServices();
    draw();
  } catch { /* marad a beépített lista */ }
  return current;
}
