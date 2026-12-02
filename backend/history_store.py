"""Project-level architecture baselines and the symbols observed in Git history."""
import hashlib
import json
import uuid


def project_key(repo):
    parts = [str(repo.root), repo.scope]
    if repo.language != 'python':
        parts.append(repo.language)
    return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


def dependency_plan(graph):
    modules = {node['module']: node['layer'] for node in graph['nodes']}
    return {
        'algorithm': 'module-dependency-v1',
        'layers': [{'id': f'dependency-{order}', 'order': order,
                    'name': f'依赖层 L{order}', 'responsibility': '来自初始提交的模块依赖关系'}
                   for order in sorted(set(modules.values()))],
        'assignments': [{'module_id': module, 'layer_id': f'dependency-{order}',
                         'reason': '来自初始提交的模块依赖分层', 'evidence': []}
                        for module, order in sorted(modules.items())],
        'unresolved': [],
    }


class HistoryStore:
    def __init__(self, store):
        self.store = store

    @staticmethod
    def create_schema(db):
        db.executescript("""
                CREATE TABLE IF NOT EXISTS history_baselines (
                    id TEXT PRIMARY KEY, project TEXT NOT NULL, kind TEXT NOT NULL,
                    anchor TEXT NOT NULL, payload TEXT NOT NULL, plan_id TEXT UNIQUE
                );
                CREATE TABLE IF NOT EXISTS history_projects (
                    id TEXT PRIMARY KEY, active TEXT NOT NULL REFERENCES history_baselines(id)
                );
                CREATE TABLE IF NOT EXISTS history_symbols (
                    project TEXT NOT NULL REFERENCES history_projects(id),
                    kind TEXT NOT NULL, module TEXT NOT NULL, name TEXT NOT NULL,
                    sha TEXT NOT NULL, path TEXT NOT NULL, summary TEXT NOT NULL,
                    PRIMARY KEY (project, kind, module, name)
                );
                CREATE TABLE IF NOT EXISTS history_class_layers (
                    baseline TEXT NOT NULL REFERENCES history_baselines(id),
                    module TEXT NOT NULL, qualname TEXT NOT NULL, layer_id TEXT NOT NULL,
                    PRIMARY KEY (baseline, module, qualname)
                );
                CREATE TABLE IF NOT EXISTS history_runs (
                    id TEXT PRIMARY KEY REFERENCES runs(id), project TEXT NOT NULL,
                    manifest TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS history_runs_project ON history_runs(project);
        """)
        if db.execute('PRAGMA user_version').fetchone()[0] == 0:
            db.execute('PRAGMA user_version = 1')

    @staticmethod
    def _active(db, project):
        row = db.execute('SELECT b.* FROM history_projects p JOIN history_baselines b ON b.id=p.active '
                         'WHERE p.id=?', (project,)).fetchone()
        return {**dict(row), 'payload': json.loads(row['payload'])} if row else None

    def active(self, project):
        with self.store.connect() as db:
            return self._active(db, project)

    @staticmethod
    def _activate(db, project, kind, anchor, payload, plan_id=None):
        ident = uuid.uuid4().hex
        db.execute('INSERT INTO history_baselines VALUES (?,?,?,?,?,?)',
                   (ident, project, kind, anchor, json.dumps(payload, ensure_ascii=False), plan_id))
        db.execute('INSERT INTO history_projects VALUES (?,?) ON CONFLICT(id) DO UPDATE SET active=excluded.active',
                   (project, ident))
        return {'id': ident, 'project': project, 'kind': kind, 'anchor': anchor,
                'payload': payload, 'plan_id': plan_id}

    def initialize(self, project, graph, legacy=None):
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            active = self._active(db, project)
            if active:
                return active
            payload = dependency_plan(graph)
            if legacy:
                payload = legacy['payload']
                payload = {**payload, 'assignments': [
                    {**a, 'evidence': [{**e, 'sha': graph['commit']} for e in a['evidence']]}
                    for a in payload['assignments']]}
            return self._activate(db, project, 'architecture' if legacy else 'dependency',
                                  graph['commit'], payload, legacy['id'] if legacy else None)

    def project_graph(self, project, graph):
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            active = self._active(db, project)
            payload = active['payload']
            orders = {layer['id']: layer['order'] for layer in payload['layers']}
            assignments = {a['module_id']: a['layer_id'] for a in payload['assignments']}
            known = {(r['module'], r['qualname']): r['layer_id'] for r in db.execute(
                'SELECT module,qualname,layer_id FROM history_class_layers WHERE baseline=?', (active['id'],))}
            sha = graph['commit']
            db.executemany('INSERT OR IGNORE INTO history_symbols VALUES (?,?,?,?,?,?,?)', [
                (project, 'module', module, '', sha, path, '{}')
                for module, path in graph['modulePaths'].items()])
            pending = max(orders.values(), default=-1) + 1
            unknown = set(graph['modulePaths']) - assignments.keys()
            nodes = []
            for node in graph['nodes']:
                module, name = node['module'], node['qualname']
                layer_id = known.get((module, name), assignments.get(module))
                if layer_id is None:
                    unknown.add(module)
                elif (module, name) not in known:
                    db.execute('INSERT OR IGNORE INTO history_class_layers VALUES (?,?,?,?)',
                               (active['id'], module, name, layer_id))
                summary = {'id': node['id'], 'name': name, 'start_line': node['line'],
                           'end_line': node['endLine'], 'docstring': node['docstring'][:500],
                           'methods': [m['signature'][:300] for m in node['methods'][:20]],
                           'attributes': [a['name'] for a in node['attributes'][:20]]}
                db.execute('INSERT OR IGNORE INTO history_symbols VALUES (?,?,?,?,?,?,?)',
                           (project, 'class', module, name, sha, node['path'],
                            json.dumps(summary, ensure_ascii=False)))
                nodes.append({**node, 'dependencyLayer': node['layer'], 'layerId': layer_id,
                              'layer': pending if layer_id is None else orders[layer_id]})
            return {**graph, 'nodes': nodes, 'baselineId': active['id'], 'baselineKind': active['kind'],
                    'architectureId': active['id'] if active['kind'] == 'architecture' else None,
                    'architectureLayers': payload['layers'],
                    'pendingLayer': pending if any(n['layerId'] is None for n in nodes) else None,
                    'pendingModules': sorted(unknown),
                    'stats': {**graph['stats'], 'layers': len({n['layer'] for n in nodes})}}

    def symbols(self, project):
        with self.store.connect() as db:
            return [{**dict(row), 'summary': json.loads(row['summary'])} for row in db.execute(
                'SELECT * FROM history_symbols WHERE project=? ORDER BY kind,module,name', (project,))]

    def manifest(self, run_id):
        with self.store.connect() as db:
            row = db.execute('SELECT manifest FROM history_runs WHERE id=?', (run_id,)).fetchone()
            return json.loads(row['manifest']) if row else None

    def owns_run(self, run_id, project):
        with self.store.connect() as db:
            return db.execute('SELECT 1 FROM history_runs WHERE id=? AND project=?',
                              (run_id, project)).fetchone() is not None

    def current(self, project):
        with self.store.connect() as db:
            row = db.execute('SELECT h.id FROM history_runs h JOIN runs r ON r.id=h.id '
                             'WHERE h.project=? ORDER BY r.created DESC LIMIT 1', (project,)).fetchone()
            draft = db.execute("SELECT p.* FROM plans p JOIN history_runs h ON p.run_id=h.id "
                               "WHERE h.project=? AND p.status='draft' ORDER BY p.created DESC LIMIT 1",
                               (project,)).fetchone()
            return (row['id'] if row else None, self.store._plan(draft))

    def apply(self, project, plan, manifest, payload):
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            active = self._active(db, project)
            row = db.execute('SELECT * FROM plans WHERE id=?', (plan['id'],)).fetchone()
            if row['status'] == 'applied' and active['plan_id'] == plan['id']:
                return active
            if row['status'] != 'draft' or active['id'] != manifest['base']:
                raise ValueError('分层基准已变化或草稿已失效，请重新分析。')
            if manifest['mode'] == 'supplement':
                payload = {**active['payload'], **payload,
                           'assignments': active['payload']['assignments'] + payload['assignments']}
            new = self._activate(db, project, active['kind'] if manifest['mode'] == 'supplement' else 'architecture',
                                 manifest['anchor'], payload, plan['id'])
            if manifest['mode'] == 'supplement':
                db.execute('INSERT INTO history_class_layers SELECT ?,module,qualname,layer_id '
                           'FROM history_class_layers WHERE baseline=?', (new['id'], active['id']))
            db.executemany('INSERT OR IGNORE INTO history_class_layers '
                           'SELECT ?,module,name,? FROM history_symbols WHERE project=? AND kind=\'class\' AND module=?',
                           [(new['id'], item['layer_id'], project, item['module_id']) for item in payload['assignments']])
            db.execute("UPDATE plans SET status='superseded' WHERE status IN ('draft','applied') AND id<>? "
                       "AND run_id IN (SELECT id FROM history_runs WHERE project=?)", (plan['id'], project))
            db.execute("UPDATE plans SET status='applied' WHERE id=?", (plan['id'],))
            return new


def baseline_plan(active):
    return {'id': active['plan_id'] or active['id'], 'status': 'applied', 'input_id': active['id'],
            'payload': active['payload'], 'baselineId': active['id'], 'baselineKind': active['kind'],
            'anchor': active['anchor']}
