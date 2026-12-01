// node jsonlab_check.js <dir> [bjd module]: decodes the JSON and BJData files that jsonlab
// (gen_jdata.m) wrote with jda, and compares every array with jsonlab's ground truth (truth.json)
'use strict';
const fs = require('fs');
const path = require('path');
const jd = require('../../dist/jdata.cjs');
const bjd = require(path.resolve(process.argv[3] || path.join(__dirname, '../../../js-bjdata/dist/bjdata.cjs')));

const dir = process.argv[2];
const truth = Object.assign(jd.parse(fs.readFileSync(path.join(dir, 'truth.json'), 'utf8')),
    jd.parse(fs.readFileSync(path.join(dir, 'truth_chunks.json'), 'utf8')));

/** shape, real and imaginary parts (row-major) of a decoded value */
function dense(v) {
    if (v instanceof jd.SparseArray) {
        v = v.toDense();
    }
    if (v instanceof jd.NDArray) {
        return { shape: v.shape, re: Array.from(v.data, Number), im: v.imag ? Array.from(v.imag, Number) : null };
    }
    if (ArrayBuffer.isView(v)) {
        return { shape: [v.length], re: Array.from(v, Number), im: null };
    }
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') {
        return { shape: [1], re: [Number(v)], im: null };
    }
    if (Array.isArray(v)) {
        const a = jd.NDArray.from(v.map ? v : v);
        return { shape: a.shape, re: Array.from(a.data, Number), im: null };
    }
    throw new Error('not an array: ' + Object.prototype.toString.call(v));
}

const squeeze = (s) => Array.from(s).map(Number).filter((d) => d !== 1);
const same = (a, b) => a.length === b.length && a.every((x, k) => x === b[k] || (Number.isNaN(x) && Number.isNaN(b[k])));

// jsonlab's bugs (2026-12-01): its reading of its own files differs from the specification
const KNOWN = {
    'shapes_plain.json:band': 'jsonlab stores band matrices by row index (super-diagonals rear-padded, rows min(N,M) long), the spec by column (LAPACK)',
    'shapes_plain.json:toeplitz': 'the same (jsonlab writes this Toeplitz matrix as a band)',
    'shapes_plain.json:lband': 'the same, for lowerband',
    'shapes_zlib.json:band': 'as shapes_plain.json', 'shapes_zlib.json:toeplitz': 'as shapes_plain.json', 'shapes_zlib.json:lband': 'as shapes_plain.json',
    'arrays_plain.bjd:u64': 'jsonlab savebj writes uint64 arrays as int64 ([$L), saturating values from 2^63'
};
let bad = 0, ok = 0, skip = 0, known = 0;
for (const f of fs.readdirSync(dir).filter((x) => /^(arrays|shapes|chunks)_.*\.(json|bjd)$/.test(x)).sort()) {
    let doc;
    try {
        doc = f.endsWith('.bjd') ? jd.loadbj(fs.readFileSync(path.join(dir, f)), { bjd }) : jd.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch (e) {
        if (/no codec/.test(e.message)) {
            skip++;
            console.log('SKIP ' + f + ': ' + e.message.slice(0, 60));
            continue;
        }
        bad++;
        console.log('FAIL ' + f + ': ' + e.message);
        continue;
    }
    const prefix = f.startsWith('shapes') ? 'shape_' : '';
    const fails = [];
    for (const k of Object.keys(doc)) {
        const t = truth[prefix + k];
        if (!t) {
            continue;
        }
        try {
            const d = dense(doc[k]);
            const arr = (x) => (typeof x === 'number' ? [x] : Array.from(x.data || x, Number));
            const ts = arr(t.size);
            const tre = arr(t.re);
            const tim = t.im !== undefined ? arr(t.im) : null;
            if (!same(squeeze(d.shape), squeeze(ts))) {
                fails.push(k + ': shape [' + d.shape + '] != [' + ts + ']');
            } else if (!same(d.re, tre)) {
                const i = d.re.findIndex((x, j) => !(x === tre[j] || (Number.isNaN(x) && Number.isNaN(tre[j]))));
                fails.push(k + ': re[' + i + '] ' + d.re[i] + ' != ' + tre[i]);
            } else if ((tim || d.im) && !(tim && d.im && same(d.im, tim))) {
                fails.push(k + ': imaginary parts differ ' + (d.im ? d.im.slice(0, 4) : d.im) + ' vs ' + (tim ? tim.slice(0, 4) : tim));
            }
        } catch (e) {
            fails.push(k + ': ' + e.message);
        }
    }
    for (let i = fails.length - 1; i >= 0; i--) {
        const why = KNOWN[f + ':' + fails[i].split(':')[0]];
        if (why) {
            console.log('KNOWN ' + f + ' ' + fails[i].split(':')[0] + ': ' + why);
            fails.splice(i, 1);
            known++;
        }
    }
    if (fails.length) {
        bad++;
        console.log('FAIL ' + f + ': ' + fails.join('; '));
    } else {
        ok++;
        console.log('ok   ' + f + ' (' + Object.keys(doc).length + ' arrays)');
    }
}
console.log(ok + ' files ok, ' + bad + ' failed, ' + skip + ' skipped, ' + known + ' known jsonlab bugs');
process.exit(bad ? 1 : 0);
