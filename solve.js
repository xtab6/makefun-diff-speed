// Fast drop-in for makefun-diff 1.0.0.
//
// Own implementation, written from the competition's rule: split each text into
// lines after every "\n", trim the common prefix and suffix, run Myers's greedy
// search over the lines left (deletion wins a tie, no edge pruning, snakes follow
// every run of equal lines), and render the patch with 3 lines of context per
// hunk. The search keeps its V trace in typed arrays and backtracks it to the
// edit script, so the hot loop allocates nothing per cell.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** Split a text into its lines, each keeping its "\n" except a last line without one. */
function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last + (parts[last] !== '' ? 1 : 0));
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') lines[last] = parts[last];
  return lines;
}

/**
 * Myers's greedy search over the middle slices a[0..n) and b[0..m), in consumed
 * counts (x old lines, y new lines, diagonal k = x - y). Returns the edit runs
 * [{ kind, count }] in order, kinds KEEP / DELETE / INSERT, exactly the script
 * the reference's forward search finds: at each d the furthest x on k comes
 * from the (d-1) point on k-1 plus a deletion or on k+1 plus an insertion,
 * whichever reaches further into the old text, the deletion on a tie, a move
 * past either text's end no candidate, and the snake then follows every equal
 * line. The V trace of every d is kept, so the script is recovered by walking
 * the same choices backwards from (n, m).
 */
function myersRuns(a, b, n, m) {
  if (n === 0 && m === 0) return [];
  const trace = [];
  // d = 0: the snake from the first lines.
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) { x++; y++; }
  const v0 = new Int32Array(1);
  v0[0] = x;
  trace.push(v0);
  let done = -1;
  if (x === n && y === m) {
    done = 0;
  } else {
    outer: for (let d = 1; d <= n + m; d++) {
      const v = new Int32Array(2 * d + 1);
      const prev = trace[d - 1];
      for (let ki = 0; ki <= 2 * d; ki += 2) {
        const k = ki - d;
        const delX = ki === 0 ? -1 : prev[ki - 2];
        const insX = ki === 2 * d ? -1 : prev[ki];
        const delOk = delX >= 0 && delX < n;
        const insOk = insX >= 0 && insX - k <= m;
        let nx;
        if (delOk && (!insOk || delX + 1 >= insX)) nx = delX + 1;
        else if (insOk) nx = insX;
        else { v[ki] = -1; continue; }
        let ny = nx - k;
        while (nx < n && ny < m && a[nx] === b[ny]) { nx++; ny++; }
        v[ki] = nx;
        if (nx === n && ny === m) { done = d; trace.push(v); break outer; }
      }
      trace.push(v);
    }
  }
  if (done < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack: undo each edit, the snake that followed it, then the step itself.
  const ops = [];
  x = n;
  y = m;
  for (let d = done; d >= 1; d--) {
    const k = x - y;
    const prev = trace[d - 1];
    const lo = -(d - 1);
    const hi = d - 1;
    const delX = k - 1 >= lo && k - 1 <= hi ? prev[k - 1 + d - 1] : -1;
    const insX = k + 1 >= lo && k + 1 <= hi ? prev[k + 1 + d - 1] : -1;
    const delOk = delX >= 0 && delX < n;
    const insOk = insX >= 0 && insX - k <= m;
    if (delOk && (!insOk || delX + 1 >= insX)) {
      const ex = delX + 1;
      const snake = x - ex;
      if (snake > 0) ops.push({ kind: KEEP, count: snake });
      ops.push({ kind: DELETE, count: 1 });
      x = delX;
      y = delX - (k - 1);
    } else {
      const ex = insX;
      const snake = x - ex;
      if (snake > 0) ops.push({ kind: KEEP, count: snake });
      ops.push({ kind: INSERT, count: 1 });
      x = insX;
      y = insX - (k + 1);
    }
  }
  if (x > 0) ops.push({ kind: KEEP, count: x });
  ops.reverse();
  const runs = [];
  for (const op of ops) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === op.kind) last.count += op.count;
    else runs.push({ kind: op.kind, count: op.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, "%" alone when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** make.fun's own patch of input.old into input.new, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  if (oldText === newText) {
    // Identical texts are the first line alone.
    let lines = 0;
    for (let i = 0; i < oldText.length; i++) if (oldText.charCodeAt(i) === 10) lines++;
    if (oldText.length > 0 && oldText.charCodeAt(oldText.length - 1) !== 10) lines++;
    return `${FORMAT} old=${lines} new=${lines} hunks=0 deleted=0 inserted=0\n`;
  }

  // Lines as integer ids: equal strings share an id, so every comparison below
  // is an integer comparison. The map lives for this case only.
  const ids = new Map();
  let nextId = 0;
  const intern = (lines) => {
    const out = new Int32Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let id = ids.get(line);
      if (id === undefined) { id = nextId++; ids.set(line, id); }
      out[i] = id;
    }
    return out;
  };
  const aLines = tokenize(oldText);
  const bLines = tokenize(newText);
  const a = intern(aLines);
  const b = intern(bLines);
  const n = a.length;
  const m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...myersRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix), n - prefix - suffix, m - prefix - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept
  // lines, at old line o and new line p.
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

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, aLines[at]));
  }
  return out.join('');
}
