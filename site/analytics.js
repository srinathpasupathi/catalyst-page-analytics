// Counts one page view. Copy this file to your own website and load it like this:
//   <script defer src="/analytics.js" data-endpoint="YOUR_FUNCTION_URL/collect"></script>
(() => {
  const endpoint = document.currentScript?.dataset.endpoint;
  if (!endpoint || navigator.webdriver) return; // webdriver: an automated browser

  const hostOf = (url) => {
    try { return new URL(url).hostname; } catch { return ''; }
  };

  function send(referrer) {
    // Only these two values leave the page: no query string, no full referrer, no identifier.
    const body = JSON.stringify({ path: location.pathname, referrer });
    fetch(endpoint, {
      method: 'POST',
      body,
      mode: 'no-cors', // the answer is not needed
      credentials: 'omit', // never send cookies, and ignore any that an answer tries to set
      referrerPolicy: 'strict-origin', // the server needs to know which site this is, not which page
      keepalive: true, // finish even if the visitor leaves the page
    }).catch(() => {}); // counting must never disturb the page
  }

  const first = () => send(hostOf(document.referrer));
  if (document.prerendering) document.addEventListener('prerenderingchange', first, { once: true });
  else first();

  // For apps that change the page without loading it: call this after each change of the address.
  window.countPageView = () => send(location.hostname);
})();
