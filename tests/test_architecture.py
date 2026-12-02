import copy
import tempfile
import unittest
from pathlib import Path

from backend.repository import Repository


class SnapshotTests(unittest.TestCase):
    def test_snapshot_uses_committed_sources_and_bounds_tools(self):
        from backend.architecture_source import Snapshot
        repo = Repository(str(Path(__file__).resolve().parents[1] / 'samples' / 'requests'), 'src/requests')
        snapshot = Snapshot.from_repository(repo, repo.resolve('HEAD'))
        self.assertEqual(snapshot.commit, repo.resolve('HEAD'))
        self.assertIn('requests.api', snapshot.modules)
        summary = snapshot.summary()
        self.assertIn('module_ids', summary)
        self.assertEqual(set(summary['module_ids']), set(snapshot.modules))
        import json
        self.assertLess(len(json.dumps(summary, ensure_ascii=False)), 100000)
        detail = snapshot.call_tool('get_module_details', {'module_id': 'requests.api'})
        self.assertTrue(detail['functions'])
        self.assertIn('get', [f['name'] for f in detail['functions']])
        code = snapshot.call_tool('read_file', {'path': 'src/requests/api.py', 'start_line': 1, 'end_line': 10})
        self.assertEqual(code['start_line'], 1)
        self.assertEqual(len(code['content'].splitlines()), 10)
        for path in ('../.env', '.env', 'C:/secret.txt', 'src/requests/../../.env'):
            with self.assertRaises(ValueError):
                snapshot.call_tool('read_file', {'path': path, 'start_line': 1, 'end_line': 2})


def sample_plan(snapshot):
    return {'layers': [{'id': 'core', 'name': '核心层', 'responsibility': '项目核心能力', 'order': 0}],
            'assignments': [{'module_id': module, 'layer_id': 'core', 'reason': '测试用分层',
                             'evidence': [{'path': info['path'], 'start_line': 1, 'end_line': 1}]}
                            for module, info in snapshot.modules.items()], 'unresolved': []}


class PlanTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from backend.architecture_source import Snapshot
        cls.snapshot = Snapshot.from_sources({'pkg/__init__.py': '', 'pkg/a.py': 'class A:\n    pass\n',
                                               'pkg/util.py': 'def helper():\n    return 1\n'})

    def test_complete_plan_and_invalid_module_coverage(self):
        from backend.architecture_models import validate_plan
        good = sample_plan(self.snapshot)
        self.assertEqual(len(validate_plan(good, self.snapshot)['assignments']), 3)
        bads = []
        missing = copy.deepcopy(good); missing['assignments'].pop(); bads.append(missing)
        duplicate = copy.deepcopy(good); duplicate['assignments'].append(duplicate['assignments'][0]); bads.append(duplicate)
        unknown = copy.deepcopy(good); unknown['assignments'][0]['module_id'] = 'unknown'; bads.append(unknown)
        unresolved = copy.deepcopy(good); unresolved['unresolved'] = ['pkg.a']; bads.append(unresolved)
        evidence = copy.deepcopy(good); evidence['assignments'][0]['evidence'][0]['end_line'] = 500; bads.append(evidence)
        layer = copy.deepcopy(good); layer['assignments'][0]['layer_id'] = 'missing'; bads.append(layer)
        for bad in bads:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                validate_plan(bad, self.snapshot)

    def test_draft_apply_discard_and_restart(self):
        from backend.architecture_store import ArchitectureStore
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'architecture.db'
            store = ArchitectureStore(path)
            run = store.create_run(self.snapshot, 'deepseek-flash')
            draft = store.save_draft(run['id'], sample_plan(self.snapshot))
            self.assertIsNone(store.current(self.snapshot.input_id)['applied'])
            self.assertEqual(store.current(self.snapshot.input_id)['draft']['id'], draft['id'])
            applied = store.apply(draft['id'], self.snapshot.input_id)
            self.assertEqual(applied['status'], 'applied')
            self.assertEqual(store.apply(draft['id'], self.snapshot.input_id)['id'], draft['id'])
            with self.assertRaises(ValueError):
                store.apply(draft['id'], 'another-project')
            store = ArchitectureStore(path)
            self.assertEqual(store.current(self.snapshot.input_id)['applied']['id'], draft['id'])
            run2 = store.create_run(self.snapshot, 'deepseek-flash')
            draft2 = store.save_draft(run2['id'], sample_plan(self.snapshot))
            store.discard(draft2['id'], self.snapshot.input_id)
            self.assertEqual(store.current(self.snapshot.input_id)['applied']['id'], draft['id'])
            self.assertIsNone(store.current(self.snapshot.input_id)['draft'])
            running = store.create_run(self.snapshot, 'deepseek-flash')
            store = ArchitectureStore(path)
            self.assertEqual(store.get_run(running['id'])['status'], 'interrupted')

    def test_new_draft_supersedes_older_drafts_and_discard_cannot_overwrite_apply(self):
        from backend.architecture_store import ArchitectureStore
        with tempfile.TemporaryDirectory() as temp:
            store = ArchitectureStore(Path(temp) / 'db.sqlite')
            first = store.save_draft(store.create_run(self.snapshot, 'test')['id'], sample_plan(self.snapshot))
            second = store.save_draft(store.create_run(self.snapshot, 'test')['id'], sample_plan(self.snapshot))
            with self.assertRaises(ValueError):
                store.apply(first['id'], self.snapshot.input_id)
            store.apply(second['id'], self.snapshot.input_id)
            with self.assertRaises(ValueError):
                store.discard(second['id'], self.snapshot.input_id)
            self.assertIsNone(store.current(self.snapshot.input_id)['draft'])

    def test_concurrent_apply_and_discard_have_only_one_winner(self):
        from backend.architecture_store import ArchitectureStore
        from contextlib import contextmanager
        import threading
        import time
        with tempfile.TemporaryDirectory() as temp:
            store = ArchitectureStore(Path(temp) / 'db.sqlite')
            draft = store.save_draft(store.create_run(self.snapshot, 'test')['id'], sample_plan(self.snapshot))
            original = store.connect
            reading = threading.Event()
            outcomes = []
            class Cursor:
                def __init__(self, cursor): self.cursor = cursor
                def fetchone(self):
                    row = self.cursor.fetchone()
                    reading.set(); time.sleep(.15)
                    return row
            class Proxy:
                def __init__(self, db): self.db = db
                def execute(self, sql, args=()):
                    cursor = self.db.execute(sql, args)
                    return Cursor(cursor) if threading.current_thread().name == 'discarder' and sql.startswith('SELECT * FROM plans') else cursor
            @contextmanager
            def delayed():
                with original() as db:
                    yield Proxy(db)
            store.connect = delayed
            def discard():
                try: store.discard(draft['id'], self.snapshot.input_id); outcomes.append('discarded')
                except ValueError: pass
            thread = threading.Thread(target=discard, name='discarder'); thread.start()
            self.assertTrue(reading.wait(2))
            try: store.apply(draft['id'], self.snapshot.input_id); outcomes.append('applied')
            except ValueError: pass
            thread.join()
            self.assertEqual(len(outcomes), 1)


if __name__ == '__main__':
    unittest.main()
