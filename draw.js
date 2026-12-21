const crypto = require('crypto');

// standings: [{ id, name, total }] sorted by total DESC (only people with points).
// Places are decided from 3rd up to 1st. Whenever several people are tied for a place,
// a "wheel" step picks one of them at random (crypto-secure, decided on the server).
// Returns steps in reveal order (3rd, 2nd, 1st).
function planDraw(standings, randInt = (n) => crypto.randomInt(n)) {
  const P = Math.min(3, standings.length);
  const assigned = new Set();
  const steps = [];
  for (let place = P; place >= 1; place--) {
    const score = standings[place - 1].total;
    const pool = standings
      .filter(s => s.total === score && !assigned.has(s.id))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id - b.id));
    let idx = 0, method = 'direct';
    if (pool.length > 1) { idx = randInt(pool.length); method = 'wheel'; }
    const w = pool[idx];
    assigned.add(w.id);
    steps.push({ place, participantId: w.id, name: w.name, score, method, candidates: pool.map(p => p.name), winnerIndex: idx });
  }
  return steps;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid mix-ups
function makeCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return 'FNM-' + s;
}

module.exports = { planDraw, makeCode };
