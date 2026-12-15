"""Read immutable Git objects; never checkout, import or execute target files."""
import io
import os
import re
import subprocess
import threading
import time
import tokenize
from collections import OrderedDict
from pathlib import Path, PurePosixPath

from .analyzer import analyze

EXCLUDED = {'.git', '.conda', '.venv', 'venv', 'node_modules', '__pycache__', 'tests', 'test', 'docs', 'build', 'dist'}
JAVA_EXCLUDED = {'target', '.gradle', 'out'}
SOURCE_SUFFIXES = {'.py': 'python', '.java': 'java'}


def analyze_sources(sources, language):
    if language == 'java':
        from .java_analyzer import analyze_java
        return analyze_java(sources)
    return analyze(sources)


class Repository:
    def __init__(self, path, scope='', language='python'):
        root = Path(path).expanduser().resolve()
        if not root.is_dir():
            raise ValueError('项目路径不存在或不是目录。')
        self.root = root
        actual = Path(self.git('rev-parse', '--show-toplevel').decode('utf-8').strip()).resolve()
        if actual != root:
            raise ValueError('请输入 Git 仓库根目录；源码子目录请填写在单独输入框。')
        scope = scope.replace('\\', '/').strip('/')
        if '..' in PurePosixPath(scope).parts or ':' in scope or scope.startswith('-'):
            raise ValueError('源码范围必须是仓库内部的相对子目录。')
        self.scope = scope
        if language not in ('auto', 'python', 'java'):
            raise ValueError('请选择自动检测、Python 或 Java。')
        self.language = language
        self.cache = OrderedDict()
        self.lock = threading.Lock()

    def git(self, *args, input=None):
        try:
            git = os.environ.get('DIMSCOPE_GIT', 'git')
            # Do not let Git inherit the desktop service's lifetime pipe on Windows.
            result = subprocess.run([git, '-C', str(self.root), *args], input=input,
                                    stdin=subprocess.DEVNULL if input is None else None, stdout=subprocess.PIPE,
                                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
                                    stderr=subprocess.PIPE, timeout=45,
                                    env={**os.environ, 'GIT_NO_LAZY_FETCH': '1', 'GIT_NO_REPLACE_OBJECTS': '1'})
        except (FileNotFoundError, subprocess.TimeoutExpired) as exc:
            raise ValueError(f'Git 不可用或操作超时：{exc}') from exc
        if result.returncode:
            raise ValueError(result.stderr.decode('utf-8', errors='replace').strip()[:600])
        return result.stdout

    def resolve(self, revision):
        if not isinstance(revision, str) or not re.fullmatch(r'[a-fA-F0-9]{7,64}|HEAD', revision):
            raise ValueError('请选择有效提交 SHA。')
        return self.git('rev-parse', '--verify', f'{revision}^{{commit}}').decode().strip()

    def commits(self):
        raw = self.git('log', '--all', 'HEAD', '--topo-order', '--max-count=300', '--format=%H%x1f%P%x1f%aI%x1f%s%x1f%D').decode('utf-8', errors='replace')
        commits = []
        for line in raw.splitlines():
            fields = line.split('\x1f')
            if len(fields) == 5:
                sha, parents, date, subject, refs = fields
                commits.append({'sha': sha, 'parents': parents.split(), 'date': date, 'subject': subject, 'refs': refs})
        return {'name': self.root.name, 'path': str(self.root), 'scope': self.scope, 'head': self.resolve('HEAD'), 'commits': commits, 'limit': 300}

    def current(self):
        sha = self.resolve('HEAD')
        self.select_language(sha)
        fields = self.git('show', '-s', '--format=%H%x1f%P%x1f%aI%x1f%s%x1f%D', sha).decode('utf-8', errors='replace').strip().split('\x1f')
        commit = {'sha': sha, 'parents': fields[1].split(), 'date': fields[2], 'subject': fields[3], 'refs': fields[4] if len(fields) > 4 else ''}
        return {'name': self.root.name, 'path': str(self.root), 'scope': self.scope,
                'language': self.language, 'head': sha, 'commits': [commit], 'limit': 1, 'versions': []}

    def blobs(self, sha):
        for entry in self.git('ls-tree', '-r', '-z', sha).split(b'\0'):
            if not entry:
                continue
            metadata, raw_path = entry.split(b'\t', 1)
            mode, kind, oid = metadata.split()
            if kind == b'blob' and mode != b'120000':
                yield raw_path.decode('utf-8', errors='replace'), oid

    def language_at(self, path):
        parts = PurePosixPath(path).parts
        language = SOURCE_SUFFIXES.get(PurePosixPath(path).suffix)
        if not language or (self.scope and not path.startswith(self.scope + '/')):
            return None
        excluded = EXCLUDED | JAVA_EXCLUDED if language == 'java' else EXCLUDED
        scope_parts = PurePosixPath(self.scope).parts if self.scope else ()
        for index, part in enumerate(parts):
            if part in excluded and not (language == 'java' and part in {'test', 'tests'} and index < len(scope_parts)):
                return None
        return language

    def select_language(self, sha):
        if self.language != 'auto':
            return
        found = {lang for path, _ in self.blobs(sha) if (lang := self.language_at(path))}
        if len(found) > 1:
            raise ValueError('当前源码范围同时包含 Python 和 Java。请选择要分析的语言，或缩小源码目录。')
        self.language = next(iter(found), 'python')

    def decode_source(self, content):
        encoding = tokenize.detect_encoding(io.BytesIO(content).readline)[0] if self.language == 'python' else 'utf-8-sig'
        return content.decode(encoding)

    def history_refs(self, head):
        refs = {}
        raw = self.git('for-each-ref', '--format=%(refname)%09%(objectname)%09%(objecttype)%09%(*objectname)%09%(*objecttype)',
                       'refs/heads', 'refs/remotes', 'refs/tags').decode('utf-8', errors='replace')
        for line in raw.splitlines():
            ref, sha, kind, peeled, peeled_kind = line.split('\t')
            if kind == 'tag' and peeled_kind != 'commit':
                try:
                    sha = self.resolve(sha)
                    kind = 'commit'
                except ValueError:
                    continue
            elif peeled_kind == 'commit':
                sha, kind = peeled, peeled_kind
            if kind == 'commit':
                refs.setdefault(sha, []).append(ref.split('/', 2)[-1])
        refs.setdefault(head, []).insert(0, 'HEAD')
        return refs

    def history_page(self, refs, offset, limit):
        if offset < 0 or not 1 <= limit <= 200:
            raise ValueError('提交分页参数无效。')
        roots = ('\n'.join(refs) + '\n').encode()
        raw = self.git('log', '--stdin', '--topo-order', '--no-show-signature', '--no-notes',
                       f'--skip={offset}', f'--max-count={limit+1}',
                       '--format=%H%x00%P%x00%cI%x00%s', input=roots).decode('utf-8', errors='replace')
        commits = []
        for line in raw.split('\n'):
            if line:
                sha, parents, date, subject = line.split('\0', 3)
                commits.append({'sha': sha, 'parents': parents.split(), 'date': date,
                                'subject': subject, 'refs': ', '.join(refs.get(sha, []))})
        return {'commits': commits[:limit], 'nextOffset': offset+limit if len(commits) > limit else None,
                'shallow': self.git('rev-parse', '--is-shallow-repository').strip() == b'true'}

    def history_sha(self, revision, refs):
        sha = self.resolve(revision)
        if sha not in refs:
            roots = ('\n'.join('^' + root for root in refs) + '\n').encode()
            if self.git('rev-list', '--stdin', '-1', sha, input=roots).strip():
                raise ValueError('提交不在当前提交树中，请刷新或重新打开项目。')
        return sha

    def check_scope(self, sha):
        if self.scope:
            try:
                kind = self.git('cat-file', '-t', f'{sha}:{self.scope}').strip()
            except ValueError:
                kind = None
            if kind != b'tree':
                raise ValueError(f'提交 {sha[:10]} 中不存在源码目录 {self.scope}。请选择其他提交或调整源码目录。')

    def blob_sizes(self, requests):
        if not requests:
            return []
        rows = self.git('cat-file', '--batch-check=%(objectsize)', input=requests).splitlines()
        if len(rows) != requests.count(b'\n') or any(not value.isdigit() for value in rows):
            raise ValueError('本地仓库缺少该提交的源码对象。请在 Git 中补齐仓库对象后重试。')
        return [int(value) for value in rows]

    def graph(self, revision):
        sha = self.resolve(revision)
        with self.lock:
            self.select_language(sha)
            if sha in self.cache:
                self.cache.move_to_end(sha)
                return self.cache[sha]
            start = time.perf_counter()
            blobs = [(path, oid) for path, oid in self.blobs(sha) if self.language_at(path) == self.language]
            if len(blobs) > 1500:
                raise ValueError('Demo 最多分析 1500 个源文件，请缩小源码子目录。')
            # Check object sizes before fetching contents to bound memory use.
            requests = b'\n'.join(oid for _, oid in blobs) + (b'\n' if blobs else b'')
            sizes = self.blob_sizes(requests)
            if any(size > 2_000_000 for size in sizes) or sum(sizes) > 25_000_000:
                raise ValueError('源码超过 Demo 大小限制：单文件 2 MB、总计 25 MB。')
            raw = self.git('cat-file', '--batch', input=requests) if blobs else b''
            stream, sources, diagnostics = io.BytesIO(raw), {}, []
            for path, _ in blobs:
                header = stream.readline().split()
                size = int(header[2])
                content = stream.read(size)
                stream.read(1)
                try:
                    sources[path] = self.decode_source(content)
                except (SyntaxError, UnicodeError, LookupError) as exc:
                    diagnostics.append({'kind': 'encoding', 'path': path, 'line': 1, 'message': str(exc)})
            graph = analyze_sources(sources, self.language)
            graph['diagnostics'].extend(diagnostics)
            graph.update({'commit': sha, 'repository': str(self.root), 'scope': self.scope,
                          'language': self.language, 'analysisMs': round((time.perf_counter() - start) * 1000, 1)})
            self.cache[sha] = graph
            if len(self.cache) > 16:
                self.cache.popitem(last=False)
            return graph
