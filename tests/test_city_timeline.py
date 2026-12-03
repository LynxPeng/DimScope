import subprocess
import tempfile
import unittest
from pathlib import Path

from backend.city_timeline import build_timeline
from backend.repository import Repository


class CityTimelineTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.git('init', '-b', 'main')
        self.git('config', 'user.name', 'Demo Test')
        self.git('config', 'user.email', 'demo@example.invalid')

    def tearDown(self):
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.check_output(['git', '-C', str(self.root), *args], text=True, stderr=subprocess.DEVNULL)

    def commit(self, message):
        self.git('add', '.')
        self.git('commit', '-m', message)
        return self.git('rev-parse', 'HEAD').strip()

    def java_fixture(self):
        src = self.root / 'src' / 'com' / 'demo'
        src.mkdir(parents=True)
        (src / 'A.java').write_text('package com.demo;\npublic class A {\n    int x;\n    public void run() {}\n}\n')
        first = self.commit('first')
        (src / 'B.java').write_text('package com.demo;\npublic class B extends A {\n    public void extra() {}\n}\n')
        (src / 'A.java').write_text('package com.demo;\npublic class A {\n    int x;\n    int y;\n    public void run() {}\n    public void stop() {}\n}\n')
        second = self.commit('second')
        (src / 'B.java').unlink()
        third = self.commit('third')
        return first, second, third

    def test_events_and_metrics_follow_commits(self):
        self.java_fixture()
        data = build_timeline(Repository(str(self.root), language='java'))
        self.assertEqual(data['meta']['commitCount'], 3)
        self.assertEqual(data['meta']['classCount'], 2)
        self.assertEqual(data['meta']['pkgPrefix'], 'com.demo')
        first, second, third = data['timeline']
        self.assertEqual(first['added'], ['com.demo.A'])
        self.assertEqual(first['modified'], [])
        self.assertEqual(second['added'], ['com.demo.B'])
        self.assertEqual(second['modified'], ['com.demo.A'])
        self.assertEqual(third['removed'], ['com.demo.B'])
        self.assertEqual(second['classes']['com.demo.A'], [2, 2, 6])
        self.assertGreater(second['churn'], 0)
        self.assertEqual(data['registry']['com.demo.B']['last'], 1)
        self.assertEqual(data['registry']['com.demo.A']['touches'], 2)
        self.assertEqual(data['timeline'][1]['edges'], [['com.demo.B', 'com.demo.A', 'inherits']])

    def test_sampling_keeps_endpoints(self):
        self.java_fixture()
        repo = Repository(str(self.root), language='java')
        full = build_timeline(repo)
        sampled = build_timeline(repo, sample=2)
        self.assertEqual(sampled['meta']['commitCount'], 2)
        self.assertTrue(sampled['meta']['sampled'])
        self.assertEqual(sampled['commits'][0]['sha'], full['commits'][0]['sha'])
        self.assertEqual(sampled['commits'][-1]['sha'], full['commits'][-1]['sha'])
        self.assertNotIn('com.demo.B', sampled['timeline'][-1]['classes'])
        self.assertNotIn('com.demo.B', sampled['registry'])
        self.assertGreater(sampled['timeline'][-1]['churn'], 0)

    def test_python_repository_supported(self):
        (self.root / 'shop.py').write_text('class Order:\n    def total(self):\n        return 1\n')
        self.commit('first')
        (self.root / 'shop.py').write_text('class Order:\n    def total(self):\n        return 1\n    def refund(self):\n        return 2\n')
        self.commit('second')
        data = build_timeline(Repository(str(self.root)))
        self.assertEqual(data['meta']['language'], 'python')
        self.assertEqual(data['timeline'][1]['modified'], ['shop.Order'])
        self.assertEqual(data['timeline'][1]['classes']['shop.Order'][0], 2)

    def test_empty_repository_raises(self):
        with self.assertRaises(ValueError):
            build_timeline(Repository(str(self.root)))


if __name__ == '__main__':
    unittest.main()