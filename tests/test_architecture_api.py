import json
import tempfile
import threading
import time
import unittest
import urllib.request
from pathlib import Path

from backend.server import create_server
from backend.model_config import ModelConfig
from test_architecture import sample_plan
from test_architecture_agent import FakeModel, tool_call


class ArchitectureApiTests(unittest.TestCase):
    def test_preview_apply_restore_and_project_isolation(self):
        with tempfile.TemporaryDirectory() as temp:
            models = []
            def factory(snapshot):
                fake = FakeModel([tool_call('submit_architecture', sample_plan(snapshot))])
                models.append(fake)
                return fake
            server = create_server(port=0, database=Path(temp)/'architecture.db', model_config=ModelConfig(), model_factory=factory)
            thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
            base = f'http://127.0.0.1:{server.server_port}'
            def request(path, data=None):
                req = urllib.request.Request(base+path, data=json.dumps(data).encode() if data is not None else None,
                                             headers={'Content-Type': 'application/json'})
                with urllib.request.urlopen(req) as response:
                    return json.load(response)
            try:
                root = Path(__file__).resolve().parents[1]
                repo = request('/api/open', {'path': str(root/'samples'/'tinydb'), 'scope': 'tinydb'})
                self.assertEqual(repo['versions'], [])
                self.assertEqual(len(repo['commits']), 1)
                graph = request('/api/graph?repo='+repo['id'])
                self.assertEqual(graph['commit'], repo['head'])
                run = request('/api/architecture/analyze', {'repo': repo['id']})
                for _ in range(100):
                    job = request(f"/api/architecture/jobs/{run['id']}?repo={repo['id']}")
                    if job['status'] != 'running':
                        break
                    time.sleep(.02)
                self.assertEqual(job['status'], 'ready')
                current = request('/api/architecture/current?repo='+repo['id'])
                self.assertIsNone(current['applied'])
                draft = current['draft']
                self.assertEqual(len(draft['payload']['assignments']), len(current['module_ids']))
                applied = request(f"/api/architecture/plans/{draft['id']}/apply", {'repo': repo['id']})
                self.assertEqual(applied['status'], 'applied')
                request(f"/api/architecture/plans/{draft['id']}/apply", {'repo': repo['id']})
                reopened = request('/api/open', {'path': str(root/'samples'/'tinydb'), 'scope': 'tinydb'})
                restored = request('/api/architecture/current?repo='+reopened['id'])
                self.assertEqual(restored['applied']['id'], draft['id'])
                self.assertEqual(sum(len(m.calls) for m in models), 1)
                other = request('/api/open', {'path': str(root/'samples'/'requests'), 'scope': 'src/requests'})
                with self.assertRaises(urllib.error.HTTPError):
                    request(f"/api/architecture/plans/{draft['id']}/apply", {'repo': other['id']})
            finally:
                server.shutdown(); server.server_close(); thread.join()
