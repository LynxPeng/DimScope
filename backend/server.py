"""Small localhost-only API and static file server for the built frontend."""
import argparse
import json
import mimetypes
import re
import sqlite3
import threading
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from .repository import Repository
from .project_session import ProjectSession
from .architecture_store import ArchitectureStore
from .architecture_jobs import ArchitectureJobs
from .history_store import HistoryStore
from .model_config import ModelConfig

ROOT = Path(__file__).resolve().parent.parent
SAMPLE = ROOT / 'samples' / 'tinydb'


def create_server(port=8765, repository=None, scope='', database=None, model_config=None, model_factory=None,
                  language='auto', *, sample_path=SAMPLE, desktop_token=None):
    repositories = {}
    lock = threading.Lock()
    config = model_config or ModelConfig.load()
    store = ArchitectureStore(database or ROOT / 'data' / 'architecture.db')
    history = HistoryStore(store)
    jobs = ArchitectureJobs(store, config, model_factory)

    def get_session(ident):
        with lock:
            session = repositories.get(ident)
        if session is None:
            raise ValueError('项目会话不存在，请重新打开项目。')
        return session

    def open_project(data):
        if not isinstance(data, dict) or not isinstance(data.get('path'), str) or not isinstance(data.get('scope', ''), str):
            raise ValueError('项目路径和源码范围必须是字符串。')
        repo = Repository(data['path'], data.get('scope', ''), data.get('language', 'auto'))
        info = repo.current()
        session = ProjectSession(repo, info['head'], history, jobs)
        ident = uuid.uuid4().hex
        with lock:
            if len(repositories) >= 8:
                repositories.pop(next(iter(repositories)))
            repositories[ident] = session
        return dict(info, id=ident)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def respond(self, status, payload):
            raw = json.dumps(payload, ensure_ascii=False).encode('utf-8')
            try:
                self.send_response(status)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(raw)))
                self.send_header('Cache-Control', 'no-store')
                self.send_header('X-Content-Type-Options', 'nosniff')
                self.end_headers()
                self.wfile.write(raw)
            except ConnectionError:
                # Switching commits cancels the prior fetch. The peer is gone;
                # do not try to write an error response to the same socket.
                self.close_connection = True

        def trusted_request(self):
            if desktop_token and self.headers.get('X-DimScope-Desktop') != desktop_token:
                self.respond(403, {'error': '请从 DimScope 桌面应用发起请求。'})
                return False
            port_ = self.server.server_port
            hosts = {f'127.0.0.1:{port_}', f'localhost:{port_}'}
            origins = {f'http://{host}' for host in hosts} | {'http://127.0.0.1:5173', 'http://localhost:5173'}
            if self.headers.get('Host') not in hosts or (self.headers.get('Origin') and self.headers['Origin'] not in origins):
                self.respond(403, {'error': '只接受本机界面的请求。'})
                return False
            if self.headers.get('Sec-Fetch-Site') == 'cross-site':
                self.respond(403, {'error': '不接受跨站请求。'})
                return False
            return True

        def not_found(self):
            self.respond(404, {'error': '接口不存在。'})

        def static_file(self, path):
            dist = (ROOT / 'dist').resolve()
            target = (dist / (unquote(path).lstrip('/') if path != '/' else 'index.html')).resolve()
            if not target.is_relative_to(dist) or not target.is_file():
                return self.respond(404, {'error': '页面不存在，请先运行 npm run build。'})
            raw = target.read_bytes()
            mime = mimetypes.guess_type(str(target))[0] or 'application/octet-stream'
            self.send_response(200)
            self.send_header('Content-Type', 'text/javascript' if target.suffix == '.js' else mime)
            self.send_header('Content-Length', str(len(raw)))
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.end_headers()
            self.wfile.write(raw)

        def read_api(self, path, query):
            if path == '/api/config':
                return self.respond(200, {'samplePath': str(sample_path), 'sampleAvailable': sample_path.is_dir(),
                                          'initialPath': repository or str(sample_path),
                                          'initialScope': scope if repository else 'tinydb',
                                          'initialLanguage': language if repository else 'python',
                                          'versions': [], 'model': config.public()})
            architecture = path.startswith('/api/architecture/')
            if not architecture and path not in ('/api/graph', '/api/history', '/api/city-timeline'):
                return self.not_found()
            params = {key: values[0] for key, values in query.items()}
            session = get_session(params.get('repo', ''))
            historical = query.get('history') == ['1']
            if architecture and historical:
                session.ensure_baseline()
            sha = params.get('sha', session.head)
            if path == '/api/graph':
                result = session.graph(sha)
            elif path == '/api/history':
                result = session.commits(int(params.get('offset', 0)), int(params.get('limit', 60)),
                                         query.get('refresh') == ['1'])
            elif path == '/api/city-timeline':
                result = session.timeline(int(params.get('sample', 0)))
            elif path == '/api/architecture/current':
                result = session.current(historical, sha)
            elif path == '/api/architecture/source':
                result = session.source(historical, params.get('plan', ''), params.get('sha', ''),
                                        params.get('path', ''), int(params.get('line', 1)))
            elif match := re.fullmatch(r'/api/architecture/jobs/([a-f0-9]{32})', path):
                result = session.job(historical, match[1])
            else:
                return self.not_found()
            self.respond(200, result)

        def write_api(self):
            if self.path != '/api/open' and not self.path.startswith('/api/architecture/'):
                return self.not_found()
            length = int(self.headers.get('Content-Length', 0))
            if length <= 0 or length > 8192:
                raise ValueError('请求内容为空或过大。')
            data = json.loads(self.rfile.read(length))
            if self.path == '/api/open':
                return self.respond(200, open_project(data))
            if not isinstance(data, dict) or not isinstance(data.get('repo'), str):
                raise ValueError('缺少项目会话。')
            session = get_session(data['repo'])
            historical = data.get('history') is True or 'mode' in data
            if historical:
                session.ensure_baseline()
            if self.path == '/api/architecture/analyze':
                return self.respond(202, session.analyze(historical, data))
            match = re.fullmatch(r'/api/architecture/plans/([a-f0-9]{32})/(apply|discard)', self.path)
            if not match:
                return self.not_found()
            self.respond(200, session.update_plan(historical, *match.groups()))

        def dispatch(self):
            if not self.trusted_request():
                return
            try:
                if self.command == 'POST':
                    return self.write_api()
                url = urlsplit(self.path)
                if url.path.startswith('/api/'):
                    return self.read_api(url.path, parse_qs(url.query))
                self.static_file(url.path)
            except ConnectionError:
                self.close_connection = True
            except sqlite3.Error:
                message = ('数据库读写失败，方案未应用。请检查 data 目录。' if self.command == 'POST'
                           else '数据库读写失败，请检查 data 目录权限或磁盘空间。')
                self.respond(500, {'error': message})
            except (ValueError, OSError, RecursionError) as exc:
                self.respond(400, {'error': str(exc)})

        do_GET = do_POST = dispatch

    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.daemon_threads = True
    return server


def main():
    parser = argparse.ArgumentParser(description='DimScope local diagram and repository service')
    parser.add_argument('--repo', help='Git 仓库根目录；默认 TinyDB 样例')
    parser.add_argument('--scope', default='', help='仓库内源码子目录，例如 src 或 tinydb')
    parser.add_argument('--language', choices=('auto', 'python', 'java'), default='auto', help='源码语言')
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--database', help='架构结果 SQLite 路径；默认 data/architecture.db')
    parser.add_argument('--open', action='store_true', help='打开浏览器')
    args = parser.parse_args()
    if not (ROOT / 'dist' / 'index.html').exists():
        parser.error('请先在项目根目录运行 npm install 和 npm run build。')
    server = create_server(args.port, args.repo, args.scope, database=args.database, language=args.language)
    url = f'http://127.0.0.1:{server.server_port}'
    print(f'DimScope: {url}', flush=True)
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
