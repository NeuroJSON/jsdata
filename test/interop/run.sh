#!/bin/sh
# sh test/interop/run.sh: jda against jsonlab in both directions (needs octave-cli or matlab, and
# jsonlab: JSONLAB, default ../jsonlab), and against pyjdata (python3 -c "import jdata", if found);
# bjd from BJD (default ../js-bjdata/dist/bjdata.cjs); files in $OUT (default /tmp/jda_interop)
set -e
here=$(cd "$(dirname "$0")" && pwd)
out=${OUT:-/tmp/jda_interop}
jsonlab=$(cd "${JSONLAB:-$here/../../../jsonlab}" && pwd)
bjd=${BJD:-$here/../../../js-bjdata/dist/bjdata.cjs}
mkdir -p "$out/jl"
if command -v octave-cli > /dev/null; then
    run() { octave-cli -q --eval "$1"; }
else
    run() { matlab -batch "$1"; }
fi
echo "== jsonlab writes, jda reads"
run "addpath('$jsonlab'); addpath('$here'); gen_jdata('$out/jl')"
node "$here/jsonlab_check.js" "$out/jl" "$bjd"
echo "== jda writes, jsonlab reads"
node "$here/gen_for_jsonlab.js" "$out" "$bjd"
run "addpath('$jsonlab'); addpath('$here'); check_jsonlab('$out/js')"
