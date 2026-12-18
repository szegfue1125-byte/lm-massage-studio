// Biztonságos böngészőtároló (localStorage), ami privát módban vagy tiltásnál sem dob hibát.
const PREFIX = 'lmms.';

export const store = {
  get(key, fallback = null) {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* nem elérhető */ }
  },
  remove(key) {
    try { localStorage.removeItem(PREFIX + key); } catch { /* nem elérhető */ }
  }
};
