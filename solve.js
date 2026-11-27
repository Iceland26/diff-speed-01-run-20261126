// Fast drop-in for makefun-diff 1.0.0: returns exactly the same patch string,
// computed with the same Myers greedy search (deletion wins ties, no edge
// pruning, full snakes) but over flat Int32Array V-snapshots instead of
// per-step path objects, with lines interned to integer ids first.
//
// Rule recap (makefun-diff/1): split on "\n" only; equal lines share code
// units including the trailing newline (or its absence); keep the common
// prefix, then the common suffix of what is left; Myers greedy on the middle;
// patch header "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I",
// hunks with 3 kept lines of context, runs at most 6 kept lines apart merged,
// deletions listed before insertions in a change run, "%" after a line that
// ends its text with no newline. Identical texts: header line only.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Split a text into lines, each carrying its "\n" except a bare last line. */
function tokenize(text) {
  // Parts only; a line is a part plus its "\n", except a bare last line.
  return text.split('\n');
}

/**
 * Myers greedy search on interned id arrays a[0..n), b[0..m).
 * Returns the edit runs [{kind, count}] in order, kind 0 keep / 1 delete /
 * 2 insert, with adjacent same-kind runs merged. The forward pass mirrors
 * makefun-diff exactly: for d = 0, 1, ... and k = -d..d step 2, the furthest
 * x on k is the further of (V[k-1]+1, deletion) and (V[k+1], insertion),
 * deletion winning ties; a candidate past either text's end is no candidate;
 * then the snake follows every equal line. The first (d, k) reaching both
 * ends ends the search. V snapshots (x after the snake, -1 = no path) are
 * kept per d so the backtrack can replay the same choices.
 */
function myersRuns(a, b, n, m) {
  const snaps = [];
  // d = 0: the snake from (0, 0).
  let x0 = 0;
  while (x0 < n && x0 < m && a[x0] === b[x0]) x0++;
  const v0 = new Int32Array(1);
  v0[0] = x0;
  snaps.push(v0);
  if (x0 >= n && x0 >= m) return x0 > 0 ? [{ kind: KEEP, count: x0 }] : [];

  let D = -1;
  let K = 0;
  const maxD = n + m;
  outer: for (let d = 1; d <= maxD; d++) {
    const vd = new Int32Array(2 * d + 1);
    const vp = snaps[d - 1];
    // vd index j = k + d; vp index for diagonal k' is k' + (d - 1).
    // Deletion candidate comes from k-1 -> vp[j-2]; insertion from k+1 -> vp[j].
    for (let k = -d; k <= d; k += 2) {
      const j = k + d;
      const xD = j >= 2 ? vp[j - 2] : -1;
      const xI = j <= 2 * d - 2 ? vp[j] : -1;
      const canDel = xD !== -1 && xD < n;
      const canIns = xI !== -1 && xI - 1 - k < m;
      if (!canDel && !canIns) {
        vd[j] = -1;
        continue;
      }
      // Deletion's reach xD+1, insertion's xI; deletion wins a tie.
      let xm;
      if (canDel && (!canIns || xD + 1 >= xI)) xm = xD + 1;
      else xm = xI;
      let y = xm - k;
      while (xm < n && y < m && a[xm] === b[y]) {
        xm++;
        y++;
      }
      vd[j] = xm;
      if (xm >= n && y >= m) {
        D = d;
        K = k;
        break outer;
      }
    }
    snaps.push(vd);
  }

  // Backtrack: replay the same choices from the snapshots.
  const rev = [];
  let d = D;
  let k = K;
  let x = n;
  let y = m;
  while (d > 0) {
    const vp = snaps[d - 1];
    const j = k + d;
    const xD = j >= 2 ? vp[j - 2] : -1;
    const xI = j <= 2 * d - 2 ? vp[j] : -1;
    const canDel = xD !== -1 && xD < n;
    const canIns = xI !== -1 && xI - 1 - k < m;
    let del;
    let xm;
    if (canDel && (!canIns || xD + 1 >= xI)) {
      del = true;
      xm = xD + 1;
    } else {
      del = false;
      xm = xI;
    }
    const snake = x - xm;
    if (snake > 0) rev.push({ kind: KEEP, count: snake });
    rev.push({ kind: del ? DELETE : INSERT, count: 1 });
    if (del) {
      k = k - 1;
      x = xD;
    } else {
      k = k + 1;
      x = xI;
    }
    y = x - k;
    d--;
  }
  const s0 = snaps[0][0];
  if (s0 > 0) rev.push({ kind: KEEP, count: s0 });
  rev.reverse();
  // Merge adjacent runs of the same kind (zero-length snakes can put two
  // edits of one kind next to each other).
  const runs = [];
  for (const r of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** A patch line: op + line, and "%" on its own line when the line had no "\n". */
function written(op, part, term) {
  return term ? op + part + '\n' : op + part + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aLines = tokenize(input.old);
  const bLines = tokenize(input.new);
  const aBare = aLines[aLines.length - 1] !== '';
  const bBare = bLines[bLines.length - 1] !== '';
  const n = aLines.length - (aBare ? 0 : 1);
  const m = bLines.length - (bBare ? 0 : 1);

  // Intern lines to ids (both texts share the map, so equal lines share ids).
  const ids = new Map();
  const a = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const s = aLines[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = ids.size;
      ids.set(s, id);
    }
    a[i] = id;
  }
  const b = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    const s = bLines[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = ids.size;
      ids.set(s, id);
    }
    b[i] = id;
  }

  // A bare last line differs from a terminated line with the same content.
  if (aBare && n > 0) {
    if (bBare && m > 0 && aLines[n - 1] === bLines[m - 1]) {
      const fresh = ids.size;
      a[n - 1] = fresh;
      b[m - 1] = fresh;
    } else {
      a[n - 1] = ids.size;
    }
  } else if (bBare && m > 0) {
    b[m - 1] = ids.size;
  }

  // Common prefix, then common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const na = n - prefix - suffix;
  const nb = m - prefix - suffix;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...myersRuns(a.subarray(prefix, prefix + na), b.subarray(prefix, prefix + nb), na, nb));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // Change runs: stretches of deletions/insertions between kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // Hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aLines[at], at < n - 1 || !aBare));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aLines[c.o + i], c.o + i < n - 1 || !aBare));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bLines[c.p + i], c.p + i < m - 1 || !bBare));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aLines[at], at < n - 1 || !aBare));
  }
  return out.join('');
}
