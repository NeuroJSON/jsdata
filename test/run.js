// node test/run.js [dist/jdata.cjs]: unit tests of jda, with the examples of the JData specification
'use strict';
const assert = require('assert');
const path = require('path');
const jd = require(path.resolve(process.argv[2] || path.join(__dirname, '..', 'dist', 'jdata.cjs')));

let pass = 0, fail = 0;
function test(name, f) {
    try {
        f();
        pass++;
    } catch (e) {
        fail++;
        console.log('FAIL ' + name + ': ' + (e && e.stack || e));
    }
}
const same = (a, b) => assert.deepStrictEqual(a, b);
const list = (x) => (x instanceof jd.NDArray ? x.tolist() : x instanceof jd.SparseArray ? x.toDense().tolist() : x);
const dec = (x, o) => jd.decode(x, o);
const rt = (x, o) => jd.parse(jd.stringify(x, o));
const throws = (f, re) => assert.throws(f, (e) => re.test(e.message));

// ---- constants and plain values ----------------------------------------------------------------

test('special constants', () => {
    same(dec(['_NaN_', '_Inf_', '-_Inf_', '+_Inf_', '_NaN', 'a_Inf_']).map(String), ['NaN', 'Infinity', '-Infinity', 'Infinity', '_NaN', 'a_Inf_']);
    same(JSON.parse(jd.stringify([NaN, Infinity, -Infinity, 1])), ['_NaN_', '_Inf_', '-_Inf_', 1]);
    same(dec({ a: { b: [1, { c: '_NaN_' }] } }).a.b[1].c, NaN);
    same(dec({ a: 1, b: 'x', c: [true, null] }), { a: 1, b: 'x', c: [true, null] });
});

// ---- annotated arrays --------------------------------------------------------------------------

test('the annotated N-D array of the spec', () => {
    const a = dec({ _ArrayType_: 'uint8', _ArraySize_: [3, 2, 4], _ArrayData_: [1, 7, 13, 19, 4, 10, 16, 22, 2, 8, 14, 20, 5, 11, 17, 23, 3, 9, 15, 21, 6, 12, 18, 24] });
    assert.ok(a instanceof jd.NDArray);
    assert.ok(a.data instanceof Uint8Array);
    same(a.tolist(), [[[1, 7, 13, 19], [4, 10, 16, 22]], [[2, 8, 14, 20], [5, 11, 17, 23]], [[3, 9, 15, 21], [6, 12, 18, 24]]]);
    same(a.get(2, 1, 3), 24);
    const z = dec({ _ArrayType_: 'uint8', _ArraySize_: [3, 2, 4], _ArrayZipType_: 'zlib', _ArrayZipSize_: [1, 24], _ArrayZipData_: 'eJxjZOcVZuESEGPi4BNh5RYUZ+bkF2XjEZIAAA1CAS0=' });
    same(z.tolist(), a.tolist());
});

test('types, aliases, column-major order', () => {
    for (const [t, C] of [['int8', Int8Array], ['uint16', Uint16Array], ['int32', Int32Array], ['uint32', Uint32Array], ['single', Float32Array],
        ['float32', Float32Array], ['double', Float64Array], ['float64', Float64Array], ['int64', BigInt64Array], ['uint64', BigUint64Array],
        ['half', Float32Array], ['float16', Float32Array], ['byte', Uint8Array], ['char', Uint8Array], ['logical', Uint8Array]]) {
        const a = dec({ _ArrayType_: t, _ArraySize_: [2], _ArrayData_: [1, 0] });
        assert.ok(a.data instanceof C, t);
    }
    const c = dec({ _ArrayType_: 'double', _ArraySize_: [2, 3], _ArrayOrder_: 'c', _ArrayData_: [1, 4, 2, 5, 3, 6] });
    same(c.tolist(), [[1, 2, 3], [4, 5, 6]]);
    same(dec({ _ArrayType_: 'double', _ArraySize_: [2, 3], _ArrayOrder_: 'row', _ArrayData_: [[1, 2, 3], [4, 5, 6]] }).tolist(), [[1, 2, 3], [4, 5, 6]]);
    same(Array.from(dec({ _ArrayType_: 'double', _ArraySize_: [3], _ArrayData_: [1, '_NaN_', null] }).data).map(String), ['1', 'NaN', 'NaN']);
    const fv = dec({ _ArrayType_: 'single', _ArraySize_: [3], _ArrayFillValue_: -1, _ArrayData_: [1, -1, 2] });
    same(Array.from(fv.data).map(String), ['1', 'NaN', '2']);
    const lab = dec({ _ArrayType_: 'double', _ArraySize_: [2], _ArrayLabel_: ['x'], _ArrayUnits_: 'mm', _ArrayData_: [1, 2] });
    same(lab.attrs, { label: ['x'], units: 'mm' });
    throws(() => dec({ _ArrayType_: 'double', _ArraySize_: [2, 2], _ArrayData_: [1, 2, 3] }), /3 values/);
    throws(() => dec({ _ArrayType_: 'quad', _ArraySize_: [1], _ArrayData_: [1] }), /unknown _ArrayType_/);
});

test('complex arrays', () => {
    const a = dec({ _ArrayType_: 'double', _ArraySize_: [1, 3], _ArrayIsComplex_: true, _ArrayData_: [[2, 4, 1.2], [6, 3.2, 9.7]] });
    same(a.tolist(), [[{ re: 2, im: 6 }, { re: 4, im: 3.2 }, { re: 1.2, im: 9.7 }]]);
    same(Array.from(a.imag), [6, 3.2, 9.7]);
    const b = rt(new jd.NDArray(Float64Array.from([1, 2]), [2], 'double', Float64Array.from([-3, 4])), { compression: 'zlib' });
    same(b.tolist(), [{ re: 1, im: -3 }, { re: 2, im: 4 }]);
});

test('sparse arrays (the spec examples)', () => {
    const s = dec({ _ArrayType_: 'double', _ArraySize_: [5, 4, 3], _ArrayIsSparse_: true,
        _ArrayData_: [[2, 3, 3, 5, 5, 2], [3, 1, 3, 1, 2, 2], [1, 1, 1, 2, 2, 3], [10.1, 9.0, 8.1, 17, 9.4, 20.5]] });
    assert.ok(s instanceof jd.SparseArray);
    assert.strictEqual(s.nnz, 6);
    const d = s.toDense();
    same(d.get(1, 2, 0), 10.1);
    same(d.get(4, 1, 1), 9.4);
    same(d.get(1, 1, 2), 20.5);
    same(d.get(0, 0, 0), 0);
    const c = dec({ _ArrayType_: 'double', _ArraySize_: [4, 3, 2], _ArrayIsComplex_: true, _ArrayIsSparse_: true,
        _ArrayData_: [[2, 3, 3], [3, 1, 3], [1, 1, 2], [10.1, 9.0, 8.1], [19.0, 11, 8.2]] });
    same(c.toDense().get(2, 2, 1), { re: 8.1, im: 8.2 });
    // a sparse vector with one index row (as jsonlab writes it), and dense output
    same(dec({ _ArrayType_: 'double', _ArraySize_: [1, 5], _ArrayIsSparse_: true, _ArrayData_: [[2, 5], [5, 6]] }, { sparse: 'dense' }).tolist(), [[0, 5, 0, 0, 6]]);
    same(dec({ _ArrayType_: 'double', _ArraySize_: [4, 1], _ArrayIsSparse_: true, _ArrayData_: [[2, 4], [7, 8]] }, { sparse: 'dense' }).tolist(), [[0], [7], [0], [8]]);
    for (const c2 of [undefined, 'zlib', 'lz4']) {
        same(list(rt(s, { compression: c2 })), d.tolist());
    }
});

test('special matrices (the _ArrayShape_ examples of the spec)', () => {
    const shape = (spec, data, size, extra) => dec(Object.assign({ _ArrayType_: 'double', _ArraySize_: size, _ArrayShape_: spec, _ArrayData_: data }, extra || {})).tolist();
    same(shape('upper', [1, 2, 3, 4, 5, 6], [3, 3]), [[1, 2, 3], [0, 4, 5], [0, 0, 6]]);
    same(shape('lower', [1, 2, 3, 4, 5, 6], [3, 3]), [[1, 0, 0], [2, 3, 0], [4, 5, 6]]);
    same(shape('uppersymm', [1, 2, 3, 4, 5, 6], [3, 3]), [[1, 2, 3], [2, 4, 5], [3, 5, 6]]);
    same(shape('lowersymm', [1, 2, 3, 4, 5, 6], [3, 3]), [[1, 2, 4], [2, 3, 5], [4, 5, 6]]);
    same(shape('diag', [1, 2, 3], [3, 4]), [[1, 0, 0, 0], [0, 2, 0, 0], [0, 0, 3, 0]]);
    // the band matrix of the spec: 2 super-diagonals and 1 sub-diagonal, LAPACK storage
    const a = (i, j) => 10 * i + j;
    const full = [];
    for (let i = 1; i <= 6; i++) {
        const r = [];
        for (let j = 1; j <= 6; j++) {
            r.push(j - i <= 2 && i - j <= 1 ? a(i, j) : 0);
        }
        full.push(r);
    }
    same(shape(['band', 2, 1], [[0, 0, 13, 24, 35, 46], [0, 12, 23, 34, 45, 56], [11, 22, 33, 44, 55, 66], [21, 32, 43, 54, 65, 0]], [6, 6]), full);
    same(shape(['upperband', 1], [[0, 12, 23], [11, 22, 33]], [3, 3]), [[11, 12, 0], [0, 22, 23], [0, 0, 33]]);
    same(shape(['lowerband', 1], [[11, 22, 33], [21, 32, 0]], [3, 3]), [[11, 0, 0], [21, 22, 0], [0, 32, 33]]);
    same(shape(['uppersymmband', 1], [[0, 12, 23], [11, 22, 33]], [3, 3]), [[11, 12, 0], [12, 22, 23], [0, 23, 33]]);
    // the 5x6 Toeplitz matrix of the spec
    same(shape(['toeplitz', 3], [[1, 2, 3], [1, 4, 0]], [5, 6]),
        [[1, 2, 3, 0, 0, 0], [4, 1, 2, 3, 0, 0], [0, 4, 1, 2, 3, 0], [0, 0, 4, 1, 2, 3], [0, 0, 0, 4, 1, 2]]);
    same(shape('circulant', [1, 2, 3], [3, 3]), [[1, 2, 3], [3, 1, 2], [2, 3, 1]]);
    same(shape('hankel', [[1, 2, 3], [3, 4, 5]], [3, 3]), [[1, 2, 3], [2, 3, 4], [3, 4, 5]]);
    same(shape('identity', [7], [2, 2]), [[7, 0], [0, 7]]);
    same(shape('zero', [0], [2, 3]), [[0, 0, 0], [0, 0, 0]]);
    same(dec({ _ArrayType_: 'double', _ArraySize_: [2, 3], _ArrayShape_: 'zero' }).tolist(), [[0, 0, 0], [0, 0, 0]]);
    same(shape('range', [0, 100], [101]).slice(0, 3), [0, 1, 2]);
    same(dec({ _ArrayType_: 'double', _ArraySize_: [5, 3], _ArrayShape_: 'range', _ArrayData_: [[0, 4], [10, 12]] }).map((x) => x.tolist()),
        [[0, 1, 2, 3, 4], [10, 11, 12]]);
    // complex: an extra leading dimension; Hermitian mirrors with the conjugate
    const h = dec({ _ArrayType_: 'double', _ArraySize_: [2, 2], _ArrayIsComplex_: true, _ArrayShape_: 'upperherm', _ArrayData_: [[1, 2, 3], [0, 5, 0]] });
    same(h.tolist(), [[{ re: 1, im: 0 }, { re: 2, im: 5 }], [{ re: 2, im: -5 }, { re: 3, im: 0 }]]);
    throws(() => shape('spiral', [1], [1, 1]), /unknown _ArrayShape_/);
});

test('compression: every built-in codec, shuffle, big-endian payloads', () => {
    const x = new jd.NDArray(Float64Array.from({ length: 1000 }, (_, k) => Math.sin(k) * 1e3), [10, 100]);
    for (const c of ['zlib', 'gzip', 'lz4', 'lz4hc', 'base64']) {
        for (const shuffle of [false, true, 4]) {
            const s = jd.stringify({ x }, { compression: c, shuffle });
            const e = JSON.parse(s).x;
            assert.strictEqual(e._ArrayZipType_, c);
            assert.strictEqual(e._ArrayShuffle_, shuffle === true ? 8 : shuffle || undefined);
            same(jd.parse(s).x.data, x.data);
        }
    }
    // the threshold
    same(Object.keys(JSON.parse(jd.stringify({ a: Float64Array.from([1, 2]) }, { compression: 'zlib', compressArraySize: 3 })).a).sort(), ['_ArrayData_', '_ArraySize_', '_ArrayType_']);
    // big-endian payloads
    const be = new Uint8Array([0x3f, 0xf0, 0, 0, 0, 0, 0, 0, 0x40, 0, 0, 0, 0, 0, 0, 0]);
    const z = dec({ _ArrayType_: 'double', _ArraySize_: [2], _ArrayZipType_: 'base64', _ArrayZipEndian_: 'big', _ArrayZipSize_: [1, 2], _ArrayZipData_: jd.bytesToBase64(be) });
    same(Array.from(z.data), [1, 2]);
    throws(() => dec({ _ArrayType_: 'double', _ArraySize_: [1], _ArrayZipType_: 'lzma', _ArrayZipSize_: [1, 1], _ArrayZipData_: 'AA==' }), /no codec/);
    throws(() => dec({ _ArrayType_: 'double', _ArraySize_: [1], _ArrayShuffle_: -8, _ArrayZipType_: 'zlib', _ArrayZipSize_: [1, 1], _ArrayZipData_: 'AA==' }), /bit-wise/);
});

test('a registered codec', () => {
    const calls = [];
    jd.registerCodec('reverse', { encode: (b) => { calls.push('e'); return b.slice().reverse(); }, decode: (b) => { calls.push('d'); return b.slice().reverse(); } });
    const v = rt({ a: Int16Array.from([1, -2, 300]) }, { compression: 'reverse' });
    same(Array.from(v.a.data), [1, -2, 300]);
    same(calls, ['e', 'd']);
    assert.ok(jd.codecNames().indexOf('reverse') >= 0);
});

test('lz4 blocks round trip', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (const n of [0, 1, 5, 12, 13, 64, 1000, 65536, 300000]) {
        for (const kind of ['random', 'runs', 'text']) {
            const b = new Uint8Array(n);
            for (let k = 0; k < n; k++) {
                b[k] = kind === 'random' ? rnd() * 256 : kind === 'runs' ? (k >> 7) & 3 : 'the quick brown fox '.charCodeAt(k % 20);
            }
            const z = jd.lz4Encode(b);
            same(jd.lz4Decode(z, n), b);
            same(jd.lz4Decode(z), b);
            if (kind !== 'random' && n > 1000) {
                assert.ok(z.length < n / 4, kind + ' ' + n + ' -> ' + z.length);
            }
        }
    }
    throws(() => jd.lz4Decode(Uint8Array.from([0x1f, 1, 0xff, 0xff])), /offset|truncated/);
});

test('labelac and slabelac: the streams jdai, zmat, jsonlab and pyjdata write; JData arrays', () => {
    // labelac: MATLAB's magic(6) > 18 in its memory order (the rows of its transpose)
    const m6 = [35, 3, 31, 8, 30, 4, 1, 32, 9, 28, 5, 36, 6, 7, 2, 33, 34, 29, 26, 21, 22, 17, 12, 13, 19, 23, 27, 10, 14, 18, 24, 25, 20, 15, 16, 11];
    const mask = Uint8Array.from(m6, (v) => (v > 18 ? 1 : 0));
    const lac = [1, 1, 6, 6, 36, 2, 0, 1, 1, 200, 255, 211, 93, 57, 173, 181, 220];
    same(Array.from(jd.labelacEncode(mask, 1, 6, 6)), lac);
    same(jd.labelacDecode(Uint8Array.from(lac)), mask);
    // slabelac: a 4 x 8 x 8 array with single-label blocks of 0 and of 1, a row of mixed blocks,
    // one element of 2
    const b = new Uint8Array(256);
    for (let z = 0; z < 4; z++) {
        for (let y = 0; y < 8; y++) {
            for (let x = 0; x < 8; x++) {
                b[(z * 8 + y) * 8 + x] = (x >= 4 && y >= 2 ? 1 : 0) + (z === 3 && x === 0 && y === 0 ? 2 : 0);
            }
        }
    }
    const slac = [2, 1, 8, 8, 128, 2, 3, 0, 1, 2, 2, 1, 170, 255, 174, 46, 18, 5, 192, 118, 133, 178];
    same(Array.from(jd.slabelacEncode(b, 1, 8, 8)), slac);
    same(jd.slabelacDecode(Uint8Array.from(slac)), b);
    same(jd.labelacDecode(Uint8Array.from(slac)), b);      // (labelac reads version 2)
    // round trips: element sizes, shapes that are not whole blocks, one value, empty
    const seg = new Uint16Array(23 * 30 * 37);
    for (let i = 0; i < seg.length; i++) {
        const x = i % 37, y = Math.floor(i / 37) % 30, z = Math.floor(i / (37 * 30));
        seg[i] = ((x - 20) ** 2 + (y - 16) ** 2 + (z - 12) ** 2 < 100 ? 300 : 0) + (x > 30 ? 7 : 0);
    }
    const sb = new Uint8Array(seg.buffer);
    for (const [enc, dec] of [[jd.labelacEncode, jd.labelacDecode], [jd.slabelacEncode, jd.slabelacDecode]]) {
        same(dec(enc(sb, 2, 37, 30)), sb);
        const wide = new Uint8Array(seg.length * 8);
        seg.forEach((v, i) => { wide[i * 8] = v & 255; wide[i * 8 + 1] = v >> 8; wide[i * 8 + 7] = v ? 0x80 : 0; });
        same(dec(enc(wide, 8, 37, 30)), wide);
        same(dec(enc(new Uint8Array(100).fill(9), 1, 100, 1)), new Uint8Array(100).fill(9));
        same(dec(enc(new Uint8Array(0), 1, 1, 1)), new Uint8Array(0));
        throws(() => dec(enc(sb, 2, 37, 30).subarray(0, 60)), /ends early|malformed/);
        throws(() => enc(sb, 3, 1, 1), /1, 2, 4 or 8/);
    }
    // (about as small: its extra rANS lanes, 4 bytes each, aside)
    assert.ok(jd.slabelacEncode(sb, 2, 37, 30).length < 1.1 * jd.labelacEncode(sb, 2, 37, 30).length + 64);
    // JData: the array's shape goes with its bytes, and no byte shuffle
    const a = new jd.NDArray(seg, [23, 30, 37], 'uint16');
    for (const c of ['labelac', 'slabelac']) {
        const e = JSON.parse(jd.stringify({ a }, { compression: c, shuffle: true })).a;
        assert.strictEqual(e._ArrayZipType_, c);
        assert.strictEqual(e._ArrayShuffle_, undefined);
        same(Array.from(jd.base64ToBytes(e._ArrayZipData_)), Array.from((c === 'labelac' ? jd.labelacEncode : jd.slabelacEncode)(sb, 2, 37, 30)));
        const r = jd.parse(jd.stringify({ a }, { compression: c }));
        same(r.a.shape, [23, 30, 37]);
        same(Array.from(r.a.data), Array.from(seg));
    }
});

test('chunks: 1-D, N-D row- and column-major, complex', () => {
    const shape = [5, 7];
    const vals = Float64Array.from({ length: 35 }, (_, k) => k + 0.5);
    const zip = (a) => jd.bytesToBase64(require('zlib').deflateSync(Buffer.from(a.buffer, a.byteOffset, a.byteLength)));
    // 1-D: slices of the flat array
    const oned = dec({ _ArrayType_: 'double', _ArraySize_: shape, _ArrayZipType_: 'zlib', _ArrayZipSize_: [1, 35], _ArrayChunks_: [10],
        _ArrayZipData_: [0, 10, 20, 30].map((s) => zip(vals.slice(s, s + 10))) });
    same(oned.data, vals);
    // 2-D tiles of 2x3, row-major grid, row-major tiles
    const tiles = (colmajor) => {
        const out = [];
        const gi = [0, 1, 2], gj = [0, 1, 2];
        const order = colmajor ? gj.flatMap((j) => gi.map((i) => [i, j])) : gi.flatMap((i) => gj.map((j) => [i, j]));
        for (const [ti, tj] of order) {
            const t = [];
            const ri = [], rj = [];
            for (let i = ti * 2; i < Math.min(5, ti * 2 + 2); i++) {
                ri.push(i);
            }
            for (let j = tj * 3; j < Math.min(7, tj * 3 + 3); j++) {
                rj.push(j);
            }
            if (colmajor) {
                for (const j of rj) {
                    for (const i of ri) {
                        t.push(colmajor === 'data' ? vals[i * 7 + j] : vals[i * 7 + j]);
                    }
                }
            } else {
                for (const i of ri) {
                    for (const j of rj) {
                        t.push(vals[i * 7 + j]);
                    }
                }
            }
            out.push(zip(Float64Array.from(t)));
        }
        return out;
    };
    const nd = dec({ _ArrayType_: 'double', _ArraySize_: shape, _ArrayZipType_: 'zlib', _ArrayZipSize_: [1, 35], _ArrayChunks_: [2, 3], _ArrayZipData_: tiles(false) });
    same(nd.data, vals);
    const col = dec({ _ArrayType_: 'double', _ArraySize_: shape, _ArrayOrder_: 'c', _ArrayZipType_: 'zlib', _ArrayZipSize_: [1, 35], _ArrayChunks_: [2, 3], _ArrayZipData_: tiles(true) });
    same(col.data, vals);
    throws(() => dec({ _ArrayType_: 'double', _ArraySize_: shape, _ArrayZipType_: 'zlib', _ArrayZipSize_: [1, 35], _ArrayChunks_: [2, 3], _ArrayZipData_: tiles(false).slice(1) }), /chunks/);
});

// ---- other constructs --------------------------------------------------------------------------

test('maps, tables, enumerations, byte streams', () => {
    const m = dec({ _MapData_: [['Andy', 21], ['William', 21], [120, 30], [2.9, 45]] });
    assert.ok(m instanceof Map);
    same(m.get(120), 30);
    same(m.get('Andy'), 21);
    same([...rt(new Map([[1, 'a'], [{ k: 1 }, [2]]])).values()], ['a', [2]]);
    const table = { _TableCols_: ['Name', 'Age', 'Degree', 'Height'], _TableRows_: [],
        _TableRecords_: [['Andy', 21, 'BS', 69.2], ['William', 21, 'MS', 71.0], ['Om', 22, 'BS', 67.1]] };
    same(dec(table), { Name: ['Andy', 'William', 'Om'], Age: [21, 21, 22], Degree: ['BS', 'MS', 'BS'], Height: [69.2, 71, 67.1] });
    same(dec(table, { table: 'records' })[1], { Name: 'William', Age: 21, Degree: 'MS', Height: 71 });
    same(dec({ _TableCols_: [{ DataName: 'a', DataType: 'uint8' }], _TableRecords_: [[1], [2]] }), { a: [1, 2] });
    same(Object.keys(dec({ '_TableData_(people)': table, other: 1 })), ['people', 'other']);
    same(dec([{ _TableData_: table }])[0].Age, [21, 21, 22]);
    same(dec({ gender: { _EnumKey_: ['M', 'F'], _EnumValue_: [1, 1, 2, 2, 2, 1] } }).gender, ['M', 'M', 'F', 'F', 'F', 'M']);
    same(dec({ _EnumKey_: ['a', 'b'], _EnumOrdered_: true, _EnumValue_: { _ArrayType_: 'uint8', _ArraySize_: [2, 2], _ArrayData_: [1, 2, 2, 1] } }), [['a', 'b'], ['b', 'a']]);
    const bs = dec({ _ByteStream_: 'SkRhdGEgc3BlY2lmaWNhdGlvbg==' });
    same(Buffer.from(bs).toString(), 'JData specification');
    const z = jd.bytesToBase64(require('zlib').deflateSync(Buffer.from('hello hello hello')));
    same(Buffer.from(dec({ _ByteStream_: { _DataInfo_: { MediaType: 'text/plain', Encoding: ['zlib', 'base64'] }, Data: z } })).toString(), 'hello hello hello');
    same(Array.from(rt(new Uint8Array([1, 2, 3]).buffer)), [1, 2, 3]);
});

test('output forms: ndarray, nested, typed, jdata, a function, numjs', () => {
    const x = { _ArrayType_: 'int16', _ArraySize_: [2, 2], _ArrayData_: [1, 2, 3, 4] };
    same(dec(x, { ndarray: 'nested' }), [[1, 2], [3, 4]]);
    same(dec(x, { ndarray: 'typed' }), new Int16Array([1, 2, 3, 4]));
    same(dec(x, { ndarray: 'jdata' }), { _ArrayType_: 'int16', _ArraySize_: [2, 2], _ArrayData_: new Int16Array([1, 2, 3, 4]) });
    same(dec(x, { ndarray: (d, s, t) => [t, s, d.length] }), ['int16', [2, 2], 4]);
    let nj = null;
    try {
        nj = require(path.join(__dirname, '..', 'node_modules', 'numjs'));
    } catch (e) {
        console.log('(numjs not installed: skipped)');
    }
    if (nj) {
        const a = dec(x, { nj });
        assert.ok(a instanceof nj.NdArray);
        same(a.shape, [2, 2]);
        same(a.tolist(), [[1, 2], [3, 4]]);
        assert.ok(a.selection.data instanceof Int16Array);
        // and written back
        same(rt({ a }, { compression: 'zlib' }).a.tolist(), [[1, 2], [3, 4]]);
        // the global nj (as in a web page): 'auto'
        global.nj = nj;
        assert.ok(dec(x) instanceof nj.NdArray);
        delete global.nj;
        // numjs has no 64-bit integers: an NDArray
        assert.ok(dec({ _ArrayType_: 'int64', _ArraySize_: [1], _ArrayData_: [1] }, { nj }) instanceof jd.NDArray);
    }
});

test('encoding JavaScript values', () => {
    const e = JSON.parse(jd.stringify({ t: new Float32Array([1.5]), i: BigInt(5), big: BigInt('18446744073709551615'), d: new Date(0), s: new Set([1, 2]), u: undefined }));
    same(e.t, { _ArrayType_: 'single', _ArraySize_: [1], _ArrayData_: [1.5] });
    same(e.i, 5);
    assert.strictEqual(e.big._ArrayType_, 'uint64');
    assert.strictEqual(e.big._ArrayZipType_, 'zlib');
    same(e.d, '1970-01-01T00:00:00.000Z');
    same(e.s, [1, 2]);
    assert.ok(!('u' in e));
    same(rt({ big: BigInt('18446744073709551615') }).big.data[0], BigInt('18446744073709551615'));
    // for BJData: typed arrays and numbers untouched
    const b = jd.encode({ t: new Float32Array([1]), n: NaN }, { target: 'bjdata' });
    assert.ok(b.t instanceof Float32Array);
    assert.ok(Number.isNaN(b.n));
    const z = jd.encode({ t: new Float32Array([1, 2]) }, { target: 'bjdata', compression: 'zlib' });
    assert.ok(z.t._ArrayZipData_ instanceof Uint8Array);
    // numjs-like and scijs-like arrays
    const sci = { data: Float64Array.from([1, 2, 3, 4, 5, 6]), shape: [2, 3], stride: [1, 2], offset: 0 };
    same(rt({ sci }).sci.tolist(), [[1, 3, 5], [2, 4, 6]]);
    const c = { a: 1 };
    c.c = c;
    throws(() => jd.stringify(c), /circular/);
});

test('the jda 0.x class', () => {
    const data = { integer: 1, shortarray: [1, 2, 3], object: [[[1], [2], [3]], null, false], special: [NaN, Infinity, -Infinity, [], {}],
        a_typedarray: new Uint8ClampedArray([9, 9, 9, 9]), a_buffer: new ArrayBuffer(4), a_biginteger: BigInt('9007199254740991'),
        a_bigintarray: BigUint64Array.from([BigInt('9007199254740991'), BigInt('347523475237452')]), a_map: new Map([[0 / 0, 'one'], [2, 'two'], ['k', 'three']]) };
    const jdc = new jd(data, { compression: 'zlib' });
    const text = jdc.encode().tojson();
    const back = new jd(JSON.parse(text)).decode().data;
    same(back.integer, 1);
    same(back.special.slice(0, 3).map(String), ['NaN', 'Infinity', '-Infinity']);
    same(Array.from(back.a_typedarray.data), [9, 9, 9, 9]);
    same(back.a_biginteger, 9007199254740991);
    same(Array.from(back.a_bigintarray.data), [BigInt('9007199254740991'), BigInt('347523475237452')]);
    same(back.a_map.get(2), 'two');
    assert.ok(back.a_buffer instanceof Uint8Array);
    // zip/unzip and base64 helpers
    const z = new jd({}, {}).zip(new Uint8Array([1, 2, 3]));
    same(Array.from(new jd({}, {}).unzip(z)), [1, 2, 3]);
    same(jd.base64ToBytes(' SkRh\ndGE= '), new Uint8Array([74, 68, 97, 116, 97]));
    same(jd.bytesToBase64(new Uint8Array([74, 68, 97, 116, 97])), 'SkRhdGE=');
    assert.strictEqual(typeof jd.default, 'function');
});

test('BJData (with bjd)', () => {
    let bjd;
    try {
        bjd = require(process.env.BJD ? path.resolve(process.env.BJD) : path.join(__dirname, '..', '..', 'js-bjdata', 'dist', 'bjdata.cjs'));
    } catch (e) {
        console.log('(bjd not found next to jsdata: skipped)');
        return;
    }
    const v = { a: new jd.NDArray(Float32Array.from([1, 2, 3, 4, 5, 6]), [2, 3]), z: new jd.NDArray(Float64Array.from([1]), [1], 'double', Float64Array.from([2])), n: NaN, m: new Map([[1, 2]]) };
    for (const c of [undefined, 'zlib', 'lz4']) {
        const b = jd.savebj(v, { bjd, compression: c });
        const r = jd.loadbj(b, { bjd });
        same(r.a.tolist(), [[1, 2, 3], [4, 5, 6]]);
        same(r.z.tolist(), [{ re: 1, im: 2 }]);
        assert.ok(Number.isNaN(r.n));
        same(r.m.get(1), 2);
    }
    // an uncompressed N-D array is a packed BJData array
    const b = jd.savebj({ a: v.a }, { bjd });
    same(Array.from(b.slice(0, 9)), Array.from(Buffer.from('{U\u0001a[$d#[')));
});

test('base64: line breaks, spaces, the URL alphabet; raw bytes in JSON', () => {
    const b = new Uint8Array(500).map((x, i) => (i * 37) & 255);
    const s = jd.bytesToBase64(b);
    same(s, Buffer.from(b).toString('base64'));
    same(Array.from(jd.base64ToBytes(s.replace(/(.{76})/g, '$1\r\n') + '\n')), Array.from(b));
    same(Array.from(jd.base64ToBytes(s.replace(/(.{5})/g, '$1 '))), Array.from(b));
    same(Array.from(jd.base64ToBytes(s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''))), Array.from(b));
    assert.throws(() => jd.base64ToBytes(s.slice(0, 9) + '!' + s.slice(9)), /invalid base64/);
    // base64: false in JSON: the compressed bytes as a list of numbers
    const t = jd.stringify({ x: new Float32Array([1, 2, 3]) }, { compression: 'zlib', base64: false });
    assert.ok(Array.isArray(JSON.parse(t).x._ArrayZipData_));
    same(Array.from(jd.parse(t).x.data), [1, 2, 3]);
});

// ---- async: zlibmt on threads ------------------------------------------------------------------

const pending = [];
function atest(name, f) {
    pending.push(() => f().then(() => { pass++; }, (e) => { fail++; console.log('FAIL ' + name + ': ' + (e && e.stack || e)); }));
}
const zlib = require('zlib');
const smooth = (n) => Float32Array.from({ length: n }, (x, i) => Math.round(1000 * Math.sin(i / 1000) * Math.cos(i / 77)) / 10);

atest('zlibmt: standard zlib streams, the same for any number of threads', async () => {
    const b = new Uint8Array(smooth(1.5e6).buffer);           // 6 MB: 16 blocks of 375 kB
    for (const level of [0, 1, 6, 9]) {
        const z = await jd.zlibmt.deflate(b, { level });
        assert.ok(Buffer.from(zlib.inflateSync(z)).equals(Buffer.from(b)));
        same(Buffer.from(await jd.zlibmt.deflate(b, { level, threads: 1 })).toString('hex'), Buffer.from(z).toString('hex'));
        same(Buffer.from(jd.stringify({ b }, { compression: 'zlib', level, zlibmt: true })), Buffer.from(await jd.stringifyAsync({ b }, { compression: 'zlib', level })));
        assert.ok(Buffer.from(await jd.zlibmt.inflate(z, { size: b.length })).equals(Buffer.from(b)));
        assert.ok(Buffer.from(await jd.zlibmt.inflate(z)).equals(Buffer.from(b)));
    }
    same(jd.zlibmt.zlibmtBlockSize(1000), 256 << 10);
    same(jd.zlibmt.zlibmtBlockSize(1 << 30), 4 << 20);
    same(jd.adler32(b), zlib.inflateSync(zlib.deflateSync(b)) && Buffer.from(zlib.deflateSync(b)).readUInt32BE(zlib.deflateSync(b).length - 4));
});

atest('zlibmt: any zlib stream inflates, marks by chance or not', async () => {
    // stored blocks (level 0) full of 00 00 FF FF; a stream with sync flushes and back-references
    // across them; a plain stream; a corrupt one
    const marks = new Uint8Array(8 << 20);
    for (let k = 0; k < marks.length; k += 4) {
        marks.set([0, 0, 255, 255], k);
        if (k % 4096 === 0) marks[k + 2] = k & 255;
    }
    for (const level of [0, 1]) {
        const z = zlib.deflateSync(marks, { level });
        assert.ok(Buffer.from(await jd.zlibmt.inflate(z, { size: marks.length })).equals(Buffer.from(marks)));
    }
    const d = zlib.createDeflate({ level: 6 });
    const parts = [];
    d.on('data', (c) => parts.push(c));
    const b = new Uint8Array(smooth(2e6).buffer);
    for (let k = 0; k < b.length; k += 500000) {
        d.write(b.subarray(k, k + 500000));
        d.flush(zlib.constants.Z_SYNC_FLUSH);
    }
    await new Promise((r) => d.end(r));
    await new Promise((r) => setImmediate(r));
    const zs = Buffer.concat(parts);
    assert.ok(Buffer.from(await jd.zlibmt.inflate(zs, { size: b.length })).equals(Buffer.from(b)));
    assert.ok(Buffer.from(await jd.zlibmt.inflate(zlib.deflateSync(b))).equals(Buffer.from(b)));
    const bad = Buffer.from(await jd.zlibmt.deflate(b));
    bad[bad.length >> 1] ^= 0x55;
    await assert.rejects(() => jd.zlibmt.inflate(bad, { size: b.length }));
});

atest('decodeAsync, encodeAsync, parseAsync, stringifyAsync, BJData', async () => {
    const v = smooth(1e6), m = new Int32Array(1000 * 600).map((x, i) => (i * 7) % 1000);
    const big = BigInt64Array.from({ length: 100000 }, (x, i) => BigInt(i) * 3000000000n);
    const value = { v, m: new jd.NDArray(m, [1000, 600], 'int32'), small: new Float64Array([1, 2, 3]), big, again: v, s: 'text', n: [NaN, 1] };
    for (const compression of ['zlib', 'gzip', 'lz4']) {
        for (const shuffle of [false, true]) {
            const o = { compression, shuffle };
            const t = await jd.stringifyAsync(value, o);
            for (const r of [jd.parse(t), await jd.parseAsync(t), await jd.parseAsync(jd.stringify(value, o))]) {
                same(Array.from(r.v.data), Array.from(v));
                same(Array.from(r.again.data), Array.from(v));
                same(r.m.shape, [1000, 600]);
                same(Array.from(r.m.data), Array.from(m));
                same(Array.from(r.small.data), [1, 2, 3]);
                same(r.big.data[99999], 99999n * 3000000000n);
                same(r.s, 'text');
                same(r.n.map(String), ['NaN', '1']);
            }
            same(JSON.stringify(await jd.encodeAsync(value, o)), JSON.stringify(jd.encode(value, Object.assign({ zlibmt: true }, o))));
        }
    }
    // a value changed while its payload is compressed: the payload is of the value as it was
    const w = smooth(1e6), p = jd.stringifyAsync({ w }, { compression: 'zlib' });
    w.fill(0);
    same(jd.parse(await p).w.data[1000], smooth(1001)[1000]);
    // chunks, base64: false, and a registered zlib codec (used as it is, on this thread)
    const chunked = { _ArrayType_: 'single', _ArraySize_: [2000000], _ArrayChunks_: [1000000], _ArrayZipType_: 'zlib',
        _ArrayZipData_: [0, 1].map((k) => zlib.deflateSync(new Uint8Array(v.buffer, k * 2000000, 2000000)).toString('base64')) };
    chunked._ArrayZipData_ = chunked._ArrayZipData_.concat(chunked._ArrayZipData_);
    same((await jd.decodeAsync(chunked)).data[1999999], v[999999]);
    const raw = await jd.stringifyAsync({ v }, { compression: 'zlib', base64: false });
    same(Array.from((await jd.parseAsync(raw, { base64: false })).v.data), Array.from(v));
    let calls = 0;
    const mine = { decode: (b) => { calls++; return new Uint8Array(zlib.inflateSync(b)); }, encode: (b) => { calls++; return new Uint8Array(zlib.deflateSync(b)); } };
    same(Array.from((await jd.parseAsync(await jd.stringifyAsync({ v }, { compression: 'zlib', codecs: { zlib: mine } }), { codecs: { zlib: mine } })).v.data), Array.from(v));
    same(calls, 2);
    let bjd;
    try {
        bjd = require(process.env.BJD ? path.resolve(process.env.BJD) : path.join(__dirname, '..', '..', 'js-bjdata', 'dist', 'bjdata.cjs'));
    } catch (e) {
        return;
    }
    const b = await jd.savebjAsync(value, { bjd, compression: 'zlib' });
    same(Buffer.from(b), Buffer.from(jd.savebj(value, { bjd, compression: 'zlib', zlibmt: true })));
    const r = await jd.loadbjAsync(b, { bjd });
    same(Array.from(r.v.data), Array.from(v));
    same(Array.from(jd.loadbj(b, { bjd }).m.data), Array.from(m));
});

// ---- several codecs (_ArrayZipType_ a list), identity, the base64 codec ------------------------------

test('several codecs: applied from the last to the first, Base64 once in JSON', () => {
    const v = Float64Array.from([1, 2, 3, 4, 5, 6]);
    for (const c of [['base64', 'zlib'], ['zlib', 'base64'], ['zlib', 'zlib'], ['identity', 'lz4']]) {
        const s = jd.stringify({ v }, { compression: c, compressArraySize: 0 });
        same(JSON.parse(s).v._ArrayZipType_, c);
        same(Array.from(jd.parse(s).v.data || jd.parse(s).v), Array.from(v));
    }
    const s = jd.stringify({ v }, { compression: ['base64', 'zlib'], compressArraySize: 0 });
    assert.ok(JSON.parse(s).v._ArrayZipData_.startsWith('eJ'));      // zlib's header, in Base64
    throws(() => jd.stringify({ v: new jd.NDArray(Uint8Array.from([1, 2, 3]), [3], 'uint8') }, { compression: ['labelac', 'zlib'], compressArraySize: 0 }), /first codec applied/);
});

test('identity and base64: the same JSON text, a twice-encoded base64 payload read too', () => {
    const v = Float64Array.from([1, 2]);
    const a = JSON.parse(jd.stringify({ v }, { compression: 'identity', compressArraySize: 0 })).v._ArrayZipData_;
    const b = JSON.parse(jd.stringify({ v }, { compression: 'base64', compressArraySize: 0 })).v._ArrayZipData_;
    same(a, 'AAAAAAAA8D8AAAAAAAAAQA==');
    same(b, a);
    const twice = { _ArrayType_: 'double', _ArraySize_: [2], _ArrayZipType_: 'base64', _ArrayZipSize_: [1, 2], _ArrayZipData_: 'QUFBQUFBQUE4RDhBQUFBQUFBQUFRQT09' };
    same(list(dec(twice)), [1, 2]);
});

test('exact integers beyond 2^53 and chunk-extension tiles', () => {
    same(Array.from(jd.parse('{"_ArrayType_":"uint64","_ArraySize_":[2],"_ArrayData_":[18446744073709551615,1]}').data), [18446744073709551615n, 1n]);
    const t = jd.parse('{"_ArrayType_":"double","_ArraySize_":[2,4],"_ArrayZipType_":"zlib","_ArrayZipSize_":[1,8],"_ArrayChunks_":[1,2],"_ArrayZipData_":[5,null,[1,2],"_NaN_"]}');
    same(Array.from(t.data).map((x) => (isNaN(x) ? 'nan' : x)), [5, 5, 0, 0, 1, 2, 'nan', 'nan']);
});

test('chunked writing: flat chunks, N-D tiles, complex tiles, auto', () => {
    const d = new Float64Array(120).map((_, p) => p + 0.5);
    const a = new jd.NDArray(d, [6, 5, 4], 'double');
    for (const chunks of [[2, 3], [7], [2, 2, 2], [100]]) {
        for (const compression of ['zlib', 'identity', ['base64', 'zlib']]) {
            const s = jd.stringify({ a }, { compression, compressArraySize: 0, chunks });
            assert.ok(Array.isArray(JSON.parse(s).a._ArrayZipData_));
            same(Array.from(jd.parse(s).a.data), Array.from(d));
        }
    }
    same(JSON.parse(jd.stringify({ a }, { compression: 'zlib', compressArraySize: 0, chunks: [2, 3] })).a._ArrayChunks_, [2, 3, 4]);
    const re = new Float64Array(24).map((_, p) => p), im = new Float64Array(24).map((_, p) => 2 * p);
    const c = jd.parse(jd.stringify({ c: new jd.NDArray(re, [2, 3, 4], 'double', im) }, { compression: 'zlib', compressArraySize: 0, chunks: [2, 2] })).c;
    same(Array.from(c.data), Array.from(re));
    same(Array.from(c.imag), Array.from(im));
    same(jd.autoChunks([1024, 1024], 4), [256, 256]);
    same(jd.autoChunks([100, 100], 8), []);
});

(async () => {
    for (const f of pending) {
        await f();
    }
    console.log((fail ? 'FAILED: ' : 'OK: ') + pass + ' passed, ' + fail + ' failed');
    process.exit(fail ? 1 : 0);
})();
