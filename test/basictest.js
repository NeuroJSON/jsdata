// node test/basictest.js: the example of the README
const jd = require('..');

const data = { integer: 1, shortarray: [1, 2, 3], object: [[[1], [2], [3]], null, false] };
data.special = [NaN, Infinity, -Infinity, [], {}];
data.a_typedarray = new Uint8ClampedArray([9, 9, 9, 9]);
data.a_ndarray = new jd.NDArray(Int32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8]), [3, 3]);
data.a_buffer = new ArrayBuffer(16);
data.a_biginteger = BigInt('9007199254740993');
data.a_map = new Map([[0 / 0, 'one'], [2, 'two'], ['k', 'three']]);

const text = jd.stringify(data, { compression: 'zlib' }, 2);     // JSON text with JData annotations
console.log(text);
console.log(jd.parse(text));                                     // and back
