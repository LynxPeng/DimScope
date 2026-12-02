"""Read immutable Git objects; never checkout, import or execute target files."""
import io
import re
import subprocess
import threading
import time
import tokenize
from collections import OrderedDict
from pathlib import Path, PurePosixPath

from .analyzer import analyze

EXCLUDED = {'.git', '.conda', '.venv', 'venv', 'node_modules', '__pycache__', 'tests', 'test', 'docs', 'build', 'dist'}


class Repository:
    def __init__(self, path, scope=''):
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
        self.cache = OrderedDict()
        self.lock = threading.Lock()

    def git(self, *args, input=None):
        try:
            result = subprocess.run(['git', '-C', str(self.root), *args], input=input, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=45)
        except (FileNotFoundError, subprocess.TimeoutExpired) as exc:
            raise ValueError(f'Git 不可用或操作超时：{exc}') from exc
        if result.returncode:
            raise ValueError(result.stderr.decode('utf-8', errors='replace').strip()[:600])
        return result.stdout

    def resolve(self, revision):
        if not re.fullmatch(r'[a-fA-F0-9]{7,40}|HEAD', revision):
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
        fields = self.git('show', '-s', '--format=%H%x1f%P%x1f%aI%x1f%s%x1f%D', sha).decode('utf-8', errors='replace').strip().split('\x1f')
        commit = {'sha': sha, 'parents': fields[1].split(), 'date': fields[2], 'subject': fields[3], 'refs': fields[4] if len(fields) > 4 else ''}
        return {'name': self.root.name, 'path': str(self.root), 'scope': self.scope, 'head': sha, 'commits': [commit], 'limit': 1, 'versions': []}

    def graph(self, revision):
        sha = self.resolve(revision)
        with self.lock:
            if sha in self.cache:
                self.cache.move_to_end(sha)
                return self.cache[sha]
            start = time.perf_counter()
            listing = self.git('ls-tree', '-r', '-z', sha).split(b'\0')
            blobs = []
            for entry in listing:
                if not entry:
                    continue
                metadata, raw_path = entry.split(b'\t', 1)
                mode, kind, oid = metadata.split()
                path = raw_path.decode('utf-8', errors='replace')
                if kind != b'blob' or mode == b'120000' or not path.endswith('.py'):
                    continue
                if self.scope and not path.startswith(self.scope + '/'):
                    continue
                if any(part in EXCLUDED for part in PurePosixPath(path).parts):
                    continue
                blobs.append((path, oid))
            if len(blobs) > 1500:
                raise ValueError('Demo 最多分析 1500 个 Python 文件，请缩小源码子目录。')
            # Check object sizes before fetching contents to bound memory use.
            requests = b'\n'.join(oid for _, oid in blobs) + (b'\n' if blobs else b'')
            sizes = self.git('cat-file', '--batch-check=%(objectsize)', input=requests).splitlines() if blobs else []
            if any(int(size) > 2_000_000 for size in sizes) or sum(map(int, sizes)) > 25_000_000:
                raise ValueError('源码超过 Demo 大小限制：单文件 2 MB、总计 25 MB。')
            raw = self.git('cat-file', '--batch', input=requests) if blobs else b''
            stream, sources, diagnostics = io.BytesIO(raw), {}, []
            for path, _ in blobs:
                header = stream.readline().split()
                size = int(header[2])
                content = stream.read(size)
                stream.read(1)
                try:
                    encoding, _ = tokenize.detect_encoding(io.BytesIO(content).readline)
                    sources[path] = content.decode(encoding)
                except (SyntaxError, UnicodeError, LookupError) as exc:
                    diagnostics.append({'kind': 'encoding', 'path': path, 'line': 1, 'message': str(exc)})
            graph = analyze(sources)
            graph['diagnostics'].extend(diagnostics)
            graph.update({'commit': sha, 'repository': str(self.root), 'scope': self.scope, 'analysisMs': round((time.perf_counter() - start) * 1000, 1)})
            self.cache[sha] = graph
            if len(self.cache) > 16:
                self.cache.popitem(last=False)
            return graph
