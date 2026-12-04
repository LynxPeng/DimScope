"""Evolution-city timeline: per-commit class metrics and change events, read from Git objects."""
from pathlib import Path

MAX_COMMITS = 300
METRIC_INDEX = {'m': 0, 'a': 1, 'loc': 2}


def pick_commits(repo, sample, head):
    raw = repo.git('log', '--reverse', '--topo-order', f'--max-count={MAX_COMMITS}',
                   '--format=%H%x1f%aI%x1f%aN%x1f%s', head)
    commits = []
    for line in raw.decode('utf-8', errors='replace').splitlines():
        fields = line.split('\x1f')
        if len(fields) == 4:
            commits.append({'sha': fields[0], 'date': fields[1], 'author': fields[2], 'subject': fields[3]})
    if sample and len(commits) > sample:
        idx = sorted({round(i * (len(commits) - 1) / (sample - 1)) for i in range(sample)})
        commits = [commits[i] for i in idx]
    return commits


def changed_files(repo, prev, cur):
    if not prev:
        return set(), 0
    raw = repo.git('diff', '--numstat', prev, cur).decode('utf-8', errors='replace')
    paths, churn = set(), 0
    for line in raw.splitlines():
        fields = line.split('\t')
        if len(fields) < 3:
            continue
        if fields[0].isdigit():
            churn += int(fields[0]) + int(fields[1])
        path = fields[2]
        if '=>' in path:
            if '{' in path:
                pre, rest = path.split('{', 1)
                mid, post = rest.split('}', 1)
                path = pre + mid.split('=>')[-1].strip() + post
            else:
                path = path.split('=>')[-1].strip()
        paths.add(path.replace('//', '/'))
    return paths, churn


def build_timeline(repo, sample=0, *, head='HEAD'):
    if sample != 0 and not 2 <= sample <= 120:
        raise ValueError('采样帧数必须为 0（全量）或 2 到 120。')
    head = repo.resolve(head)
    commits = pick_commits(repo, sample, head)
    if not commits:
        raise ValueError('当前仓库没有可分析的提交。')
    timeline, registry = [], {}
    prev_sha, prev_classes = None, {}
    for idx, commit in enumerate(commits):
        graph = repo.graph(commit['sha'])
        classes = {}
        for node in graph['nodes']:
            classes[node['id']] = {
                'name': node['name'], 'pkg': node['module'], 'kind': node.get('declaration') or 'class',
                'file': node['path'], 'm': len(node['methods']), 'a': len(node['attributes']),
                'loc': max(1, node['endLine'] - node['line'] + 1),
            }
        files, churn = changed_files(repo, prev_sha, commit['sha'])
        added = sorted(set(classes) - set(prev_classes))
        removed = sorted(set(prev_classes) - set(classes))
        modified = sorted(i for i in set(classes) & set(prev_classes)
                          if classes[i] != prev_classes[i] or classes[i]['file'] in files)
        if idx == 0:
            added, modified = sorted(classes), []
        timeline.append({
            'classes': {i: [v['m'], v['a'], v['loc']] for i, v in classes.items()},
            'edges': [[e['source'], e['target'], e['kind']] for e in graph['edges']],
            'added': added, 'removed': removed, 'modified': modified, 'churn': churn,
        })
        for ident, value in classes.items():
            entry = registry.setdefault(ident, {'name': value['name'], 'pkg': value['pkg'], 'kind': value['kind'],
                                                'file': value['file'], 'first': idx, 'last': idx, 'touches': 0,
                                                'maxM': 0, 'maxA': 0, 'maxLoc': 0})
            entry.update(name=value['name'], pkg=value['pkg'], kind=value['kind'], file=value['file'], last=idx)
            entry['maxM'] = max(entry['maxM'], value['m'])
            entry['maxA'] = max(entry['maxA'], value['a'])
            entry['maxLoc'] = max(entry['maxLoc'], value['loc'])
        for ident in added + modified:
            registry[ident]['touches'] += 1
        prev_sha, prev_classes = commit['sha'], classes
    packages = sorted({entry['pkg'] for entry in registry.values()})
    prefix = []
    if packages:
        for parts in zip(*(p.split('.') for p in packages)):
            if len(set(parts)) == 1:
                prefix.append(parts[0])
            else:
                break
    return {
        'meta': {'repo': Path(repo.root).name, 'language': repo.language,
                 'commitCount': len(commits), 'sampled': bool(sample and len(commits) >= sample),
                 'totalCommits': int(repo.git('rev-list', '--count', head).decode().strip()),
                 'pkgPrefix': '.'.join(prefix), 'classCount': len(registry)},
        'commits': commits, 'timeline': timeline, 'registry': registry,
    }
