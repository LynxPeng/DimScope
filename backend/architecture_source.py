"""Immutable Git snapshot and bounded, read-only tools for architecture analysis."""
import ast
import hashlib
import io
import json
from .analyzer import module_name, expression
from .repository import analyze_sources

README_FILES = {'readme', 'readme.md', 'readme.rst'}
BUILD_FILES = {
    'python': {'pyproject.toml', 'setup.cfg'},
    'java': {'pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'},
}


class Snapshot:
    @classmethod
    def from_repository(cls, repo, revision='HEAD', *, paths=None, include_context=True, allow_empty=False):
        sha = repo.resolve(revision)
        repo.select_language(sha)
        selected = []
        context_files = README_FILES | BUILD_FILES[repo.language]
        for path, oid in repo.blobs(sha):
            source = (repo.language_at(path) == repo.language
                      and (paths is None or path in paths))
            context = (include_context and '/' not in path and path.lower() in context_files
                       and (paths is None or path in paths or not allow_empty))
            if source or context:
                selected.append((path, oid, source))
        if sum(source for _, _, source in selected) > 1500:
            raise ValueError('最多分析 1500 个源文件，请缩小源码目录。')
        requests = b'\n'.join(oid for _, oid, _ in selected) + (b'\n' if selected else b'')
        sizes = repo.blob_sizes(requests)
        if any(size > 2_000_000 for size in sizes) or sum(sizes) > 25_000_000:
            raise ValueError('源码超过大小限制：单文件 2 MB、总计 25 MB。')
        stream = io.BytesIO(repo.git('cat-file', '--batch', input=requests) if selected else b'')
        sources, context = {}, {}
        for path, _, source in selected:
            size = int(stream.readline().split()[2])
            content = stream.read(size); stream.read(1)
            try:
                decoded = repo.decode_source(content) if source else content.decode('utf-8-sig')
            except (UnicodeError, SyntaxError, LookupError) as exc:
                if source:
                    raise ValueError(f'{path} 无法解码，无法生成完整架构方案。') from exc
                continue
            (sources if source else context)[path] = decoded
        return cls.from_sources(sources, repository=str(repo.root), scope=repo.scope, commit=sha,
                                context=context, allow_empty=allow_empty, language=repo.language)

    @classmethod
    def from_sources(cls, sources, repository='test-project', scope='', commit='test', context=None,
                     allow_empty=False, language='python'):
        self = cls()
        self.language = language
        self.repository, self.scope, self.commit = repository, scope, commit
        self.sources = dict(sorted(sources.items()))
        self.files = {**(context or {}), **self.sources}
        self.graph = analyze_sources(self.sources, language)
        self.graph.update(repository=repository, scope=scope, commit=commit, language=language, analysisMs=0)
        blocking = [d for d in self.graph['diagnostics'] if d['kind'] in ('syntax', 'encoding', 'duplicate')]
        if blocking:
            raise ValueError('源码无法完整解析：' + '; '.join(f"{d['path']}:{d['line']}" for d in blocking))
        if not self.sources and not allow_empty:
            raise ValueError('当前源码目录没有可分析的源文件。')
        self.modules, self.symbols = {}, {}
        if language == 'java':
            self._index_java()
        else:
            self._index_python()
        self.fingerprint = hashlib.sha256(json.dumps(self.files, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        version = 'architecture-v1' if language == 'python' else 'architecture-java-v1'
        self.input_id = hashlib.sha256(json.dumps([repository, scope, commit, self.fingerprint, version]).encode()).hexdigest()
        return self

    def _index_java(self):
        for package, paths in self.graph['moduleSourcePaths'].items():
            self.modules[package] = {'id': package, 'path': paths[0], 'paths': paths,
                                     'kind': 'Java package', 'classes': [], 'functions': []}
        bases = {}
        for edge in self.graph['edges']:
            if edge['kind'] in ('inherits', 'implements'):
                bases.setdefault(edge['source'], []).append({'kind': edge['kind'], 'type': edge['target']})
        for node in self.graph['nodes']:
            symbol = {'id': node['id'], 'name': node['qualname'], 'path': node['path'],
                      'start_line': node['line'], 'end_line': node['endLine'], 'kind': node['declaration'],
                      'docstring': node['docstring'][:500], 'bases': bases.get(node['id'], []),
                      'fields': [{k: a[k] for k in ('name', 'type', 'line')} for a in node['attributes']],
                      'methods': [{k: m[k] for k in ('name', 'signature', 'line')} for m in node['methods']]}
            self.symbols[node['id']] = symbol
            self.modules[node['module']]['classes'].append(symbol)

    def _index_python(self):
        for path, source in self.sources.items():
            tree = ast.parse(source)
            module = module_name(path)
            if module in self.modules:
                raise ValueError(f'重复模块标识：{module}，请缩小源码范围。')
            info = {'id': module, 'path': path, 'line_count': max(1, len(source.splitlines())),
                    'docstring': (ast.get_docstring(tree) or '')[:1200], 'classes': [], 'functions': [],
                    'imports': [expression(n)[:500] for n in tree.body if isinstance(n, (ast.Import, ast.ImportFrom))]}

            def collect(body, prefix=''):
                for node in body:
                    if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                        ident = '.'.join(filter(None, [module, prefix + node.name]))
                        symbol = {'id': ident, 'name': node.name, 'path': path, 'start_line': node.lineno,
                                  'end_line': node.end_lineno, 'docstring': (ast.get_docstring(node) or '')[:500]}
                        if isinstance(node, ast.ClassDef):
                            symbol['bases'] = [expression(base) for base in node.bases]
                            symbol['methods'] = [{'name': n.name, 'signature': expression(n.args)[:500], 'line': n.lineno}
                                                 for n in node.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]
                            info['classes'].append(symbol)
                            collect(node.body, prefix + node.name + '.')
                        else:
                            symbol['signature'] = f'{node.name}({expression(node.args)})'[:800]
                            if not prefix:
                                info['functions'].append(symbol)
                        self.symbols[ident] = symbol
                    elif isinstance(node, (ast.If, ast.Try)):
                        collect(node.body, prefix); collect(node.orelse, prefix)
            collect(tree.body)
            self.modules[module] = info
    def summary(self):
        return {'commit': self.commit, 'language': self.language, 'module_ids': list(self.modules), 'modules': list(self.modules.values()),
                'relationships': [{k: edge[k] for k in ('source', 'target', 'kind')} for edge in self.graph['edges']],
                'diagnostics': self.graph['diagnostics'],
                'context_files': [p for p in self.files if p not in self.sources]}

    def _read(self, path, start, end):
        if not isinstance(path, str) or path not in self.files:
            raise ValueError('只允许读取本次提交中已索引的项目文本文件。')
        lines = self.files[path].splitlines() or ['']
        if type(start) is not int or type(end) is not int or not 1 <= start <= end or start > len(lines):
            raise ValueError('行号必须为文件内的正整数范围。')
        stop = min(end, start + 119, len(lines))
        content = '\n'.join(lines[start-1:stop]) + '\n'
        return {'path': path, 'start_line': start, 'end_line': stop, 'total_lines': len(lines),
                'content': content[:12000], 'truncated': stop < end or len(content) > 12000}

    def call_tool(self, name, args):
        if not isinstance(args, dict):
            raise ValueError('工具参数必须是对象。')
        if name == 'get_module_details':
            ident = args.get('module_id')
            if not isinstance(ident, str) or ident not in self.modules:
                raise ValueError('模块 ID 不存在。')
            return self.modules[ident]
        if name == 'read_file':
            return self._read(args.get('path'), args.get('start_line', 1), args.get('end_line', 120))
        if name == 'read_symbols':
            ids = args.get('symbol_ids')
            if not isinstance(ids, list) or not 1 <= len(ids) <= 8 or any(not isinstance(i, str) or i not in self.symbols for i in ids):
                raise ValueError('一次读取 1–8 个已知符号。')
            return [self._read(self.symbols[i]['path'], self.symbols[i]['start_line'], self.symbols[i]['end_line']) for i in ids]
        if name == 'search_project':
            query = args.get('query')
            if not isinstance(query, str) or not query.strip() or len(query) > 200:
                raise ValueError('搜索词须为 1–200 个字符。')
            scope = args.get('path', '')
            if not isinstance(scope, str) or (scope and scope not in self.files):
                raise ValueError('搜索范围必须是已知文件。')
            matches = []
            for path, text in self.files.items():
                if scope and path != scope:
                    continue
                for number, line in enumerate(text.splitlines(), 1):
                    if query.casefold() in line.casefold():
                        matches.append({'path': path, 'line': number, 'text': line[:500]})
                        if len(matches) == 30:
                            return {'matches': matches, 'truncated': True}
            return {'matches': matches, 'truncated': False}
        raise ValueError('未知工具。')
