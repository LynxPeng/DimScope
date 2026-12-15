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
from .city_timeline import build_timeline
from .architecture_source import Snapshot
from .architecture_models import validate_plan
from .architecture_store import ArchitectureStore
from .architecture_jobs import ArchitectureJobs
from .history_store import HistoryStore, baseline_plan, project_key
from .history_analysis import HistoryAnalysis
from .model_config import ModelConfig

ROOT = Path(__file__).resolve().parent.parent
SAMPLE = ROOT / 'samples' / 'tinydb'
DEMO_VERSIONS = [
    {'label': 'v4.0.0', 'sha': 'a01de8fee6a6c6b4174fcb0e54d6a5e656541e55'},
    {'label': 'v4.8.2', 'sha': '10644a0e07ad180c5b756aba272ee6b0dbd12df8'},
]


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

    def get_snapshot(session):
        with session['lock']:
            if session['snapshot'] is None:
                session['snapshot'] = Snapshot.from_repository(session['repo'], session['sha'])
            return session['snapshot']

    def ensure_baseline(session):
        project = session['project']
        if history.active(project):
            return
        head = session['repo'].graph(session['sha'])
        legacy = None
        if store.has_applied_snapshot(str(session['repo'].root), session['repo'].scope, session['sha']):
            legacy = store.current(get_snapshot(session).input_id)['applied']
        history.initialize(project, head, legacy)
        history.project_graph(project, head)

    def selected_sha(session, revision):
        if revision in ('HEAD', session['sha']):
            return session['sha']
        sha = session['repo'].history_sha(revision, session['refs'])
        session['repo'].check_scope(sha)
        return sha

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

        def history_architecture(self, path, params, session):
            project = session['project']
            ensure_baseline(session)
            if path == '/api/architecture/current':
                sha = selected_sha(session, params.get('sha', [session['sha']])[0])
                run, draft = history.current(project)
                active = history.active(project)
                if draft:
                    manifest = history.manifest(draft['run_id'])
                    draft = {**draft, 'mode': manifest['mode'], 'anchor': manifest['anchor']}
                raw = session['repo'].graph(sha)
                self.respond(200, {'commit': sha, 'input_id': active['id'],
                                  'baselineId': active['id'],
                                  'module_ids': sorted(raw['modulePaths']),
                                  'applied': baseline_plan(active) if active['plan_id'] else None,
                                  'draft': draft, 'run': jobs.get_run(run) if run else None,
                                  'model': config.public()})
            elif path == '/api/architecture/source':
                active = history.active(project)
                ident = params.get('plan', [''])[0]
                if ident == (active['plan_id'] or active['id']):
                    payload = active['payload']
                else:
                    payload = store.get_history_plan(ident, project)['payload']
                sha = params.get('sha', [''])[0]
                file = params.get('path', [''])[0]
                line = int(params.get('line', ['1'])[0])
                if not any((e.get('sha'), e['path'], e['start_line']) == (sha, file, line)
                           for a in payload['assignments'] for e in a['evidence']):
                    raise ValueError('未找到该方案的源码依据。')
                snapshot = Snapshot.from_repository(session['repo'], sha, paths={file}, allow_empty=True)
                self.respond(200, {**snapshot.call_tool('read_file', {'path': file, 'start_line': max(1, line-3),
                                                                     'end_line': line+25}), 'sha': sha})
            elif re.fullmatch(r'/api/architecture/jobs/[a-f0-9]{32}', path):
                ident = path.rsplit('/', 1)[1]
                if not history.owns_run(ident, project):
                    raise ValueError('任务不属于当前项目。')
                self.respond(200, jobs.get_run(ident))
            else:
                self.respond(404, {'error': '接口不存在。'})

        def history_action(self, data, session):
            project, repo = session['project'], session['repo']
            ensure_baseline(session)
            if self.path == '/api/architecture/analyze':
                sha = selected_sha(session, data.get('sha', session['sha']))
                graph = history.project_graph(project, repo.graph(sha))
                active = history.active(project)
                if active['id'] != graph['baselineId']:
                    raise ValueError('分层基准已变化，请重试分析。')
                context = HistoryAnalysis.start(repo, project, active, graph, history.symbols(project), data.get('mode'))
                self.respond(202, jobs.start(context))
                return
            match = re.fullmatch(r'/api/architecture/plans/([a-f0-9]{32})/(apply|discard)', self.path)
            if not match:
                self.respond(404, {'error': '接口不存在。'})
                return
            ident, action = match.groups()
            plan = store.get_history_plan(ident, project)
            if action == 'discard':
                self.respond(200, store.discard(ident, plan['input_id']))
                return
            manifest = history.manifest(plan['run_id'])
            active = history.active(project)
            if active['plan_id'] == ident:
                self.respond(200, baseline_plan(active))
                return
            if active['id'] != manifest['base']:
                raise ValueError('分层基准已变化，请重新分析。')
            payload = HistoryAnalysis(repo, project, manifest).validate(plan['payload'])
            self.respond(200, baseline_plan(history.apply(project, plan, manifest, payload)))

        def do_GET(self):
            if not self.trusted_request():
                return
            url = urlsplit(self.path)
            try:
                if url.path == '/api/config':
                    self.respond(200, {'samplePath': str(sample_path), 'sampleAvailable': sample_path.is_dir(),
                                       'initialPath': repository or str(sample_path), 'initialScope': scope if repository else 'tinydb',
                                       'initialLanguage': language if repository else 'python', 'versions': [], 'model': config.public()})
                elif url.path == '/api/graph':
                    params = parse_qs(url.query)
                    session = get_session(params.get('repo', [''])[0])
                    repo = session['repo']
                    revision = params.get('sha', [session['sha']])[0]
                    sha = selected_sha(session, revision)
                    ensure_baseline(session)
                    self.respond(200, history.project_graph(session['project'], repo.graph(sha)))
                elif url.path == '/api/history':
                    params = parse_qs(url.query)
                    session = get_session(params.get('repo', [''])[0])
                    offset = int(params.get('offset', ['0'])[0])
                    limit = int(params.get('limit', ['60'])[0])
                    with session['lock']:
                        if params.get('refresh') == ['1']:
                            refs = session['repo'].history_refs(session['repo'].resolve('HEAD'))
                            page = session['repo'].history_page(refs, offset, limit)
                            session['refs'] = refs
                        else:
                            page = session['repo'].history_page(session['refs'], offset, limit)
                    self.respond(200, page)
                elif url.path == '/api/city-timeline':
                    params = parse_qs(url.query)
                    session = get_session(params.get('repo', [''])[0])
                    sample = int(params.get('sample', ['0'])[0])
                    repo = session['repo']
                    head = session['sha']
                    key = (head, sample, repo.scope, repo.language)
                    with session['lock']:
                        cached = session.get('city')
                        if not cached or cached['key'] != key:
                            cached = {'key': key, 'data': build_timeline(repo, sample, head=head)}
                            session['city'] = cached
                    self.respond(200, cached['data'])
                elif url.path.startswith('/api/architecture/'):
                    params = parse_qs(url.query)
                    session = get_session(params.get('repo', [''])[0])
                    if params.get('history') == ['1']:
                        self.history_architecture(url.path, params, session)
                        return
                    snapshot = get_snapshot(session)
                    if url.path == '/api/architecture/current':
                        current = store.current(snapshot.input_id)
                        if current['run']:
                            current['run'] = jobs.get_run(current['run']['id'])
                        self.respond(200, {**current, 'input_id': snapshot.input_id,
                                          'commit': snapshot.commit, 'module_ids': list(snapshot.modules), 'model': config.public()})
                    elif url.path == '/api/architecture/source':
                        line = int(params.get('line', ['1'])[0])
                        self.respond(200, snapshot.call_tool('read_file', {'path': params.get('path', [''])[0],
                                         'start_line': max(1, line - 3), 'end_line': line + 25}))
                    elif re.fullmatch(r'/api/architecture/jobs/[a-f0-9]{32}', url.path):
                        run = jobs.get_run(url.path.rsplit('/', 1)[1])
                        if run['input_id'] != snapshot.input_id:
                            raise ValueError('任务不属于当前项目。')
                        self.respond(200, run)
                    else:
                        self.respond(404, {'error': '接口不存在。'})
                elif url.path.startswith('/api/'):
                    self.respond(404, {'error': '接口不存在。'})
                else:
                    dist = (ROOT / 'dist').resolve()
                    target = (dist / unquote(url.path).lstrip('/')).resolve()
                    if url.path == '/':
                        target = dist / 'index.html'
                    if not target.is_relative_to(dist) or not target.is_file():
                        self.respond(404, {'error': '页面不存在，请先运行 npm run build。'})
                        return
                    raw = target.read_bytes()
                    mime = mimetypes.guess_type(str(target))[0] or 'application/octet-stream'
                    if target.suffix == '.js':
                        mime = 'text/javascript'
                    self.send_response(200)
                    self.send_header('Content-Type', mime)
                    self.send_header('Content-Length', str(len(raw)))
                    self.send_header('X-Content-Type-Options', 'nosniff')
                    self.end_headers()
                    self.wfile.write(raw)
            except ConnectionError:
                pass
            except sqlite3.Error:
                self.respond(500, {'error': '数据库读写失败，请检查 data 目录权限或磁盘空间。'})
            except (ValueError, OSError, RecursionError) as exc:
                self.respond(400, {'error': str(exc)})

        def do_POST(self):
            if not self.trusted_request():
                return
            if self.path != '/api/open' and not self.path.startswith('/api/architecture/'):
                self.respond(404, {'error': '接口不存在。'})
                return
            try:
                length = int(self.headers.get('Content-Length', 0))
                if length <= 0 or length > 8192:
                    raise ValueError('请求内容为空或过大。')
                data = json.loads(self.rfile.read(length))
                if self.path.startswith('/api/architecture/'):
                    if not isinstance(data, dict) or not isinstance(data.get('repo'), str):
                        raise ValueError('缺少项目会话。')
                    session = get_session(data['repo'])
                    if data.get('history') is True or 'mode' in data:
                        self.history_action(data, session)
                        return
                    snapshot = get_snapshot(session)
                    if self.path == '/api/architecture/analyze':
                        self.respond(202, jobs.start(snapshot))
                    else:
                        match = re.fullmatch(r'/api/architecture/plans/([a-f0-9]{32})/(apply|discard)', self.path)
                        if match is None:
                            self.respond(404, {'error': '接口不存在。'})
                            return
                        ident, action = match.groups()
                        if action == 'apply':
                            plan = store.get_plan(ident, snapshot.input_id)
                            validate_plan(plan['payload'], snapshot)
                            result = store.apply(ident, snapshot.input_id)
                        else:
                            result = store.discard(ident, snapshot.input_id)
                        self.respond(200, result)
                    return
                if not isinstance(data, dict) or not isinstance(data.get('path'), str) or not isinstance(data.get('scope', ''), str):
                    raise ValueError('项目路径和源码范围必须是字符串。')
                repo = Repository(data['path'], data.get('scope', ''), data.get('language', 'auto'))
                info = repo.current()
                session = uuid.uuid4().hex
                opened = {'repo': repo, 'sha': info['head'], 'snapshot': None, 'lock': threading.Lock(),
                          'project': project_key(repo), 'refs': repo.history_refs(info['head'])}
                with lock:
                    if len(repositories) >= 8:
                        repositories.pop(next(iter(repositories)))
                    repositories[session] = opened
                info['id'] = session
                self.respond(200, info)
            except sqlite3.Error:
                self.respond(500, {'error': '数据库读写失败，方案未应用。请检查 data 目录。'})
            except (ValueError, OSError) as exc:
                self.respond(400, {'error': str(exc)})

    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.daemon_threads = True
    return server


def main():
    parser = argparse.ArgumentParser(description='4D UML: Python and Java projects → Three.js class diagram')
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
    print(f'4D UML Demo: {url}', flush=True)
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
