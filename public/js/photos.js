// Fotóhelyek: minden .photo elem data-photo attribútumában egy fájlnév áll
// (pl. assets/img/fotok/kopolyozes.jpg). Egy fotó megjelenítéséhez:
//   1) töltsd fel a képet a public/assets/img/fotok/ mappába pontosan ezzel a névvel,
//   2) írd be a fájl nevét a public/assets/img/fotok/fotok.json listába.
// Amíg egy kép nincs a listában, elegáns helykitöltő látszik (és nincs felesleges letöltési kísérlet).
export async function initPhotos(root = document) {
  let available = [];
  try {
    const res = await fetch('assets/img/fotok/fotok.json', { cache: 'no-cache' });
    if (res.ok) available = await res.json();
  } catch { /* nincs lista: helykitöltők maradnak */ }
  if (!Array.isArray(available) || !available.length) return;
  root.querySelectorAll('.photo[data-photo]').forEach((el) => {
    const src = el.dataset.photo;
    if (!available.includes(src.split('/').pop())) return;
    const img = new Image();
    img.onload = () => {
      el.style.backgroundImage = `url("${src}")`;
      el.classList.add('has-photo');
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', el.dataset.label || '');
    };
    img.src = src;
  });
}
