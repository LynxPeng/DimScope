import json
import threading
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from backend.server import create_server


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.server = create_server(port=0, database=Path(cls.temp.name) / 'architecture.db')
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f'http://127.0.0.1:{cls.server.server_port}'

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        cls.temp.cleanup()

    def request(self, path, data=None, headers=None):
        raw = json.dumps(data).encode() if data is not None else None
        req = urllib.request.Request(self.base + path, data=raw, headers={'Content-Type': 'application/json', **(headers or {})})
        with urllib.request.urlopen(req) as response:
            return json.load(response)

    def test_demo_graph_and_missing_project(self):
        info = self.request('/api/config')
        self.assertTrue(info['samplePath'].endswith('tinydb'))
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.request('/api/open', {'path': 'Z:/missing-uml-demo'})
        self.assertEqual(error.exception.code, 400)

    def test_desktop_requires_token_and_uses_user_sample(self):
        sample = Path(self.temp.name) / '桌面 样例'
        sample.mkdir()
        with create_server(0, database=sample / 'test.db', sample_path=sample, desktop_token='test') as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                url = f'http://127.0.0.1:{server.server_port}/api/config'
                with self.assertRaises(urllib.error.HTTPError) as error:
                    urllib.request.urlopen(url)
                self.assertEqual(error.exception.code, 403)
                request = urllib.request.Request(url, headers={'X-DimScope-Desktop': 'test'})
                with urllib.request.urlopen(request) as response:
                    config = json.load(response)
                self.assertEqual(config['initialPath'], str(sample))
                self.assertTrue(config['sampleAvailable'])
                self.assertEqual(config['samplePath'], str(sample))
            finally:
                server.shutdown()
                thread.join()

    def test_reject_cross_origin_local_file_access(self):
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.request('/api/open', {'path': '.'}, {'Origin': 'https://example.com'})
        self.assertEqual(error.exception.code, 403)

    def test_never_serve_project_source_or_environment(self):
        for path in ('/backend/server.py', '/.conda/python.exe', '/api/graph?repo=unknown&sha=HEAD'):
            with self.assertRaises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(self.base + path)
            self.assertIn(error.exception.code, (400, 404))

    def test_canceled_browser_request_does_not_attempt_second_response(self):
        class ClosedTransport:
            def write(self, _):
                raise ConnectionAbortedError('browser canceled old commit')
        handler = self.server.RequestHandlerClass.__new__(self.server.RequestHandlerClass)
        handler.request_version = 'HTTP/1.1'
        handler.requestline = 'GET /api/graph HTTP/1.1'
        handler.wfile = ClosedTransport()
        handler.respond(200, {'commit': 'old'})


if __name__ == '__main__':
    unittest.main()
