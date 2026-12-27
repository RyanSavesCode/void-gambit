const E = require('../src/engine.js');
const AI = require('../src/ai.js');
const assert = require('assert');
let s = E.newGame();
assert.strictEqual(s.ships.length, 26);
const seen = new Set();
for (const sh of s.ships) { const k = sh.q + ',' + sh.r; assert(!seen.has(k)); seen.add(k); assert(E.inBounds(sh.q, sh.r)); assert(!E.isAsteroid(sh.q, sh.r)); }
console.log('blue opening actions', E.legalActions(s).length);
const levels = process.argv.slice(2);
const [lb, lr] = levels.length ? levels : ['easy', 'easy'];
const t0 = Date.now(); let maxT = 0;
while (!s.winner) {
  const t = Date.now();
  const a = AI.chooseAction(s, s.turn === 'blue' ? lb : lr);
  maxT = Math.max(maxT, Date.now() - t);
  s = E.applyAction(s, a).state;
}
console.log('winner', s.winner, 'ply', s.ply, 'ms', Date.now() - t0, 'max move ms', maxT, 'ships left', s.ships.length);
