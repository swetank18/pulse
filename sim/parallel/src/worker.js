// Runs the QNX scheduler simulation off the main thread.
import { makeHandler } from './engine.js';
const h = makeHandler();
onmessage = (e) => {
  const { id, op, args } = e.data;
  try { postMessage({ id, ok: true, data: h[op](...args) }); }
  catch (err) { postMessage({ id, ok: false, err: String((err && err.stack) || err) }); }
};
