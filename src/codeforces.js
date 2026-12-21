// Codeforces public API. It allows one request every two seconds.
const GAP_MS = 2100;

export class CodeforcesError extends Error {}

export function createCodeforces({ fetch = globalThis.fetch, gap = GAP_MS } = {}) {
  let queue = Promise.resolve();
  let last = 0;

  async function request(method, params) {
    const wait = last + gap - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    let body;
    try {
      const res = await fetch(`https://codeforces.com/api/${method}?${new URLSearchParams(params)}`, {
        signal: AbortSignal.timeout(30000),
      });
      body = await res.json();
    } catch {
      throw new CodeforcesError('Codeforces did not respond. Check your connection, or try again in a few minutes.');
    }
    if (body.status !== 'OK') {
      const missing = /not found/i.test(body.comment ?? '');
      throw new CodeforcesError(missing ? `Codeforces has no user called "${params.handle ?? params.handles}".` : `Codeforces refused the request: ${body.comment}`);
    }
    return body.result;
  }

  const call = (method, params = {}) => {
    const result = queue.then(() => request(method, params));
    queue = result.catch(() => {});
    return result;
  };

  return {
    problems: () => call('problemset.problems'),
    user: async (handle) => (await call('user.info', { handles: handle }))[0],
    submissions: (handle, count) => call('user.status', { handle, from: 1, ...(count && { count }) }),
  };
}
