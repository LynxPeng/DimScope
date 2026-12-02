import unittest

from backend.analyzer import analyze


class AnalyzerTests(unittest.TestCase):
    def test_cross_module_identity_members_and_evidence(self):
        graph = analyze({
            'pkg/__init__.py': 'from .base import Base\n',
            'pkg/base.py': 'class Base:\n    pass\n',
            'pkg/other.py': 'class Base:\n    pass\n',
            'pkg/app.py': 'from . import Base\nfrom .other import Base as Other\nclass App(Base):\n    item: Other\n    def run(self, value: Other) -> Base:\n        self.count = 1\n        return Base()\n',
        })
        nodes = {n['id']: n for n in graph['nodes']}
        self.assertEqual(set(nodes), {'pkg.base.Base', 'pkg.other.Base', 'pkg.app.App'})
        app = nodes['pkg.app.App']
        self.assertEqual({a['name'] for a in app['attributes']}, {'item', 'count'})
        self.assertEqual(app['methods'][0]['name'], 'run')
        self.assertTrue(any(e['source'] == app['id'] and e['target'] == 'pkg.base.Base' and e['kind'] == 'inherits' for e in graph['edges']))
        self.assertTrue(any(e['target'] == 'pkg.other.Base' and e['evidence'][0]['line'] == 4 for e in graph['edges']))
        self.assertGreater(app['layer'], nodes['pkg.base.Base']['layer'])

    def test_cycle_same_height_separate_nodes_and_determinism(self):
        sources = {'a.py': 'from b import B\nclass A:\n    b: B\n', 'b.py': 'from a import A\nclass B:\n    a: A\n', 'c.py': 'from a import A\nclass C:\n    a: A\n'}
        graph = analyze(sources)
        nodes = {n['id']: n for n in graph['nodes']}
        self.assertEqual(nodes['a.A']['layer'], nodes['b.B']['layer'])
        self.assertEqual(nodes['a.A']['cycle'], nodes['b.B']['cycle'])
        self.assertTrue(nodes['a.A']['cycle'])
        self.assertGreater(nodes['c.C']['layer'], nodes['a.A']['layer'])
        self.assertNotEqual(nodes['a.A']['position'], nodes['b.B']['position'])
        self.assertEqual(graph, analyze(dict(reversed(list(sources.items())))))

    def test_unresolved_base_and_syntax_error_visible(self):
        graph = analyze({'a.py': 'class A(factory()):\n    pass\n', 'broken.py': 'class :\n'})
        self.assertEqual(len(graph['nodes']), 1)
        self.assertEqual(graph['edges'], [])
        self.assertEqual({d['kind'] for d in graph['diagnostics']}, {'syntax', 'unresolved'})

    def test_forward_references_nested_classes_and_no_function_locals(self):
        graph = analyze({'pkg.py': 'class A:\n    class Inner:\n        ref: "B"\n    def method(self):\n        class Local:\n            pass\nclass B:\n    pass\n'})
        self.assertEqual({n['id'] for n in graph['nodes']}, {'pkg.A', 'pkg.A.Inner', 'pkg.B'})
        self.assertTrue(any(e['source'] == 'pkg.A.Inner' and e['target'] == 'pkg.B' for e in graph['edges']))

    def test_function_parameter_shadow_does_not_make_fake_constructor(self):
        graph = analyze({'a.py': 'class Thing:\n    pass\nclass User:\n    def use(self, Thing):\n        return Thing()\n'})
        self.assertFalse(graph['edges'])

    def test_local_import_and_reassigned_import_do_not_make_false_edges(self):
        graph = analyze({'a.py': 'class Thing:\n    pass\nclass User:\n    def f(self):\n        from other import Thing\n        return Thing()\n', 'other.py': 'class Thing:\n    pass\n', 'b.py': 'from a import Thing\nThing = factory()\nclass Child(Thing):\n    pass\n'})
        self.assertFalse(graph['edges'])
        self.assertTrue(any(d.get('classId') == 'b.Child' for d in graph['diagnostics']))

    def test_six_hundred_class_dependency_chain_does_not_overflow(self):
        source = '\n'.join(f'class C{i:03d}(C{i+1:03d}):\n    pass' for i in range(599)) + '\nclass C599:\n    pass\n'
        graph = analyze({'chain.py': source})
        nodes = {n['id']: n for n in graph['nodes']}
        self.assertEqual(nodes['chain.C000']['layer'], 0)
        self.assertEqual(nodes['chain.C599']['layer'], 0)
        self.assertEqual(len(graph['edges']), 599)
        self.assertFalse(nodes['chain.C000']['cycle'])

    def test_module_members_share_height_without_losing_internal_relations(self):
        graph = analyze({
            'storages.py': 'class Storage: pass\nclass JSONStorage(Storage): pass\nclass MemoryStorage(Storage): pass\nclass Unused: pass\n',
            'app.py': 'from storages import JSONStorage\nclass App:\n    storage: JSONStorage\nclass Helper: pass\n',
        })
        nodes = {n['id']: n for n in graph['nodes']}
        self.assertEqual({n['layer'] for n in graph['nodes'] if n['module'] == 'storages'}, {0})
        self.assertEqual({n['layer'] for n in graph['nodes'] if n['module'] == 'app'}, {1})
        self.assertEqual(len([e for e in graph['edges'] if e['kind'] == 'inherits']), 2)
        self.assertEqual(len(graph['edges']), 3)
        self.assertTrue(all(not n['cycle'] for n in nodes.values()))

    def test_module_cycle_can_exist_without_a_class_cycle(self):
        graph = analyze({
            'a.py': 'from b import B\nclass A:\n    ref: B\nclass Leaf: pass\n',
            'b.py': 'from a import Leaf\nclass B:\n    ref: Leaf\n',
            'c.py': 'from a import A\nclass C(A): pass\n',
        })
        nodes = {n['id']: n for n in graph['nodes']}
        for ident in ('a.A', 'a.Leaf', 'b.B'):
            self.assertEqual(nodes[ident]['layer'], 0)
            self.assertEqual(nodes[ident]['cycle'], ['a', 'b'])
        self.assertEqual(nodes['c.C']['layer'], 1)

    def test_six_hundred_module_dependency_chain_does_not_overflow(self):
        sources = {f'm{i:03d}.py': f'from m{i+1:03d} import C as Base\nclass C(Base): pass\n' for i in range(599)}
        sources['m599.py'] = 'class C: pass\n'
        graph = analyze(sources)
        self.assertEqual(graph['stats']['layers'], 600)


if __name__ == '__main__':
    unittest.main()
