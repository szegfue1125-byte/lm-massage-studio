// Közös állapot és az aktuális nézet újrarajzolása
export const state = {
  admin: null,
  services: [],
  lastMatches: [],
  route: 'attekinto',
  cal: { mode: 'day', date: null },
  bookings: { status: '', range: 'upcoming', q: '' },
  stats: { preset: 'month', from: null, to: null },
  render: null
};

export function refreshCurrent() {
  if (typeof state.render === 'function') state.render();
}
