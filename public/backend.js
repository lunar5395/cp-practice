// How the page reaches the app when it runs on your own server (npm start).
// The GitHub Pages build swaps this file for web/backend.js.
export const local = false;

export async function request(path, body) {
  let res;
  try {
    res = await fetch(`/api/${path}`, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('The app’s server is not running. Start it with npm start, then reload.');
  }
  return { status: res.status, data: await res.json() };
}
