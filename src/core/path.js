// A* on the grid (8 neighbours) with a binary heap. cost(from, to, stepLen) returns Infinity to block.
const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = v[0], lk = k.pop(), lv = v.pop(), n = k.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

export function astar(res, start, goal, cost, hScale = 1) {
  const N = res * res;
  const g = new Float64Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const gx = goal % res, gy = (goal / res) | 0;
  const heur = (i) => { const dx = Math.abs((i % res) - gx), dy = Math.abs(((i / res) | 0) - gy); return (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)) * hScale; };
  const open = new Heap();
  g[start] = 0; open.push(heur(start), start);
  while (open.size) {
    const i = open.pop();
    if (closed[i]) continue;
    if (i === goal) break;
    closed[i] = 1;
    const x = i % res, y = (i / res) | 0;
    for (const [dx, dy, len] of NB) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= res || ny >= res) continue;
      const j = ny * res + nx;
      if (closed[j]) continue;
      const c = cost(i, j, len);
      if (c === Infinity) continue;
      const ng = g[i] + c;
      if (ng < g[j]) { g[j] = ng; from[j] = i; open.push(ng + heur(j), j); }
    }
  }
  if (g[goal] === Infinity) return null;
  const out = [];
  for (let i = goal; i !== -1; i = from[i]) out.push(i);
  return { cells: out.reverse(), cost: g[goal] };
}

// Flood fill over passable cells; step(i, j) decides if moving i -> j is allowed.
export function flood(res, start, step) {
  const seen = new Uint8Array(res * res);
  const q = new Int32Array(res * res);
  let h = 0, t = 0;
  seen[start] = 1; q[t++] = start;
  while (h < t) {
    const i = q[h++], x = i % res, y = (i / res) | 0;
    for (const [dx, dy] of NB) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= res || ny >= res) continue;
      const j = ny * res + nx;
      if (seen[j] || !step(i, j)) continue;
      seen[j] = 1; q[t++] = j;
    }
  }
  return seen;
}
