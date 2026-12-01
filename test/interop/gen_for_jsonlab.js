// node gen_for_jsonlab.js <dir>: jda writes <dir>/js/<case>.json and .bjd, and truth.json (each
// array's shape and row-major values), for check_jsonlab.m
'use strict';
const fs = require('fs');
const path = require('path');
const jd = require('../../dist/jdata.cjs');
const bjd = require(path.resolve(process.argv[3] || path.join(__dirname, '../../../js-bjdata/dist/bjdata.cjs')));
const dir = path.join(process.argv[2], 'js');
fs.mkdirSync(dir, { recursive: true });

const seq = (n, f) => Array.from({ length: n }, (_, k) => f(k));
const cases = {
    f64: new jd.NDArray(Float64Array.from(seq(12, (k) => k / 4)), [3, 4]),
    f32: new jd.NDArray(Float32Array.from(seq(24, (k) => k - 0.5)), [2, 3, 4]),
    i8: new jd.NDArray(Int8Array.from([-128, 0, 127, 1, 2, 3]), [2, 3]),
    u16: new jd.NDArray(Uint16Array.from(seq(20, (k) => k * 3000)), [4, 5]),
    i32: new jd.NDArray(Int32Array.from([-2147483648, 7, 5, 2147483647]), [2, 2]),
    i64: new jd.NDArray(BigInt64Array.from([BigInt(-5), BigInt(0), BigInt(7)]), [1, 3]),
    vec: Float64Array.from([1.5, -2.5, 3]),
    cpx: new jd.NDArray(Float64Array.from([1, 3, 5, 0, -7, 8]), [2, 3], 'double', Float64Array.from([2, -4, 0, 6, 0, 0.5])),
    spr: new jd.SparseArray([3, 4], [Int32Array.from([0, 1, 2, 0]), Int32Array.from([0, 2, 0, 3])], Float64Array.from([1, 3, 4, 2]), 'double'),
    special: Float64Array.from([1, NaN, Infinity, -Infinity, 0]),
    scalar: Math.PI,
    big: new jd.NDArray(Float64Array.from(seq(3000, (k) => Math.sin(k + 1))), [30, 100])
};
const truth = {};
for (const [k, v] of Object.entries(cases)) {
    const a = v instanceof jd.SparseArray ? v.toDense() : v instanceof jd.NDArray ? v : ArrayBuffer.isView(v) ? new jd.NDArray(v) : new jd.NDArray(Float64Array.from([v]));
    truth[k] = { size: a.shape, re: Array.from(a.data, Number) };
    if (a.imag) {
        truth[k].im = Array.from(a.imag, Number);
    }
}
fs.writeFileSync(path.join(dir, 'truth.json'), jd.stringify(truth));
for (const z of [undefined, 'zlib', 'gzip', 'lz4']) {
    for (const sh of z ? [false, true] : [false]) {
        const tag = (z || 'plain') + (sh ? '_shuffle' : '');
        fs.writeFileSync(path.join(dir, tag + '.json'), jd.stringify(cases, { compression: z, shuffle: sh }));
        fs.writeFileSync(path.join(dir, tag + '.bjd'), jd.savebj(cases, { compression: z, shuffle: sh, bjd }));
    }
}
console.log('wrote ' + Object.keys(cases).length + ' arrays per file to ' + dir);
