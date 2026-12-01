// node build.js: dist/jdata.mjs (ES module), dist/jdata.cjs (CommonJS; require('jda') is the jdata
// class), dist/jdata.js and dist/jdata.min.js (a browser script defining the global jdata),
// dist/types (TypeScript); pako is built into each (Node.js uses its own zlib when it can)
const esbuild = require('esbuild');
const { execSync } = require('child_process');

execSync('npx tsc -p .', { stdio: 'inherit' });
const version = require('./package.json').version;
const banner = { js: '/* jda ' + version + ' | JData for JavaScript | BSD-3-Clause | https://github.com/NeuroJSON/jsdata */' };
const common = { entryPoints: ['src/index.ts'], bundle: true, target: 'es2018', logLevel: 'warning', banner, external: ['zlib', 'bjd'], logOverride: { 'empty-import-meta': 'silent' } };
Promise.all([
    esbuild.build({ ...common, format: 'esm', outfile: 'dist/jdata.mjs', supported: { 'import-meta': true } }),
    esbuild.build({ ...common, format: 'cjs', platform: 'node', outfile: 'dist/jdata.cjs',
        footer: { js: 'module.exports = Object.assign(module.exports.default, module.exports);' } }),
    esbuild.build({ ...common, format: 'iife', globalName: 'jdata', outfile: 'dist/jdata.js',
        footer: { js: 'jdata = Object.assign(jdata.default, jdata);' } }),
    esbuild.build({ ...common, format: 'iife', globalName: 'jdata', outfile: 'dist/jdata.min.js', minify: true,
        footer: { js: 'jdata=Object.assign(jdata.default,jdata);' } }),
]).catch(() => process.exit(1));
