function check_jsonlab(d)
% check_jsonlab(dir): jsonlab reads the files gen_for_jsonlab.js wrote with jda (loadjson,
% loadbj) and compares every array with truth.json
truth = loadjson(fullfile(d, 'truth.json'));
files = [dir(fullfile(d, '*.json')); dir(fullfile(d, '*.bjd'))];
nbad = 0;
for f = 1:numel(files)
    name = files(f).name;
    if strcmp(name, 'truth.json')
        continue
    end
    try
        if ~isempty(regexp(name, '\.bjd$', 'once'))
            v = loadbj(fullfile(d, name));
        else
            v = loadjson(fullfile(d, name));
        end
    catch err
        fprintf('FAIL %s: %s\n', name, err.message);
        nbad = nbad + 1;
        continue
    end
    msg = {};
    for k = fieldnames(truth)'
        t = truth.(k{1});
        x = full(v.(k{1}));
        r = permute(x, ndims(x):-1:1);
        sz = size(x);
        tsz = double(t.size(:)');
        if ~isequal(reshape(sz(sz ~= 1), 1, []), reshape(tsz(tsz ~= 1), 1, []))
            msg{end + 1} = sprintf('%s: size %s ~= %s', k{1}, mat2str(sz), mat2str(tsz));
            continue
        end
        re = double(real(r(:).'));
        tre = double(t.re(:).');
        if ~isequaln(re, tre)
            msg{end + 1} = sprintf('%s: values differ (%s ...)', k{1}, mat2str(re(1:min(4, end))));
        elseif isfield(t, 'im') && ~isequaln(double(imag(r(:).')), double(t.im(:).'))
            msg{end + 1} = sprintf('%s: imaginary parts differ', k{1});
        elseif ~isfield(t, 'im') && ~isreal(x)
            msg{end + 1} = sprintf('%s: complex', k{1});
        end
    end
    if isempty(msg)
        fprintf('ok   %s\n', name);
    else
        nbad = nbad + 1;
        fprintf('FAIL %s: %s\n', name, strjoin(msg, '; '));
    end
end
fprintf('%d files failed\n', nbad);
