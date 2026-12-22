/** Preload for the HTTP server: no request leaves the process; each one is printed instead. */
globalThis.fetch = async (url, init = {}) => {
  process.stdout.write(`UPSTREAM ${JSON.stringify({ url: String(url), headers: init.headers, body: init.body })}\n`);
  return new Response('{}', { status: 503, headers: { 'Content-Type': 'application/json' } });
};
