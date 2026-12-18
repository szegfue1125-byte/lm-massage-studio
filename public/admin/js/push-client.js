// Push-feliratkozás kezelése ezen az eszközön.
import { get, post } from './api.js';

const toKey = (b64) => {
  const s = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};

export async function pushStatus() {
  if (Notification.permission === 'denied') return 'Az értesítések le vannak tiltva ebben a böngészőben (a böngésző/telefon beállításaiban engedélyezhetők).';
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  return sub ? 'Bekapcsolva ezen az eszközön.' : 'Ezen az eszközön még nincs bekapcsolva.';
}

export async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Az értesítési engedélyt nem adtad meg.');
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await get('/push/key');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) });
  const json = sub.toJSON();
  await post('/push/subscribe', { endpoint: json.endpoint, keys: json.keys });
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  }
}
