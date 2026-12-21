// Answer normalisation and checking. Works for Dhivehi (Thaana) and Latin text.

// Thaana vowel signs (fili) U+07A6..U+07B0
const FILI = /[\u07A6-\u07B0]/g;
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u0640]/g; // zero-width, direction marks, tatweel

function normalize(s) {
  if (s === null || s === undefined) return '';
  let t = String(s).normalize('NFC');
  t = t.replace(INVISIBLE, '');
  // Arabic-Indic / Extended digits -> ASCII
  t = t.replace(/[\u0660-\u0669]/g, c => String(c.charCodeAt(0) - 0x0660));
  t = t.replace(/[\u06F0-\u06F9]/g, c => String(c.charCodeAt(0) - 0x06F0));
  // Thaana punctuation and general punctuation -> space
  t = t.replace(/[\u060C\u061B\u061F\u066B\u066C.,;:!?'"“”‘’()\[\]{}\-_\/\\]/g, ' ');
  t = t.toLowerCase().replace(/\s+/g, ' ').trim();
  return t;
}

// Lenient form: also ignore Thaana vowel signs (typing fili on a phone is error-prone)
function lenient(s) {
  return normalize(s).replace(FILI, '').replace(/\s+/g, ' ').trim();
}

function splitAlternatives(s) {
  if (!s) return [];
  return String(s).split(/[|;\n؛]+/).map(x => x.trim()).filter(Boolean);
}

// q: { type, correct, alternatives }, given: string
function isCorrect(q, given) {
  if (given === null || given === undefined || String(given).trim() === '') return false;
  if (q.type === 'mcq') {
    return String(given).trim().toUpperCase() === String(q.correct).trim().toUpperCase();
  }
  const accepted = [q.correct, ...splitAlternatives(q.alternatives)];
  const g = normalize(given);
  const gl = lenient(given);
  return accepted.some(a => normalize(a) === g || lenient(a) === gl);
}

module.exports = { normalize, lenient, splitAlternatives, isCorrect };
