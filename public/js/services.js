import { SERVICES, formatPrice } from './data.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function renderServices() {
  const grid = document.getElementById('service-grid');
  if (!grid) return;
  grid.innerHTML = SERVICES.map((s) => `
    <article class="service" id="kezeles-${esc(s.id)}">
      <div class="photo" data-photo="${esc(s.photo)}" data-label="${esc(s.name)}"></div>
      <div class="service-body">
        <h3>${esc(s.name)}</h3>
        <p>${esc(s.text)}</p>
        <div class="service-meta">
          <div class="facts-inline">
            <span>Időtartam: <b>${s.duration ? esc(s.duration + ' perc') : 'hamarosan'}</b></span>
            <span>Ár: <b>${s.price != null ? esc(formatPrice(s.price)) : 'hamarosan'}</b></span>
          </div>
          <a href="#foglalas" data-book="${esc(s.id)}">Foglalás →</a>
        </div>
      </div>
    </article>`).join('');
}
