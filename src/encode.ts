/**
 * JData encoding: JavaScript values (typed and N-D arrays, complex and sparse arrays, maps, byte
 * streams, NaN and infinities, 64-bit integers) as JData-annotated JSON or BJData values.
 *
 * Copyright (c) 2019-2026 Qianqian Fang <q.fang at neu.edu>. BSD 3-clause license.
 */

import { Codec, codecOf, codecList, bytesToBase64, shuffle, isLabelCodec, ZLIB_CODEC, GZIP_CODEC } from './codecs';

/** labelac's element size and two fastest dimensions of an array's payload (its _ArraySize_'s two
 * last ones; complex or sparse data: one row) */
/**
 * The N-D tile shape chunks: 'auto' gives an array of these dimensions and element size in bytes
 * (both parts of a complex number): [] (one payload) for arrays of fewer than 2 dimensions or under
 * 2 MiB; else tiles of about 256 KiB (arrays up to 64 MiB) or 1 MiB (larger ones). Dimensions shorter
 * than an even share are taken whole and the rest shared out among the others, each edge a power of
 * two (nearest by its logarithm): the shapes of jdai, pyjdata and jsonlab.
 */
export function autoChunks(dims: number[], elemBytes: number): number[] {
    const nd = dims.length;
    const es = Math.max(1, elemBytes);
    let nbytes = es;
    for (const x of dims) {
        nbytes *= x;
    }
    if (nd < 2 || nbytes < 2 * 1048576) {
        return [];
    }
    let left = (nbytes <= 64 * 1048576 ? 262144 : 1048576) / es;
    const cs = new Array(nd).fill(0);
    let nopen = nd;
    let edge = 1;
    let again = true;
    while (again && nopen > 0) {
        again = false;
        edge = Math.pow(Math.max(left, 1), 1 / nopen);
        for (let k = 0; k < nd; k++) {
            if (cs[k] === 0 && dims[k] <= edge) {
                cs[k] = Math.max(1, dims[k]);
                left /= cs[k];
                nopen--;
                again = true;
            }
        }
    }
    const e = Math.pow(2, Math.min(62, Math.max(0, Math.floor(Math.log2(edge) + 0.5))));
    return cs.map((c, k) => (c ? c : Math.min(e, dims[k])));
}

function labelShape(out: any, es: number, nbytes: number): { es: number; nx: number; ny: number } {
    const s = out._ArraySize_;
    if (out._ArrayIsComplex_ || out._ArrayIsSparse_ || !Array.isArray(s) || !s.length) {
        return { es, nx: nbytes / es, ny: 1 };
    }
    return { es, nx: Number(s[s.length - 1]), ny: s.length > 1 ? Number(s[s.length - 2]) : 1 };
}
import { zlibmtEncodeSync } from './zlibmt';
import { ZipJob } from './payloads';
import { NDArray, SparseArray, ELEM_BYTES, typeOfTypedArray, isTypedArray, arrayOf, product } from './ndarray';
import { floatToHalf } from './half';

export interface EncodeOptions {
    /** 'json' (default): the result is for JSON (base64 payloads, "_NaN_"/"_Inf_" strings,
     * numbers in arrays); 'bjdata': for a BJData writer such as bjd (raw payloads, IEEE numbers,
     * typed arrays left as they are) */
    target?: 'json' | 'bjdata';
    /** compress the arrays: 'zlib', 'gzip', 'lz4', 'base64', 'labelac' or 'slabelac' (label arrays;
     *  experimental), or a registered codec */
    compression?: string | string[];
    /** the fewest elements an array needs to be compressed (default 1) */
    compressArraySize?: number;
    /** shuffle the bytes of the elements before compressing (true: by the element size) */
    shuffle?: boolean | number;
    /** compress in chunks (_ArrayChunks_): a number L (flat chunks of L elements), an N-D tile shape
     * (in _ArraySize_ order; missing trailing entries take the whole dimension), or 'auto' (tiles of
     * about 256 KiB or 1 MiB for arrays of 2 MiB or more, as jdai, pyjdata and jsonlab pick them) */
    chunks?: number | number[] | 'auto';
    /** compression level */
    level?: number;
    /** _ArrayZipData_ as base64 text (default: true for JSON, false for BJData) */
    base64?: boolean;
    /** codecs for this call */
    codecs?: { [name: string]: Codec };
    /** zlib payloads in zlibmt blocks, which zmat, jdai and decodeAsync inflate on several threads
     * (a standard zlib stream still; default false, and true in encodeAsync) */
    zlibmt?: boolean;
}

const HOST_LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const MAX_SAFE = 9007199254740991;

/** Little-endian bytes of the values of a typed array of JData type t. */
function bytesOf(data: any, t: string): Uint8Array {
    if (t === 'half' && !(typeOfTypedArray(data) === 'half')) {
        const b = new Uint8Array(2 * data.length);
        const v = new DataView(b.buffer);
        for (let k = 0; k < data.length; k++) {
            v.setUint16(2 * k, floatToHalf(Number(data[k])), true);
        }
        return b;
    }
    const b = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const w = ELEM_BYTES[t];
    if (HOST_LITTLE || w === 1) {
        return b;
    }
    const s = b.slice();
    for (let k = 0; k < s.length; k += w) {
        s.subarray(k, k + w).reverse();
    }
    return s;
}

export class JDataEncoder {
    private o: EncodeOptions;
    private json: boolean;
    private stack: any[] = [];

    private jobs?: ZipJob[];

    /** jobs: zlib and gzip payloads are left there to compress later (encodeAsync) */
    constructor(opts: EncodeOptions = {}, jobs?: ZipJob[]) {
        this.o = opts;
        this.jobs = jobs;
        this.json = opts.target !== 'bjdata';
    }

    value(x: any): any {
        switch (typeof x) {
            case 'number':
                if (this.json && !isFinite(x)) {
                    return x !== x ? '_NaN_' : x > 0 ? '_Inf_' : '-_Inf_';
                }
                return x;
            case 'bigint':
                if (x >= BigInt(-MAX_SAFE) && x <= BigInt(MAX_SAFE)) {
                    return Number(x);
                }
                if (!this.json) {
                    return x;
                }
                return this.typed(x < BigInt(0) ? BigInt64Array.from([x]) : BigUint64Array.from([x]), [1]);
            case 'object':
                break;
            default:
                return x;
        }
        if (x === null) {
            return x;
        }
        if (x instanceof Date) {
            return isNaN(x.getTime()) ? null : x.toISOString();
        }
        if (x instanceof SparseArray) {
            return this.sparse(x);
        }
        if (isTypedArray(x)) {
            if (!this.json && !this.zip(x.length)) {
                return x;
            }
            return this.typed(x, [x.length]);
        }
        if (x instanceof ArrayBuffer || x instanceof DataView) {
            const b = x instanceof DataView ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x);
            // (BJData: bytes, [$B, which bjd writes for a DataView; JSON: Base64 text)
            return { _ByteStream_: this.json ? bytesToBase64(b) : new DataView(b.buffer, b.byteOffset, b.byteLength) };
        }
        if (this.stack.indexOf(x) >= 0) {
            throw new Error('jdata: cannot encode a circular structure');
        }
        this.stack.push(x);
        try {
            if (Array.isArray(x)) {
                return x.map((e) => this.value(e));
            }
            if (x instanceof Set) {
                return Array.from(x, (e) => this.value(e));
            }
            if (x instanceof Map) {
                return { _MapData_: Array.from(x.entries(), (e) => [this.value(e[0]), this.value(e[1])]) };
            }
            if (x instanceof NDArray) {
                return this.typed(x.data, x.shape, x.dtype, x.imag);
            }
            if (x._ArrayType_ !== undefined && isTypedArray(x._ArrayData_) && x._ArraySize_ !== undefined &&
                Object.keys(x).every((k) => ['_ArrayType_', '_ArraySize_', '_ArrayData_', '_ArrayOrder_'].indexOf(k) >= 0)) {
                // a packed N-D array read by bjd
                const shape = Array.from(x._ArraySize_ as ArrayLike<number>, Number);
                let data = x._ArrayData_;
                if (x._ArrayOrder_ && String(x._ArrayOrder_)[0].toLowerCase() === 'c') {
                    data = new NDArray(data, shape.slice().reverse()).transpose().data;
                }
                return this.typed(data, shape, String(x._ArrayType_));
            }
            const nd = arrayOf(x);
            if (nd) {
                return this.typed(nd.data, nd.shape, nd.dtype || undefined);
            }
            if (typeof x.toJSON === 'function') {
                // (its JSON form, encoded too: a toJSON giving a typed array or a BigInt)
                const y = x.toJSON();
                return y === x ? y : this.value(y);
            }
            const out: any = {};
            for (const k of Object.keys(x)) {
                const v = x[k];
                if (v === undefined || typeof v === 'function' || typeof v === 'symbol') {
                    continue;
                }
                if (k === '__proto__') {
                    Object.defineProperty(out, k, { value: this.value(v), writable: true, enumerable: true, configurable: true });
                } else {
                    out[k] = this.value(v);
                }
            }
            return out;
        } finally {
            this.stack.pop();
        }
    }

    private zip(n: number): boolean {
        return !!this.o.compression && n >= (this.o.compressArraySize === undefined ? 1 : this.o.compressArraySize);
    }

    /** The chunk shape of the chunks option for an array of this shape (es: bytes per element, both
     * parts of a complex one): null (one payload), [L] (flat chunks), or an N-D tile shape. */
    private chunkShape(shape: number[], es: number): number[] | null {
        const spec = this.o.chunks;
        if (spec === undefined || spec === null) {
            return null;
        }
        if (spec === 'auto') {
            const cs = autoChunks(shape, es);
            return cs.length ? cs : null;
        }
        const cs = (Array.isArray(spec) ? spec : [spec]).map(Number);
        if (!cs.length) {
            return null;
        }
        if (cs.some((c) => !(c > 0))) {
            throw new Error('jdata: chunks hold a zero');
        }
        if (cs.length === 1) {
            return cs;
        }
        if (cs.length > shape.length) {
            throw new Error('jdata: chunks have more dimensions than the array');
        }
        return shape.map((d, k) => Math.max(1, Math.min(k < cs.length ? cs[k] : d, d)));
    }

    /** Adds the chunked payloads (_ArrayChunks_) of a dense array to out: flat segments of the
     * pre-processed buffer ([L]), or N-D tiles in row-major order, each row-major, the real parts
     * of a complex tile before its imaginary parts (the chunk extension, 3.2 and 3.3). */
    private chunkInto(out: any, data: any, imag: any, shape: number[], t: string, method: string | string[], cs: number[]): any {
        const n = product(shape);
        const re = isTypedArray(data) ? data : Float64Array.from(data);
        const im = imag === undefined ? undefined : isTypedArray(imag) ? imag : Float64Array.from(imag);
        const Ctor: any = re.constructor;
        out._ArrayZipType_ = Array.isArray(method) && method.length === 1 ? method[0] : method;
        out._ArrayZipSize_ = im ? [2, n] : [1, n];
        const w = isLabelCodec(codecList(method).slice(-1)[0], this.o.codecs) ? 0 : this.o.shuffle === true ? ELEM_BYTES[t] : Number(this.o.shuffle || 0);
        if (w > 1) {
            out._ArrayShuffle_ = w;
        }
        out._ArrayChunks_ = cs.slice();
        const parts: any[] = [];
        const jobs = this.jobs;
        this.jobs = undefined;      // (each chunk its own payload, written here)
        try {
            if (cs.length === 1) {
                let flat = re;
                if (im) {
                    flat = new Ctor(2 * n);
                    flat.set(re, 0);
                    flat.set(im, n);
                }
                for (let p = 0; p < flat.length; p += cs[0]) {
                    const seg = flat.subarray(p, Math.min(p + cs[0], flat.length));
                    parts.push(this.payload(seg, t, method, w, { _ArraySize_: [seg.length] }));
                }
            } else {
                const nd = shape.length;
                const grid = shape.map((d, k) => Math.ceil(d / cs[k]));
                const st = new Array(nd);
                let s = 1;
                for (let k = nd - 1; k >= 0; k--) {
                    st[k] = s;
                    s *= shape[k];
                }
                const g = new Array(nd).fill(0);
                const ntiles = product(grid);
                for (let ti = 0; ti < ntiles; ti++) {
                    const lo = g.map((x: number, k: number) => x * cs[k]);
                    const ext = lo.map((l: number, k: number) => Math.min(cs[k], shape[k] - l));
                    const count = product(ext);
                    const tile = new Ctor(im ? 2 * count : count);
                    const idx = new Array(nd).fill(0);
                    for (let e = 0; e < count; e++) {
                        let p = 0;
                        for (let k = 0; k < nd; k++) {
                            p += (lo[k] + idx[k]) * st[k];
                        }
                        tile[e] = re[p];
                        if (im) {
                            tile[count + e] = im[p];
                        }
                        for (let k = nd - 1; k >= 0; k--) {
                            if (++idx[k] < ext[k]) {
                                break;
                            }
                            idx[k] = 0;
                        }
                    }
                    parts.push(this.payload(tile, t, method, w, im ? { _ArrayIsComplex_: true } : { _ArraySize_: ext }));
                    for (let k = nd - 1; k >= 0; k--) {
                        if (++g[k] < grid[k]) {
                            break;
                        }
                        g[k] = 0;
                    }
                }
            }
        } finally {
            this.jobs = jobs;
        }
        out._ArrayZipData_ = parts;
        return out;
    }

    /** Adds the compressed payload of typed data of type t (and its annotations) to out. */
    private zipInto(out: any, data: any, t: string, method: string | string[], zipsize: number[]): any {
        out._ArrayZipType_ = Array.isArray(method) && method.length === 1 ? method[0] : method;
        out._ArrayZipSize_ = zipsize;
        const w = isLabelCodec(codecList(method).slice(-1)[0], this.o.codecs) ? 0 : this.o.shuffle === true ? ELEM_BYTES[t] : Number(this.o.shuffle || 0);
        if (w > 1) {
            out._ArrayShuffle_ = w;
        }
        out._ArrayZipData_ = this.payload(data, t, method, w, out);
        return out;
    }

    /** The compressed payload of typed data of type t. */
    private payload(data: any, t: string, method: string | string[], w: number, out: any): any {
        let b = bytesOf(data, t);
        if (w > 1) {
            b = shuffle(b, w);
        }
        // (JSON: a payload is its Base64 text, unless the codec's output is text already: the
        // base64 codec's text is stored as the string)
        const asText = this.o.base64 !== undefined ? this.o.base64 : this.json;
        const z = codecOf(method, this.o.codecs);
        if (!z.encode) {
            throw new Error('jdata: the codec ' + method + ' cannot compress');
        }
        if (this.jobs && (z === ZLIB_CODEC || z === GZIP_CODEC)) {
            // (a copy: the data may change before the threads read it)
            this.jobs.push({ bytes: b === data || b.buffer === (data && data.buffer) ? b.slice() : b, gz: z === GZIP_CODEC,
                level: this.o.level === undefined ? 6 : this.o.level, put: (c) => { out._ArrayZipData_ = this.format(c, method, asText); } });
            return null;
        }
        const c = z === ZLIB_CODEC && this.o.zlibmt ? zlibmtEncodeSync(b, this.o.level === undefined ? 6 : this.o.level) :
            z.encode(b, { level: this.o.level, type: t, ...labelShape(out, ELEM_BYTES[t], b.length) });
        return this.format(c, method, asText);
    }

    /** A compressed payload as _ArrayZipData_. */
    private format(c: Uint8Array, method: string | string[], asText: boolean): any {
        if (asText && codecList(method)[0] === 'base64') {
            let s = '';
            for (let k = 0; k < c.length; k += 8192) {
                s += String.fromCharCode.apply(null, c.subarray(k, k + 8192) as any);
            }
            return s;
        }
        // (raw bytes in JSON: a list of byte values)
        return asText ? bytesToBase64(c) : this.json ? Array.from(c) : c;
    }

    /** An annotated N-D array of typed (or plain) data. */
    private typed(data: any, shape: number[], dtype?: string, imag?: any): any {
        const t = dtype || typeOfTypedArray(data) || 'double';
        // (a logical array: _ArrayType_ "logical", as the specification has it; its payload bytes)
        const jt = t === 'logical' ? 'uint8' : t;
        const out: any = { _ArrayType_: t === 'logical' ? 'logical' : jt, _ArraySize_: shape.slice() };
        if (imag !== undefined) {
            out._ArrayIsComplex_ = true;
        }
        const n = product(shape);
        const big = jt === 'int64' || jt === 'uint64';
        // (64-bit integers do not survive as JSON numbers: compressed even when not asked)
        const method = this.zip(n) ? (this.o.compression as string | string[]) : this.json && big ? 'zlib' : null;
        if (method) {
            const cs = this.chunkShape(shape, ELEM_BYTES[jt] * (imag !== undefined ? 2 : 1));
            if (cs) {
                return this.chunkInto(out, data, imag, shape, jt, method, cs);
            }
            let flat = data;
            if (imag !== undefined) {
                const Ctor = data.constructor;
                flat = new Ctor(2 * n);
                flat.set(data, 0);
                flat.set(imag, n);
            }
            return this.zipInto(out, isTypedArray(flat) ? flat : Float64Array.from(flat), jt, method, imag !== undefined ? [2, n] : [1, n]);
        }
        if (this.json) {
            const list = (d: any) => {
                const n = d.length, out = new Array(n);
                for (let k = 0; k < n; k++) {
                    const v = d[k];
                    out[k] = typeof v === 'number' ? (v - v === 0 ? v : this.value(v)) : typeof v === 'bigint' ? Number(v) : v;
                }
                return out;
            };
            out._ArrayData_ = imag !== undefined ? [list(data), list(imag)] : list(data);
        } else if (imag !== undefined) {
            const Ctor = data.constructor;
            const both = new Ctor(2 * n);
            both.set(data, 0);
            both.set(imag, n);
            out._ArrayData_ = { _ArrayType_: jt, _ArraySize_: [2, n], _ArrayData_: both };
        } else {
            out._ArrayData_ = data;
        }
        return out;
    }

    private sparse(s: SparseArray): any {
        const nnz = s.values.length;
        const rows = s.shape.length + (s.imag !== undefined ? 2 : 1);
        const Ctor = s.values.constructor === Array ? Float64Array : s.values.constructor;
        const all = new Ctor(rows * nnz);
        s.indices.forEach((idx, d) => {
            for (let k = 0; k < nnz; k++) {
                all[d * nnz + k] = typeof all[0] === 'bigint' ? BigInt(idx[k] + 1) : idx[k] + 1;
            }
        });
        all.set(s.values, s.shape.length * nnz);
        if (s.imag !== undefined) {
            all.set(s.imag, (s.shape.length + 1) * nnz);
        }
        const out: any = { _ArrayType_: s.dtype, _ArraySize_: s.shape.slice(), _ArrayIsSparse_: true };
        if (s.imag !== undefined) {
            out._ArrayIsComplex_ = true;
        }
        if (this.zip(rows * nnz)) {
            return this.zipInto(out, all, s.dtype, this.o.compression as string | string[], [rows, nnz]);
        }
        const rowsOut: any[] = [];
        for (let r = 0; r < rows; r++) {
            rowsOut.push(Array.from(all.subarray(r * nnz, (r + 1) * nnz) as ArrayLike<any>, Number));
        }
        out._ArrayData_ = this.json ? rowsOut : { _ArrayType_: s.dtype, _ArraySize_: [rows, nnz], _ArrayData_: all };
        return out;
    }
}

/** The JData-annotated form of a value (for JSON.stringify, or for a BJData writer with
 * target: 'bjdata'). */
export function encode(value: any, opts: EncodeOptions = {}): any {
    return new JDataEncoder(opts).value(value);
}
