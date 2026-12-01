// jda 1.x: the sources are in src/, the builds in dist/ (npm run build). This file keeps
// require('./jdata.js') working for code that loads jda 0.x by its path.
module.exports = require('./dist/jdata.cjs');
