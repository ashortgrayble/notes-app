// Runs the reader off the main thread, so the pen never stutters while a word is being read.
import { loadModel, recognize } from './recognizer.js';

onmessage = async ({ data: { id, type, strokes, first } }) => {
  try {
    if (type === 'load') await loadModel((progress) => postMessage({ id, progress }));
    postMessage({ id, result: type === 'read' ? await recognize(strokes, { first }) : true });
  } catch (err) {
    postMessage({ id, error: String(err?.message ?? err) });
  }
};
