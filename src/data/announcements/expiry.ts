// A 30-day announcement can outlive the browser's signed 32-bit timer.
export function onAnnouncementExpiry(expiresAt: number, expire: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  function schedule() {
    const remaining = expiresAt - Date.now();
    timer = setTimeout(remaining > 2_147_483_647 ? schedule : expire, Math.min(remaining, 2_147_483_647));
  }
  schedule();
  return () => clearTimeout(timer);
}
