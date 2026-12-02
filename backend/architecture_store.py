"""Transactional result storage, separate from LangGraph execution state."""
import json
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from .history_store import HistoryStore


class ArchitectureStore:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript('''
            CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, repository TEXT NOT NULL, scope TEXT NOT NULL,
              commit_sha TEXT NOT NULL, fingerprint TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, input_id TEXT NOT NULL REFERENCES projects(id),
              model TEXT NOT NULL, status TEXT NOT NULL, progress TEXT NOT NULL, created REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id),
              input_id TEXT NOT NULL REFERENCES projects(id), status TEXT NOT NULL, payload TEXT NOT NULL, created REAL NOT NULL);
            CREATE UNIQUE INDEX IF NOT EXISTS one_applied ON plans(input_id) WHERE status='applied';
            CREATE UNIQUE INDEX IF NOT EXISTS one_plan_per_run ON plans(run_id);
            CREATE TABLE IF NOT EXISTS layers (plan_id TEXT NOT NULL REFERENCES plans(id), id TEXT NOT NULL,
              name TEXT NOT NULL, responsibility TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY(plan_id,id));
            CREATE TABLE IF NOT EXISTS assignments (plan_id TEXT NOT NULL, module_id TEXT NOT NULL,
              layer_id TEXT NOT NULL, reason TEXT NOT NULL, evidence TEXT NOT NULL, PRIMARY KEY(plan_id,module_id),
              FOREIGN KEY(plan_id,layer_id) REFERENCES layers(plan_id,id));
            ''')
            HistoryStore.create_schema(db)
            db.execute("UPDATE runs SET status='interrupted', progress=? WHERE status='running'",
                       (json.dumps({'stage': '服务已重启，请手动重新分析。'}, ensure_ascii=False),))

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=15)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        try:
            with db:
                yield db
        finally:
            db.close()

    def create_run(self, snapshot, model):
        ident = uuid.uuid4().hex
        with self.connect() as db:
            db.execute('INSERT OR IGNORE INTO projects VALUES (?,?,?,?,?)',
                       (snapshot.input_id, snapshot.repository, snapshot.scope, snapshot.commit, snapshot.fingerprint))
            db.execute('INSERT INTO runs VALUES (?,?,?,?,?,?)',
                       (ident, snapshot.input_id, model, 'running', json.dumps({'stage': '准备分析'}), time.time()))
            if hasattr(snapshot, 'manifest'):
                db.execute('INSERT INTO history_runs VALUES (?,?,?)',
                           (ident, snapshot.project, json.dumps(snapshot.manifest, ensure_ascii=False)))
        return self.get_run(ident)

    def update_run(self, ident, status, progress):
        with self.connect() as db:
            db.execute('UPDATE runs SET status=?,progress=? WHERE id=?',
                       (status, json.dumps(progress, ensure_ascii=False), ident))

    def get_run(self, ident):
        with self.connect() as db:
            row = db.execute('SELECT * FROM runs WHERE id=?', (ident,)).fetchone()
            if row is None:
                raise ValueError('分析任务不存在。')
            data = dict(row); data['progress'] = json.loads(data['progress'])
            plan = db.execute('SELECT id FROM plans WHERE run_id=?', (ident,)).fetchone()
            data['plan_id'] = plan['id'] if plan else None
            return data

    @staticmethod
    def _plan(row):
        if row is None:
            return None
        data = dict(row); data['payload'] = json.loads(data['payload'])
        return data

    def save_draft(self, run_id, payload):
        ident = uuid.uuid4().hex
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            run = db.execute('SELECT * FROM runs WHERE id=?', (run_id,)).fetchone()
            if run is None or run['status'] != 'running':
                raise ValueError('任务已结束，不能保存新草稿。')
            history = db.execute('SELECT h.project,h.manifest,p.active FROM history_runs h '
                                 'JOIN history_projects p ON p.id=h.project WHERE h.id=?', (run_id,)).fetchone()
            if history and history['active'] != json.loads(history['manifest'])['base']:
                progress = json.dumps({'stage': '分析期间分层基准已变化，请重新分析。'}, ensure_ascii=False)
                db.execute("UPDATE runs SET status='interrupted',progress=? WHERE id=?", (progress, run_id))
                return None
            db.execute("UPDATE plans SET status='superseded' WHERE input_id=? AND status='draft'", (run['input_id'],))
            if history:
                db.execute("UPDATE plans SET status='superseded' WHERE status='draft' "
                           "AND run_id IN (SELECT id FROM history_runs WHERE project=?)", (history['project'],))
            db.execute('INSERT INTO plans VALUES (?,?,?,?,?,?)',
                       (ident, run_id, run['input_id'], 'draft', json.dumps(payload, ensure_ascii=False), time.time()))
            for layer in payload['layers']:
                db.execute('INSERT INTO layers VALUES (?,?,?,?,?)', (ident, layer['id'], layer['name'], layer['responsibility'], layer['order']))
            for assignment in payload['assignments']:
                db.execute('INSERT INTO assignments VALUES (?,?,?,?,?)',
                           (ident, assignment['module_id'], assignment['layer_id'], assignment['reason'], json.dumps(assignment['evidence'], ensure_ascii=False)))
            db.execute("UPDATE runs SET status='ready' WHERE id=?", (run_id,))
            return self._plan(db.execute('SELECT * FROM plans WHERE id=?', (ident,)).fetchone())

    def current(self, input_id):
        with self.connect() as db:
            result = {kind: self._plan(db.execute('SELECT * FROM plans WHERE input_id=? AND status=? ORDER BY created DESC LIMIT 1',
                                                (input_id, status)).fetchone())
                    for kind, status in [('applied', 'applied'), ('draft', 'draft')]}
            row = db.execute('SELECT id FROM runs WHERE input_id=? ORDER BY created DESC LIMIT 1', (input_id,)).fetchone()
        result['run'] = self.get_run(row['id']) if row else None
        return result

    def has_applied_snapshot(self, repository, scope, sha):
        with self.connect() as db:
            return db.execute("SELECT 1 FROM projects p JOIN plans a ON a.input_id=p.id "
                              "WHERE p.repository=? AND p.scope=? AND p.commit_sha=? AND a.status='applied' LIMIT 1",
                              (repository, scope, sha)).fetchone() is not None

    def get_plan(self, ident, input_id):
        with self.connect() as db:
            result = self._plan(db.execute('SELECT * FROM plans WHERE id=? AND input_id=?', (ident, input_id)).fetchone())
            if result is None:
                raise ValueError('方案不属于当前项目快照。')
            return result

    def get_history_plan(self, ident, project):
        with self.connect() as db:
            row = db.execute('SELECT p.* FROM plans p JOIN history_runs h ON p.run_id=h.id '
                             'WHERE p.id=? AND h.project=?', (ident, project)).fetchone()
            if row is None:
                raise ValueError('方案不属于当前项目。')
            return self._plan(row)

    def apply(self, ident, input_id):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT * FROM plans WHERE id=? AND input_id=?', (ident, input_id)).fetchone()
            if row is None or row['status'] not in ('draft', 'applied'):
                raise ValueError('方案不存在、已放弃或不属于当前项目快照。')
            if row['status'] != 'applied':
                db.execute("UPDATE plans SET status='superseded' WHERE input_id=? AND status='applied'", (input_id,))
                db.execute("UPDATE plans SET status='applied' WHERE id=?", (ident,))
            return self._plan(db.execute('SELECT * FROM plans WHERE id=?', (ident,)).fetchone())

    def discard(self, ident, input_id):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT * FROM plans WHERE id=? AND input_id=?', (ident, input_id)).fetchone()
            if row is None or row['status'] not in ('draft', 'discarded'):
                raise ValueError('只能放弃当前项目的待确认草稿。')
            db.execute("UPDATE plans SET status='discarded' WHERE id=?", (ident,))
            return {'id': ident, 'status': 'discarded'}
