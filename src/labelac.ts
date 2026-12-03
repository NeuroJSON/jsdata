/**
 * labelac and slabelac (experimental): lossless codecs for label arrays (segmentations,
 * parcellations, masks), _ArrayZipType_ "labelac" and "slabelac". The format and bytes of jdai's
 * src/labelac.cpp (https://github.com/NeuroJSON/jdai), which documents both streams:
 *
 *   labelac (version 1): every element is coded in the context of its left, up and front
 *     neighbours (along the three fastest-varying dimensions of the row-major array), with
 *     adaptive counts and interleaved rANS, in wavefront planes x + y + z = t
 *   slabelac (version 2): labelac for sparse labels: the array's 4 x 4 x 4 blocks of one label
 *     are coded first, as a coarse label array (version 1, with a "mixed" symbol); then only the
 *     mixed blocks' elements, as version 1 codes an array (the others left out)
 *
 * Copyright (c) 2026 Qianqian Fang <q.fang at neu.edu>. BSD 3-clause license.
 */

const M = 65536;            // the scale of every quantized table
const LOW = 65536;          // rANS states live in [LOW, 2^32)
const INC = 128;            // added to a coded symbol's count
const VOTE = 128;           // a new context's start for each neighbour's label
const LIMIT = 65535;        // a context is halved while its total is above this
const MAX_SYMBOLS = 65536;
const LANES = 256;
const BLOCK_BITS = 2;       // slabelac's blocks: 4 x 4 x 4 (2^BLOCK_BITS)

function growU32(a: Uint32Array, n: number): Uint32Array {
    if (n <= a.length) {
        return a;
    }
    const b = new Uint32Array(Math.max(n, 2 * a.length));
    b.set(a);
    return b;
}

/** The adaptive counts of the contexts met so far, and their quantized tables. */
class Model {
    k: number;
    n = 0;                                  // contexts
    counts = new Uint32Array(0);            // k per context
    freq = new Uint32Array(0);              // k per context
    start = new Uint32Array(0);             // k per context
    total: number[] = [];
    big: number[] = [];
    dirty: number[] = [];
    mark: number[] = [];
    dense: Int32Array | null = null;        // context id -> index + 1 (small alphabets)
    sparse: Map<number, number> | null = null;
    touched: number[] = [];

    constructor(k: number) {
        this.k = k;
        if (k * k * k <= (1 << 22)) {
            this.dense = new Int32Array(k * k * k);
        } else {
            this.sparse = new Map();
        }
    }

    context(l: number, u: number, f: number): number {
        const k = this.k, id = (l * k + u) * k + f;
        if (this.dense) {
            const c = this.dense[id];
            if (c) {
                return c - 1;
            }
        } else {
            const c = this.sparse!.get(id);
            if (c !== undefined) {
                return c;
            }
        }
        const c = this.n++;
        this.counts = growU32(this.counts, this.n * k);
        this.freq = growU32(this.freq, this.n * k);
        this.start = growU32(this.start, this.n * k);
        const row = c * k;
        this.counts.fill(1, row, row + k);
        this.counts[row + l] += VOTE;
        this.counts[row + u] += VOTE;
        this.counts[row + f] += VOTE;
        this.total.push(k + 3 * VOTE);
        this.big.push(0);
        this.dirty.push(1);
        this.mark.push(0);
        if (this.dense) {
            this.dense[id] = c + 1;
        } else {
            this.sparse!.set(id, c);
        }
        return c;
    }

    /** context c's quantized table, made again only when its counts changed */
    table(c: number): void {
        if (!this.dirty[c]) {
            return;
        }
        this.dirty[c] = 0;
        const k = this.k, row = c * k, cn = this.counts, fr = this.freq, st = this.start, tot = this.total[c];
        let b = 0;
        for (let s = 1; s < k; s++) {
            if (cn[row + s] > cn[row + b]) {
                b = s;
            }
        }
        let sum = 0;
        for (let s = 0; s < k; s++) {
            const v = 1 + Math.floor(cn[row + s] * (M - k) / tot);
            fr[row + s] = v;
            sum += v;
        }
        fr[row + b] += M - sum;
        let acc = 0;
        for (let s = 0; s < k; s++) {
            st[row + s] = acc;
            acc += fr[row + s];
        }
        this.big[c] = b;
    }

    add(c: number, s: number, mark: number): void {
        this.counts[c * this.k + s] += INC;
        this.total[c] += INC;
        if (this.mark[c] !== mark) {
            this.mark[c] = mark;
            this.touched.push(c);
        }
    }

    /** after a plane (or block): every touched context halved while its total is above LIMIT */
    settle(): void {
        const k = this.k, cn = this.counts;
        for (const c of this.touched) {
            this.dirty[c] = 1;
            const row = c * k;
            while (this.total[c] > LIMIT) {
                let tot = 0;
                for (let s = 0; s < k; s++) {
                    const v = (cn[row + s] + 1) >>> 1;
                    cn[row + s] = v;
                    tot += v;
                }
                this.total[c] = tot;
            }
        }
        this.touched.length = 0;
    }
}

/** fn(i, x, y, z) for every element of plane t of an nx x ny x nz array, in increasing i */
function eachInPlane(t: number, nx: number, ny: number, nz: number, fn: (i: number, x: number, y: number, z: number) => void): void {
    const zlo = Math.max(0, t - (nx - 1) - (ny - 1)), zhi = Math.min(nz - 1, t);
    for (let z = zlo; z <= zhi; z++) {
        const ylo = Math.max(0, t - z - (nx - 1)), yhi = Math.min(ny - 1, t - z);
        for (let y = ylo; y <= yhi; y++) {
            const x = t - z - y;
            fn((z * ny + y) * nx + x, x, y, z);
        }
    }
}

// ---- the header and the symbols ----------------------------------------------------------------

class Out {
    b = new Uint8Array(256);
    n = 0;
    byte(v: number): void {
        if (this.n === this.b.length) {
            const c = new Uint8Array(2 * this.b.length);
            c.set(this.b);
            this.b = c;
        }
        this.b[this.n++] = v;
    }
    varint(v: number): void {
        while (v >= 0x80) {
            this.byte((v % 128) | 0x80);
            v = Math.floor(v / 128);
        }
        this.byte(v);
    }
    bytes(): Uint8Array {
        return this.b.slice(0, this.n);
    }
}

function getVarint(p: Uint8Array, r: { at: number }, name: string): number {
    let v = 0, scale = 1;
    for (let k = 0; k < 10; k++) {
        if (r.at >= p.length) {
            throw new Error(name + ': the header ends early');
        }
        const c = p[r.at++];
        v += (c & 0x7f) * scale;
        if (c < 0x80) {
            return v;
        }
        scale *= 128;
    }
    throw new Error(name + ': a malformed number in the header');
}

interface Coded {
    out: Out;
    sym: Int32Array;
    K: number;
    nx: number;
    ny: number;
}

/** the header (version, es, nx, ny, count, K, the values ascending) and every element's symbol */
function symbols(p: Uint8Array, es: number, nx: number, ny: number, version: number): Coded {
    const name = version === 1 ? 'labelac' : 'slabelac';
    if (es !== 1 && es !== 2 && es !== 4 && es !== 8) {
        throw new Error(name + ': elements must be 1, 2, 4 or 8 bytes');
    }
    if (p.length % es) {
        throw new Error(name + ': the data is not a whole number of elements');
    }
    const count = p.length / es;
    nx = Math.max(Math.floor(nx) || 0, 1);
    ny = Math.max(Math.floor(ny) || 0, 1);
    if (count && count % (nx * ny)) {
        nx = count;                         // (a shape that does not fit: one row)
        ny = 1;
    }
    // each element as (hi, lo), unsigned 32-bit halves of its little-endian value
    const lo = new Float64Array(count), hi = new Float64Array(count);
    for (let i = 0; i < count; i++) {
        const o = i * es;
        let l = 0, h = 0;
        for (let b = 0; b < es && b < 4; b++) {
            l += p[o + b] * Math.pow(256, b);
        }
        for (let b = 4; b < es; b++) {
            h += p[o + b] * Math.pow(256, b - 4);
        }
        lo[i] = l;
        hi[i] = h;
    }
    const sym = new Int32Array(count);
    const vals: number[] = [];             // the distinct values' element indices, ascending
    if (es <= 2) {
        const index = new Int32Array(es === 1 ? 256 : 65536).fill(-1);
        const first = new Int32Array(index.length);
        for (let i = 0; i < count; i++) {
            if (index[lo[i]] < 0) {
                index[lo[i]] = 0;
                first[lo[i]] = i;
            }
        }
        for (let v = 0; v < index.length; v++) {
            if (index[v] === 0) {
                index[v] = vals.length;
                vals.push(first[v]);
            }
        }
        for (let i = 0; i < count; i++) {
            sym[i] = index[lo[i]];
        }
    } else {
        const order = Array.from({ length: count }, (_, i) => i);
        order.sort((a, b) => hi[a] - hi[b] || lo[a] - lo[b]);
        for (const i of order) {
            const last = vals.length ? vals[vals.length - 1] : -1;
            if (last < 0 || hi[last] !== hi[i] || lo[last] !== lo[i]) {
                vals.push(i);
            }
            sym[i] = vals.length - 1;
        }
        if (vals.length > MAX_SYMBOLS) {
            throw new Error(name + ': more than 65536 distinct values (not a label array)');
        }
    }
    const out = new Out();
    out.byte(version);
    out.varint(es);
    out.varint(nx);
    out.varint(ny);
    out.varint(count);
    out.varint(vals.length);
    for (const i of vals) {
        for (let b = 0; b < es; b++) {
            out.byte(p[i * es + b]);
        }
    }
    return { out, sym, K: vals.length, nx, ny };
}

/** the frequencies and starts of version 1's pass over an nx x ny x nz array of K symbols */
function modelPass(sym: Int32Array, nx: number, ny: number, nz: number, K: number, fq: number[], st: number[], keep?: Uint8Array): void {
    const m = new Model(K), layer = nx * ny, ctx: number[] = [], syms: number[] = [];
    const planes = nx + ny + nz - 2;
    for (let t = 0; t < planes; t++) {
        ctx.length = 0;
        syms.length = 0;
        eachInPlane(t, nx, ny, nz, (i, x, y, z) => {
            if (keep && !keep[i]) {
                return;
            }
            const c = m.context(x ? sym[i - 1] : 0, y ? sym[i - nx] : 0, z ? sym[i - layer] : 0);
            m.table(c);
            const s = sym[i];
            fq.push(m.freq[c * K + s]);
            st.push(m.start[c * K + s]);
            ctx.push(c);
            syms.push(s);
        });
        for (let q = 0; q < ctx.length; q++) {
            m.add(ctx[q], syms[q], t + 1);
        }
        m.settle();
    }
}

/** interleaved rANS of the positions, appended to out: N, the lanes' states, the words */
function ransWrite(fq: number[], st: number[], out: Out, lanePositions: number): void {
    const P = fq.length;
    const N = Math.max(1, Math.min(LANES, Math.floor(P / lanePositions)));
    const state = new Float64Array(N).fill(LOW);
    const words = new Uint16Array(P);
    let nw = 0, lane = P ? (P - 1) % N : 0;
    for (let q = P - 1; q >= 0; q--) {
        let x = state[lane];
        const f = fq[q];
        if (x >= f * 65536) {
            words[nw++] = x % 65536;
            x = Math.floor(x / 65536);
        }
        state[lane] = Math.floor(x / f) * M + (x % f) + st[q];
        lane = lane ? lane - 1 : N - 1;
    }
    out.varint(N);
    for (let k = 0; k < N; k++) {
        const v = state[k];
        out.byte(v % 256);
        out.byte(Math.floor(v / 256) % 256);
        out.byte(Math.floor(v / 65536) % 256);
        out.byte(Math.floor(v / 16777216) % 256);
    }
    for (let w = nw - 1; w >= 0; w--) {
        out.byte(words[w] & 0xff);
        out.byte(words[w] >>> 8);
    }
}

/** labelac bytes of n es-byte little-endian elements; nx, ny the two fastest dimensions */
export function labelacEncode(p: Uint8Array, es = 1, nx = 0, ny = 1): Uint8Array {
    const c = symbols(p, es, nx || p.length / es, ny, 1);
    const count = c.sym.length;
    if (c.K <= 1 || count === 0) {
        return c.out.bytes();
    }
    const fq: number[] = [], st: number[] = [];
    modelPass(c.sym, c.nx, c.ny, count / (c.nx * c.ny), c.K, fq, st);
    ransWrite(fq, st, c.out, 8192);
    return c.out.bytes();
}

/** slabelac bytes of n es-byte little-endian elements; nx, ny the two fastest dimensions */
export function slabelacEncode(p: Uint8Array, es = 1, nx = 0, ny = 1): Uint8Array {
    const c = symbols(p, es, nx || p.length / es, ny, 2);
    const count = c.sym.length, K = c.K, sym = c.sym;
    if (K <= 1 || count === 0) {
        return c.out.bytes();
    }
    nx = c.nx;
    ny = c.ny;
    const nz = count / (nx * ny), b = BLOCK_BITS;
    const bnx = ((nx - 1) >> b) + 1, bny = ((ny - 1) >> b) + 1, bnz = ((nz - 1) >> b) + 1;
    const block = new Int32Array(bnx * bny * bnz);
    for (let bz = 0, q = 0; bz < bnz; bz++) {
        for (let by = 0; by < bny; by++) {
            for (let bx = 0; bx < bnx; bx++, q++) {
                const x1 = Math.min(nx, (bx + 1) << b), y1 = Math.min(ny, (by + 1) << b), z1 = Math.min(nz, (bz + 1) << b);
                let s = sym[((bz << b) * ny + (by << b)) * nx + (bx << b)];
                for (let z = bz << b; z < z1 && s !== K; z++) {
                    for (let y = by << b; y < y1 && s !== K; y++) {
                        for (let x = bx << b; x < x1; x++) {
                            if (sym[(z * ny + y) * nx + x] !== s) {
                                s = K;
                                break;
                            }
                        }
                    }
                }
                block[q] = s;
            }
        }
    }
    const fq: number[] = [], st: number[] = [];
    modelPass(block, bnx, bny, bnz, K + 1, fq, st);
    modelPass(sym, nx, ny, nz, K, fq, st, mixedMask(nx, ny, nz, bnx, bny, block, K, b));
    c.out.varint(b);
    ransWrite(fq, st, c.out, 2048);     // (slabelac: a lane per 2048 positions)
    return c.out.bytes();
}

/** whether each element is in a mixed block (block symbol K) */
function mixedMask(nx: number, ny: number, nz: number, bnx: number, bny: number, block: Int32Array, K: number, b: number): Uint8Array {
    const keep = new Uint8Array(nx * ny * nz);
    for (let z = 0, i = 0; z < nz; z++) {
        for (let y = 0; y < ny; y++) {
            const row = ((z >> b) * bny + (y >> b)) * bnx;
            for (let x = 0; x < nx; x++, i++) {
                keep[i] = block[row + (x >> b)] === K ? 1 : 0;
            }
        }
    }
    return keep;
}

// ---- decoding ----------------------------------------------------------------------------------

interface Header {
    es: number;
    nx: number;
    ny: number;
    count: number;
    K: number;
    values: Uint8Array;                     // K values, es bytes each
    at: number;
}

function readHeader(p: Uint8Array, version: number, name: string): Header {
    if (!p.length || p[0] !== version) {
        throw new Error(name + ': not a version-' + version + ' stream');
    }
    const r = { at: 1 };
    const es = getVarint(p, r, name), nx = getVarint(p, r, name), ny = getVarint(p, r, name);
    const count = getVarint(p, r, name), K = getVarint(p, r, name);
    if ((es !== 1 && es !== 2 && es !== 4 && es !== 8) || !nx || !ny || (count && count % (nx * ny)) || K > MAX_SYMBOLS ||
        (count && !K) || count * es > 0x7fffffff) {
        throw new Error(name + ': a malformed header');
    }
    if (p.length - r.at < K * es) {
        throw new Error(name + ': the value table ends early');
    }
    const values = p.subarray(r.at, r.at + K * es);
    return { es, nx, ny, count, K, values, at: r.at + K * es };
}

/** the rANS lanes being read */
class Reader {
    p: Uint8Array;
    at: number;
    state: Float64Array;
    lane = 0;
    name: string;

    constructor(p: Uint8Array, at: number, most: number, name: string) {
        const r = { at };
        const N = getVarint(p, r, name);
        if (!N || N > most || (p.length - r.at) / 4 < N) {
            throw new Error(name + ': a malformed lane count');
        }
        this.state = new Float64Array(N);
        for (let k = 0; k < N; k++) {
            const o = r.at + 4 * k;
            this.state[k] = p[o] + p[o + 1] * 256 + p[o + 2] * 65536 + p[o + 3] * 16777216;
        }
        this.p = p;
        this.at = r.at + 4 * N;
        this.name = name;
    }

    /** the next position's symbol with table fr, sr (from row) of K symbols, b its largest */
    next(fr: Uint32Array, sr: Uint32Array, row: number, b: number, K: number): number {
        const N = this.state.length, lane = this.lane;
        this.lane = lane + 1 === N ? 0 : lane + 1;
        let x = this.state[lane];
        const slot = x % 65536;
        let s = b;
        if (slot < sr[row + s] || slot - sr[row + s] >= fr[row + s]) {
            s = 0;
            while (s + 1 < K && sr[row + s + 1] <= slot) {
                s++;
            }
        }
        x = fr[row + s] * Math.floor(x / 65536) + slot - sr[row + s];
        if (x < LOW) {
            if (this.at + 2 > this.p.length) {
                throw new Error(this.name + ': the data ends early');
            }
            x = x * 65536 + this.p[this.at] + this.p[this.at + 1] * 256;
            this.at += 2;
        }
        this.state[lane] = x;
        return s;
    }
}

function decodePlanes(sym: Int32Array, nx: number, ny: number, nz: number, K: number, r: Reader, keep?: Uint8Array): void {
    const m = new Model(K), layer = nx * ny, ctx: number[] = [], where: number[] = [];
    const planes = nx + ny + nz - 2;
    for (let t = 0; t < planes; t++) {
        ctx.length = 0;
        where.length = 0;
        eachInPlane(t, nx, ny, nz, (i, x, y, z) => {
            if (keep && !keep[i]) {
                return;
            }
            const c = m.context(x ? sym[i - 1] : 0, y ? sym[i - nx] : 0, z ? sym[i - layer] : 0);
            m.table(c);
            sym[i] = r.next(m.freq, m.start, c * K, m.big[c], K);
            ctx.push(c);
            where.push(i);
        });
        for (let q = 0; q < ctx.length; q++) {
            m.add(ctx[q], sym[where[q]], t + 1);
        }
        m.settle();
    }
}

/** the output bytes: every symbol's value (all values[0] when sym is null) */
function valuesOf(sym: Int32Array | null, h: Header): Uint8Array {
    const es = h.es, out = new Uint8Array(h.count * es), v = h.values;
    for (let i = 0; i < h.count; i++) {
        const o = (sym ? sym[i] : 0) * es, d = i * es;
        for (let b = 0; b < es; b++) {
            out[d + b] = v[o + b];
        }
    }
    return out;
}

/** the bytes of a labelac stream (version 1, or version 2: slabelac) */
export function labelacDecode(p: Uint8Array): Uint8Array {
    if (p.length && p[0] === 2) {
        return slabelacDecode(p);
    }
    const h = readHeader(p, 1, 'labelac');
    if (!h.count) {
        return new Uint8Array(0);
    }
    if (h.K === 1) {
        return valuesOf(null, h);
    }
    const r = new Reader(p, h.at, h.count, 'labelac');
    const sym = new Int32Array(h.count);
    decodePlanes(sym, h.nx, h.ny, h.count / (h.nx * h.ny), h.K, r);
    return valuesOf(sym, h);
}

/** the bytes of a slabelac stream */
export function slabelacDecode(p: Uint8Array): Uint8Array {
    const name = 'slabelac', h = readHeader(p, 2, name);
    if (!h.count) {
        return new Uint8Array(0);
    }
    if (h.K === 1) {
        return valuesOf(null, h);
    }
    const r0 = { at: h.at };
    const b = getVarint(p, r0, name);
    if (b > 6) {
        throw new Error(name + ': a malformed block size');
    }
    const K = h.K, nx = h.nx, ny = h.ny, nz = h.count / (nx * ny);
    const bnx = Math.floor((nx - 1) / Math.pow(2, b)) + 1, bny = Math.floor((ny - 1) / Math.pow(2, b)) + 1,
        bnz = Math.floor((nz - 1) / Math.pow(2, b)) + 1;
    const nblocks = bnx * bny * bnz;
    const r = new Reader(p, r0.at, h.count + nblocks, name);
    const block = new Int32Array(nblocks);
    decodePlanes(block, bnx, bny, bnz, K + 1, r);
    const sym = new Int32Array(h.count);
    for (let bz = 0, q = 0; bz < bnz; bz++) {
        for (let by = 0; by < bny; by++) {
            for (let bx = 0; bx < bnx; bx++, q++) {
                const s = block[q];
                if (s === K) {
                    continue;
                }
                const x1 = Math.min(nx, (bx + 1) << b), y1 = Math.min(ny, (by + 1) << b), z1 = Math.min(nz, (bz + 1) << b);
                for (let z = bz << b; z < z1; z++) {
                    for (let y = by << b; y < y1; y++) {
                        sym.fill(s, (z * ny + y) * nx + (bx << b), (z * ny + y) * nx + x1);
                    }
                }
            }
        }
    }
    decodePlanes(sym, nx, ny, nz, K, r, mixedMask(nx, ny, nz, bnx, bny, block, K, b));
    return valuesOf(sym, h);
}
