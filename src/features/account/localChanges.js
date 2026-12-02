// Storage modules call notifyLocalChange() after every save, so the signed-in account can back it up.
const listeners = new Set();
let paused = 0;

export function onLocalChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifyLocalChange() {
  if (paused) return;
  listeners.forEach((listener) => listener());
}

// Loading an account's data into this device is not a change to back up again.
export async function withoutNotifying(operation) {
  paused += 1;
  try { return await operation(); } finally { paused -= 1; }
}
