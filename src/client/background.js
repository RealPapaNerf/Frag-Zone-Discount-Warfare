/**
 * Call `tick(dt)` while the page is hidden. Drawing stops when you switch apps,
 * and a page's own timers slow to a crawl, but a worker's do not. It lasts until
 * the phone decides to freeze the page altogether, which nothing can prevent.
 * @returns {() => void} stop
 */
export function whileHidden(tick) {
  let worker = null, url = null, last = 0;
  const stop = () => {
    worker?.terminate();
    if (url) URL.revokeObjectURL(url);
    worker = url = null;
  };
  const sync = () => {
    stop();
    if (!document.hidden) return;
    last = performance.now();
    try {
      url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 50)'], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = () => {
        const now = performance.now();
        tick((now - last) / 1000);
        last = now;
      };
    } catch { stop(); }
  };
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => { document.removeEventListener('visibilitychange', sync); stop(); };
}
