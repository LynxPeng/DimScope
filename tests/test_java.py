import subprocess
import tempfile
import unittest
from pathlib import Path

from backend.architecture_source import Snapshot
from backend.history_analysis import HistoryAnalysis
from backend.history_store import project_key
from backend.java_analyzer import analyze_java
from backend.repository import Repository


class JavaTests(unittest.TestCase):
    def test_members_packages_and_distinct_uml_relations(self):
        graph = analyze_java({
            'src/main/java/lib/Api.java': 'package lib; public interface Api {}',
            'src/main/java/lib/Base.java': 'package lib; public class Base<T> {}',
            'src/main/java/lib/Item.java': 'package lib; public record Item(String name) {}',
            'src/main/java/app/Service.java': '''
                package app;
                import lib.Base;
                import lib.*;
                /** App service. */
                public final class Service extends Base<Item> implements Api {
                    private Item data;
                    Service(Item data) { this.data = data; }
                    public Item get(Item[] input) { return new Item("ok"); }
                    enum Status { READY, DONE; }
                }''',
        })
        nodes = {node['id']: node for node in graph['nodes']}
        service = nodes['app.Service']
        self.assertEqual(service['module'], 'app')
        self.assertEqual(service['docstring'], 'App service.')
        self.assertEqual(service['attributes'][0]['visibility'], '-')
        self.assertEqual([method['name'] for method in service['methods']], ['Service', 'get'])
        self.assertEqual(nodes['lib.Item']['attributes'][0]['name'], 'name')
        self.assertEqual(nodes['app.Service.Status']['declaration'], 'enum')
        self.assertEqual(nodes['lib.Api']['declaration'], 'interface')
        edges = {(edge['kind'], edge['target']): edge for edge in graph['edges']
                 if edge['source'] == 'app.Service'}
        self.assertEqual(set(edges), {('inherits', 'lib.Base'), ('implements', 'lib.Api'), ('references', 'lib.Item')})
        self.assertEqual(edges['implements', 'lib.Api']['evidence'][0]['line'], 6)
        self.assertGreater(service['layer'], nodes['lib.Base']['layer'])

    def test_type_resolution_without_guessing_by_global_simple_name(self):
        graph = analyze_java({
            'a/Item.java': 'package a; class Item {}',
            'b/Item.java': 'package b; class Item {}',
            'c/Chosen.java': 'package c; import a.Item; class Chosen extends Item {}',
            'c/Ambiguous.java': 'package c; import a.*; import b.*; class Ambiguous extends Item {}',
            'c/Missing.java': 'package c; import remote.Item; class Missing extends Item {}',
            'c/Local.java': 'package c; class Local<Item> { Item value; a.Item explicit; }',
        })
        relations = {(edge['source'], edge['target'], edge['kind']) for edge in graph['edges']}
        self.assertEqual(relations, {('c.Chosen', 'a.Item', 'inherits'), ('c.Local', 'a.Item', 'references')})
        self.assertEqual({d['classId'] for d in graph['diagnostics'] if d['kind'] == 'unresolved'},
                         {'c.Ambiguous', 'c.Missing'})

    def test_java_history_and_snapshot_include_every_source_in_a_package(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            def git(*args):
                return subprocess.check_output(['git', '-C', temp, *args], text=True).strip()
            git('init', '-b', 'main', '-q')
            git('config', 'user.name', 'Test')
            git('config', 'user.email', 'test@example.invalid')
            (root / 'Code.java').write_text('package app; class Code {}', encoding='utf-8')
            (root / 'Service.java').write_text('package app; class Service extends Code {}', encoding='utf-8')
            git('add', '.')
            git('commit', '-qm', 'initial Java')
            first = git('rev-parse', 'HEAD')
            (root / 'model.py').write_text('class PythonOnly: pass', encoding='utf-8')
            (root / 'Code.java').write_text('package app; class Code { int version; }', encoding='utf-8')
            git('add', '.')
            git('commit', '-qm', 'mixed')
            java = Repository(root, language='java')
            python = Repository(root, language='python')
            self.assertNotEqual(project_key(java), project_key(python))
            self.assertEqual({n['id'] for n in java.graph(first)['nodes']}, {'app.Code', 'app.Service'})
            self.assertEqual(java.graph(first)['nodes'][0]['attributes'], [])
            self.assertEqual(java.graph('HEAD')['nodes'][0]['attributes'][0]['name'], 'version')
            snapshot = Snapshot.from_repository(java)
            self.assertEqual(set(snapshot.modules), {'app'})
            self.assertEqual(snapshot.modules['app']['paths'], ['Code.java', 'Service.java'])
            self.assertIn('class Service', snapshot.call_tool('read_symbols', {'symbol_ids':['app.Service']})[0]['content'])
            context = HistoryAnalysis.start(java, project_key(java),
                                            {'id': 'base', 'payload': {'layers': [], 'assignments': []}},
                                            java.graph('HEAD'), [], 'replace')
            evidence = context.validate({
                'layers': [{'id': 'app', 'order': 0, 'name': '应用', 'responsibility': '构建应用'}],
                'assignments': [{'module_id': 'app', 'layer_id': 'app', 'reason': '源文件展示应用职责',
                                 'evidence': [{'path': 'Service.java', 'start_line': 1, 'end_line': 1}]}],
            })
            self.assertEqual(evidence['assignments'][0]['evidence'][0]['sha'], snapshot.commit)
            self.assertEqual([n['name'] for n in python.graph('HEAD')['nodes']], ['PythonOnly'])
            with self.assertRaisesRegex(ValueError, '同时包含'):
                Repository(root, language='auto').current()
