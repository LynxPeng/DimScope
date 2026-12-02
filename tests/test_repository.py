import subprocess
import tempfile
import unittest
from pathlib import Path

from backend.repository import Repository


class RepositoryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.git('init', '-b', 'main')
        self.git('config', 'user.name', 'Demo Test')
        self.git('config', 'user.email', 'demo@example.invalid')
        (self.root / 'a.py').write_text('class A:\n    pass\n')
        self.git('add', '.')
        self.git('commit', '-m', 'first')
        self.first = self.git('rev-parse', 'HEAD').strip()
        (self.root / 'a.py').write_text('class A:\n    pass\nclass B(A):\n    pass\n')
        self.git('commit', '-am', 'second')
        self.second = self.git('rev-parse', 'HEAD').strip()

    def tearDown(self):
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.check_output(['git', '-C', str(self.root), *args], text=True, stderr=subprocess.DEVNULL)

    def test_snapshot_tracks_commit_preserves_dirty_worktree(self):
        (self.root / 'a.py').write_text('dirty syntax!')
        repo = Repository(str(self.root))
        first = repo.graph(self.first)
        second = repo.graph(self.second)
        self.assertEqual(len(first['nodes']), 1)
        self.assertEqual(len(second['nodes']), 2)
        self.assertEqual(first['commit'], self.first)
        self.assertEqual((self.root / 'a.py').read_text(), 'dirty syntax!')
        commits = repo.commits()['commits']
        self.assertEqual(commits[0]['parents'], [self.first])
        self.assertEqual(self.git('rev-parse', 'HEAD').strip(), self.second)

    def test_invalid_revision_and_source_scope(self):
        repo = Repository(str(self.root))
        with self.assertRaises(ValueError):
            repo.graph('--all')
        with self.assertRaises(ValueError):
            Repository(str(self.root), '../outside')

    def test_merge_commit_keeps_both_real_parents(self):
        self.git('checkout', '-b', 'feature', self.first)
        (self.root / 'feature.py').write_text('class Feature:\n    pass\n')
        self.git('add', '.')
        self.git('commit', '-m', 'feature')
        feature = self.git('rev-parse', 'HEAD').strip()
        self.git('checkout', 'main')
        self.git('merge', '--no-ff', 'feature', '-m', 'merge feature')
        repo = Repository(str(self.root))
        merge = repo.commits()['commits'][0]
        self.assertEqual(merge['parents'], [self.second, feature])
        self.assertEqual(len(repo.graph(merge['sha'])['nodes']), 3)


if __name__ == '__main__':
    unittest.main()
