const ENABLED_KEY = 'agy_push';

export function isPushEnabled(): boolean {
  return localStorage.getItem(ENABLED_KEY) === '1';
}

/** Explains why push cannot work here, or returns null if it can. */
export function pushUnavailableReason(): string | null {
  if (!window.isSecureContext) return 'Push alerts need HTTPS. See "Push alerts" in the README.';
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return 'Push is not supported here. On iPhone, add the app to your Home Screen first.';
  }
  return null;
}

function toBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function post(httpBase: string, token: string, path: string, body: unknown): Promise<void> {
  const res = await fetch(`${httpBase}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Server returned ${res.status}`);
}

/** Subscribes this device, or renews the subscription if the server's key has changed. */
export async function subscribeToPush(httpBase: string, token: string): Promise<void> {
  const res = await fetch(`${httpBase}/api/notify/vapid-key`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Server returned ${res.status}`);
  const { publicKey } = await res.json();

  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && toBase64Url(subscription.options.applicationServerKey) !== publicKey) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  });
  await post(httpBase, token, '/api/notify/subscribe', subscription);
  localStorage.setItem(ENABLED_KEY, '1');
}

export async function sendTestPush(httpBase: string, token: string): Promise<void> {
  await post(httpBase, token, '/api/notify/test', {});
}

export async function unsubscribeFromPush(httpBase: string, token: string): Promise<void> {
  localStorage.removeItem(ENABLED_KEY);
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  await subscription.unsubscribe(); // stops alerts even if the server cannot be reached
  await post(httpBase, token, '/api/notify/unsubscribe', { endpoint: subscription.endpoint });
}
