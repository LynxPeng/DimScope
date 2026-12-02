import json
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from backend.server import create_server
from backend.model_config import ModelConfig
from backend.architecture_source import Snapshot
from backend.architecture_store import ArchitectureStore
from backend.repository import Repository
from test_architecture_agent import FakeModel, tool_call
from test_architecture import sample_plan


class HistoryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / 'repo'
        self.root.mkdir()
        self.git('init', '-b', 'main')
        self.git('config', 'user.name', 'History Test')
        self.git('config', 'user.email', 'test@example.invalid')
        (self.root / 'src').mkdir()
        self.old = self.commit({'a': 'class A:\n    def old(self): pass\n',
                                'old': 'class Legacy: pass\n'}, 'old')
        self.git('branch', 'unmerged')
        self.head = self.commit({'a': 'class A:\n    def current(self): pass\n',
                                 'old': None}, 'head')
        self.git('switch', 'unmerged')
        self.branch = self.commit({'a': 'from old import Legacy\nclass A(Legacy): pass\n'
                                          'class Added(A): pass\n',
                                   'old': 'class Legacy:\n    def branch_only(self): pass\n'}, 'side')
        self.git('tag', 'side-tag')
        self.git('switch', 'main')
        self.git('merge', '-s', 'ours', '--no-ff', 'unmerged', '-m', 'merge')
        self.merge = self.git('rev-parse', 'HEAD')
        self.git('switch', '-c', 'separate', self.old)
        self.side = self.commit({'a': 'class A: pass\n'}, 'unmerged tip')
        self.git('switch', 'main')
        self.models = []
        self.model_gate = None
        server = create_server(0, database=Path(self.temp.name) / 'architecture.db',
                               model_config=ModelConfig(), model_factory=self.make_model)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.base = f'http://127.0.0.1:{server.server_port}'

    def git(self, *args):
        return subprocess.check_output(['git', '-C', str(self.root), *args],
                                       stderr=subprocess.PIPE, text=True).strip()

    def commit(self, files, subject):
        for name, source in files.items():
            path = self.root / 'src' / (name + '.py')
            if source is None:
                path.unlink()
            else:
                path.write_text(source, encoding='utf-8')
        self.git('add', '.')
        self.git('commit', '-m', subject)
        return self.git('rev-parse', 'HEAD')

    def request(self, path, data=None):
        req = urllib.request.Request(self.base + path,
                                     data=json.dumps(data).encode() if data is not None else None)
        with urllib.request.urlopen(req) as response:
            return json.load(response)

    def open(self):
        return self.request('/api/open', {'path': str(self.root), 'scope': 'src'})

    def graph(self, repo, sha):
        return self.request(f"/api/graph?repo={repo['id']}&sha={sha}")

    def make_model(self, context):
        if self.model_gate is not None:
            entered, release = self.model_gate
            entered.set()
            if not release.wait(10):
                raise RuntimeError('test never released the model')
        manifest = context.manifest
        if manifest['mode'] == 'supplement':
            old = manifest['layers'][0]
            layers = [{'id': 'archive', 'name': '历史兼容', 'responsibility': '兼容旧版', 'order': 0},
                      {**old, 'order': 1}]
        else:
            layers = [{'id': 'unified', 'name': '统一', 'responsibility': '统一职责', 'order': 0}]
        assignments = [
            {'module_id': module, 'layer_id': layers[0]['id'], 'reason': '覆盖分析目标',
             'evidence': [{'sha': ref['sha'], 'path': ref['path'], 'start_line': 1, 'end_line': 1}]}
            for module, ref in manifest['targets'].items()
        ]
        self.models.append(manifest)
        return FakeModel([tool_call('submit_architecture', {'layers': layers, 'assignments': assignments})])

    def analyze(self, repo, sha, mode):
        run = self.request('/api/architecture/analyze', {'repo': repo['id'], 'sha': sha, 'mode': mode})
        job = self.wait_for_run(repo, run)
        self.assertEqual(job['status'], 'ready', job)
        return self.request(f"/api/architecture/current?repo={repo['id']}&sha={sha}&history=1")['draft']

    def wait_for_run(self, repo, run):
        for _ in range(100):
            job = self.request(f"/api/architecture/jobs/{run['id']}?repo={repo['id']}&history=1")
            if job['status'] != 'running':
                return job
            time.sleep(.02)
        self.fail('analysis did not finish')

    def test_supplement_inserts_layer_then_reanalysis_replaces_shared_baseline(self):
        repo = self.open()
        initial = self.graph(repo, self.branch)
        draft = self.analyze(repo, self.branch, 'supplement')
        self.assertEqual(self.graph(repo, self.branch)['baselineId'], initial['baselineId'])
        self.request(f"/api/architecture/plans/{draft['id']}/apply", {'repo': repo['id'], 'history': True})
        supplemented = self.graph(repo, self.branch)
        self.assertEqual(supplemented['pendingModules'], [])
        self.assertEqual(supplemented['nodes'][0]['layerId'], initial['nodes'][0]['layerId'])
        self.assertEqual(supplemented['nodes'][0]['layer'], 1)
        old = self.analyze(repo, self.merge, 'replace')
        evidence = self.request(f"/api/architecture/source?repo={repo['id']}&plan={old['id']}"
                                f"&sha={self.branch}&path=src/old.py&line=1&history=1")
        self.assertIn('def branch_only', evidence['content'])
        with self.assertRaises(urllib.error.HTTPError) as rejected:
            self.request(f"/api/architecture/source?repo={repo['id']}&plan={old['id']}"
                         f"&sha={self.side}&path=src/old.py&line=1&history=1")
        rejected.exception.close()
        self.assertIn('Legacy', [item['name'] for item in self.models[-1]['historicalClasses']])
        applied = self.request(f"/api/architecture/plans/{old['id']}/apply",
                               {'repo': repo['id'], 'history': True})
        for sha in (self.merge, self.branch, self.old):
            graph = self.graph(repo, sha)
            self.assertEqual(graph['baselineId'], applied['baselineId'])
            self.assertEqual({node['layerId'] for node in graph['nodes']}, {'unified'})
        self.assertEqual(len(self.models), 2)

    def test_first_open_migrates_the_confirmed_head_plan_once(self):
        store = ArchitectureStore(Path(self.temp.name) / 'architecture.db')
        snapshot = Snapshot.from_repository(Repository(self.root, 'src'), self.merge)
        run = store.create_run(snapshot, 'test')
        plan = store.save_draft(run['id'], sample_plan(snapshot))
        store.apply(plan['id'], snapshot.input_id)
        repo = self.open()
        graph = self.graph(repo, self.merge)
        self.assertEqual(graph['baselineKind'], 'architecture')
        self.assertEqual(graph['architectureLayers'], plan['payload']['layers'])
        self.assertEqual(self.graph(self.open(), self.old)['baselineId'], graph['baselineId'])
        status = self.request(f"/api/architecture/current?repo={repo['id']}&history=1")
        evidence = status['applied']['payload']['assignments'][0]['evidence'][0]
        self.assertEqual(evidence['sha'], self.merge)

    def test_finished_analysis_cannot_publish_a_draft_on_a_replaced_baseline(self):
        repo = self.open()
        draft = self.analyze(repo, self.branch, 'supplement')
        entered, release = threading.Event(), threading.Event()
        self.model_gate = (entered, release)
        run = self.request('/api/architecture/analyze',
                           {'repo': repo['id'], 'sha': self.merge, 'mode': 'replace'})
        try:
            self.assertTrue(entered.wait(8))
            applied = self.request(f"/api/architecture/plans/{draft['id']}/apply",
                                   {'repo': repo['id'], 'history': True})
        finally:
            release.set()
        self.assertEqual(self.wait_for_run(repo, run)['status'], 'interrupted')
        status = self.request(f"/api/architecture/current?repo={repo['id']}&history=1")
        self.assertIsNone(status['draft'])
        self.assertEqual(status['baselineId'], applied['baselineId'])

    def test_aliases_are_independent_and_same_name_reuses_baseline_after_reopening(self):
        repo = self.open()
        first = self.graph(repo, self.merge)
        self.commit({'a': 'class B: pass\n', 'b': 'class A: pass\n'}, 'rename and move')
        renamed = self.graph(self.open(), self.git('rev-parse', 'HEAD'))
        nodes = {node['id']: node for node in renamed['nodes']}
        self.assertEqual(set(nodes), {'a.B', 'b.A'})
        self.assertEqual(nodes['a.B']['layerId'], first['nodes'][0]['layerId'])
        self.assertNotEqual(nodes['b.A']['layerId'], nodes['a.B']['layerId'])
        reborn = self.commit({'a': 'class A: pass\n', 'b': None}, 'recreate')
        result = self.graph(self.open(), reborn)
        self.assertEqual(result['baselineId'], first['baselineId'])
        self.assertEqual(result['nodes'][0]['layerId'], first['nodes'][0]['layerId'])

    def test_full_history_pages_and_git_worktree_is_untouched(self):
        repo = self.open()
        (self.root / 'src' / 'a.py').write_text('class Dirty: pass\n')
        status = self.git('status', '--porcelain')
        offset, commits = 0, []
        while offset is not None:
            page = self.request(f"/api/history?repo={repo['id']}&offset={offset}&limit=2")
            commits.extend(page['commits'])
            offset = page['nextOffset']
        indexed = {item['sha']: item for item in commits}
        self.assertEqual(len(commits), 5)
        self.assertEqual(indexed[self.merge]['parents'], [self.head, self.branch])
        self.assertIn('side-tag', indexed[self.branch]['refs'])
        self.assertIn(self.side, indexed)
        self.assertEqual(self.graph(repo, self.old)['nodes'][0]['methods'][0]['name'], 'old')
        self.assertEqual(self.git('status', '--porcelain'), status)
        self.assertEqual(self.git('rev-parse', 'HEAD'), self.merge)

    def test_reuses_head_baseline_and_keeps_unknown_relationships(self):
        repo = self.open()
        current = self.graph(repo, self.merge)
        self.assertEqual(current['baselineKind'], 'dependency')
        history = self.graph(repo, self.branch)
        by_name = {node['name']: node for node in history['nodes']}
        self.assertEqual(by_name['A']['layer'], current['nodes'][0]['layer'])
        self.assertEqual(by_name['Added']['layer'], by_name['A']['layer'])
        self.assertEqual(by_name['Legacy']['layer'], history['pendingLayer'])
        self.assertEqual(len(history['edges']), 2)
        self.assertEqual(history['pendingModules'], ['old'])
        self.assertEqual(self.graph(self.open(), self.branch)['baselineId'], current['baselineId'])
