function gen_jdata(d)
% gen_jdata(dir): jsonlab writes JData cases for jda (jsonlab must be on the path):
% <case>.json (savejson), <case>.bjd (savebj), and truth.json, truth_chunks.json (every array's
% size and row-major values), for jsonlab_check.js
if ~exist(d, 'dir')
    mkdir(d);
end
rand('seed', 1);
c = struct();
c.dbl = reshape(1:12, 3, 4) / 4;
c.sgl = single(reshape(1:24, 2, 3, 4)) - 0.5;
c.i8 = int8([-128 0 127; 1 2 3]);
c.u16 = uint16(reshape(1:20, 4, 5) * 3000);
c.i32 = int32([-2147483648 7; 5 2147483647]);
c.u64 = uint64([18446744073709551615 1 2]);
c.i64 = int64([-9223372036854775807 0 5; 1 2 3]);
c.lgc = logical([1 0 1; 0 1 1]);
c.cpx = [1+2i, 3-4i, 5; 6i, -7, 8+0.5i];
c.cpxs = single([1+2i; 3-4i]);
c.spr = sparse([1 0 0 2; 0 0 3 0; 4 0 0 0]);
c.sprc = sparse([1+1i 0; 0 2-3i]);
c.sprrow = sparse([0 5 0 0 6]);
c.sprcol = sparse([0; 7; 0; 8]);
c.special = [1 NaN Inf -Inf 0];
c.col = [1; 2; 3];
c.scalar = pi;
c.big = reshape(sin(1:3000), 30, 100);
names = fieldnames(c);
truth = struct();
for k = 1:numel(names)
    v = full(c.(names{k}));
    r = permute(v, ndims(v):-1:1);
    t = struct('size', size(v), 'class', class(c.(names{k})), 're', double(real(r(:).')));
    if (~isreal(v))
        t.im = double(imag(r(:).'));
    end
    truth.(names{k}) = t;
end
% the special matrices of jdataencode (UseArrayShape, FormatVersion 4)
s = struct();
s.diag = diag([1 2 3 4]);
s.upper = triu(magic(5));
s.lower = tril(magic(5));
s.symm = magic(4) + magic(4)';
s.band = triu(tril(reshape(1:36, 6, 6), 2), -1);
s.toeplitz = toeplitz([1 2 3 0 0], [1 4 5 6 0 0]);
s.identity = 7 * eye(4);
s.zero = zeros(3, 4);
s.range = linspace(0, 10, 11);
s.lband = tril(triu(magic(6), -2));
sn = fieldnames(s);
for k = 1:numel(sn)
    v = s.(sn{k});
    r = permute(v, ndims(v):-1:1);
    truth.(['shape_' sn{k}]) = struct('size', size(v), 'class', class(v), 're', double(r(:).'));
end
savejson('', truth, 'FileName', fullfile(d, 'truth.json'), 'FloatFormat', '%.17g');
zips = {'', 'zlib', 'gzip', 'lz4', 'lz4hc', 'lzma'};
for z = 1:numel(zips)
    opt = {'FloatFormat', '%.17g'};
    tag = 'plain';
    if ~isempty(zips{z})
        opt = [opt, {'Compression', zips{z}, 'CompressArraySize', 0}];
        tag = zips{z};
    end
    savejson('', c, 'FileName', fullfile(d, ['arrays_' tag '.json']), opt{:});
    savebj('', c, 'FileName', fullfile(d, ['arrays_' tag '.bjd']), opt{:});
end
for z = {'', 'zlib'}
    opt = {'UseArrayShape', 1, 'FormatVersion', 4, 'Base64', 1};
    tag = 'plain';
    if ~isempty(z{1})
        opt = [opt, {'Compression', z{1}, 'CompressArraySize', 0}];
        tag = z{1};
    end
    enc = jdataencode(s, opt{:});
    savejson('', enc, 'FileName', fullfile(d, ['shapes_' tag '.json']), 'FloatFormat', '%.17g');
end
% chunks: 1-D, N-D tiles, complex, column-major
ch = struct('a', reshape(1:60, 6, 10) / 3, 'b', single(reshape(1:120, 4, 5, 6)), 'z', reshape(1:20, 4, 5) + 1i * reshape(20:-1:1, 4, 5));
r = struct();
for f = fieldnames(ch)'
    v = ch.(f{1});
    rr = permute(v, ndims(v):-1:1);
    r.(f{1}) = struct('size', size(v), 'class', class(v), 're', double(real(rr(:).')));
    if ~isreal(v)
        r.(f{1}).im = double(imag(rr(:).'));
    end
end
savejson('', r, 'FileName', fullfile(d, 'truth_chunks.json'), 'FloatFormat', '%.17g');
cks = {7, [2 3], 'auto'};
for k = 1:numel(cks)
    enc = jdataencode(ch, 'Compression', 'zlib', 'CompressArraySize', 0, 'FormatVersion', 4, 'ArrayChunks', cks{k}, 'Base64', 1);
    savejson('', enc, 'FileName', fullfile(d, sprintf('chunks_%d.json', k)), 'FloatFormat', '%.17g');
end
fprintf('done\n');
end
