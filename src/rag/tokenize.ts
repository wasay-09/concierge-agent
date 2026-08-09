/**
 * Deterministic English tokeniser: lowercase, strip punctuation, drop
 * stopwords, apply a small conservative suffix stemmer.
 *
 * The stemmer is intentionally light — it only collapses the plural/verb
 * endings that cause obvious recall misses ("prices" vs "price"), because
 * aggressive stemming produces confusing citations in a support context.
 */

export const STOPWORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'all', 'am', 'an', 'and', 'any',
  'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below',
  'between', 'both', 'but', 'by', 'can', 'did', 'do', 'does', 'doing', 'down',
  'during', 'each', 'few', 'for', 'from', 'further', 'had', 'has', 'have',
  'having', 'he', 'her', 'here', 'hers', 'him', 'his', 'how', 'i', 'if', 'in',
  'into', 'is', 'it', 'its', 'just', 'me', 'more', 'most', 'my', 'no', 'nor',
  'not', 'now', 'of', 'off', 'on', 'once', 'only', 'or', 'other', 'our', 'out',
  'over', 'own', 'please', 'same', 'she', 'should', 'so', 'some', 'such',
  'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they',
  'this', 'those', 'through', 'to', 'too', 'under', 'until', 'up', 'very',
  'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who',
  'whom', 'why', 'will', 'with', 'would', 'you', 'your', 'yours',
]);

/** Words we deliberately keep even though they look like stopwords. */
const KEEP = new Set(['open', 'close', 'cost', 'price', 'book']);

export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && (w.endsWith('sses') || w.endsWith('shes') || w.endsWith('ches'))) {
    return w.slice(0, -2);
  }
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) {
    w = w.slice(0, -1);
  }
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed') && !w.endsWith('eed')) return w.slice(0, -2);
  return w;
}

/** Split raw text into normalised, stemmed, stopword-filtered terms. */
export function tokenize(text: string): string[] {
  const raw = text
    .toLowerCase()
    .replace(/[‘’“”]/g, "'")
    .split(/[^a-z0-9+#.]+/g);

  const out: string[] = [];
  for (const piece of raw) {
    // Trim trailing dots that come from sentence punctuation but keep "3.5".
    const word = piece.replace(/^\.+|\.+$/g, '');
    if (!word) continue;
    if (word.length === 1 && !/[0-9]/.test(word)) continue;
    if (STOPWORDS.has(word) && !KEEP.has(word)) continue;
    out.push(stem(word));
  }
  return out;
}

/** Unique terms, order preserved. */
export function uniqueTerms(terms: string[]): string[] {
  return [...new Set(terms)];
}

/** Term frequency map for a chunk of text. */
export function termFrequencies(text: string): Map<string, number> {
  const tf = new Map<string, number>();
  for (const term of tokenize(text)) {
    tf.set(term, (tf.get(term) ?? 0) + 1);
  }
  return tf;
}
