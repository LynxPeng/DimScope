import json
import unittest

from backend.architecture_source import Snapshot
from backend.model_config import ModelConfig
from test_architecture import sample_plan


def tool_call(name, arguments, ident='call_1'):
    return {'role': 'assistant', 'content': None, 'tool_calls': [
        {'id': ident, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(arguments)}}]}


class FakeModel:
    def __init__(self, messages):
        self.messages = list(messages)
        self.calls = []

    def complete(self, messages, tools, final=False):
        self.calls.append({'messages': list(messages), 'tools': tools, 'final': final})
        reply = self.messages.pop(0) if len(self.messages) > 1 else self.messages[0]
        return reply, {'prompt_tokens': 10, 'completion_tokens': 5}


class AgentTests(unittest.TestCase):
    def setUp(self):
        self.snapshot = Snapshot.from_sources({'app.py': 'class Application:\n    pass\n'})

    def test_deepseek_does_not_fall_back_to_unrelated_openai_credentials(self):
        import os
        from unittest.mock import patch
        original = os.getenv
        values = {'DEEPSEEK_API_KEY': '', 'OPENAI_API_KEY': 'unrelated-key', 'UML_API_KEY': ''}
        with patch('backend.model_config.os.getenv', side_effect=lambda key, default=None: values.get(key, original(key, default))):
            self.assertFalse(ModelConfig.load().api_key)

    def test_tool_roundtrip_and_validated_output(self):
        from backend.architecture_agent import analyze_architecture
        fake = FakeModel([tool_call('read_file', {'path': 'app.py', 'start_line': 1, 'end_line': 2}),
                          tool_call('submit_architecture', sample_plan(self.snapshot), 'call_2')])
        events = []
        result = analyze_architecture(self.snapshot, ModelConfig(), fake, events.append)
        self.assertEqual(result['status'], 'complete')
        self.assertEqual(result['requests'], 2)
        self.assertEqual(result['tool_calls'], 2)
        self.assertEqual(fake.calls[1]['messages'][-1]['role'], 'tool')
        self.assertEqual(result['usage']['prompt_tokens'], 20)

    def test_invalid_plan_is_repairable_but_never_exceeds_request_limit(self):
        from backend.architecture_agent import analyze_architecture
        bad = sample_plan(self.snapshot); bad['assignments'] = []
        fake = FakeModel([tool_call('submit_architecture', bad)])
        result = analyze_architecture(self.snapshot, ModelConfig(max_requests=2), fake)
        self.assertEqual(result['status'], 'incomplete')
        self.assertEqual(len(fake.calls), 2)
        self.assertTrue(fake.calls[-1]['final'])
        self.assertNotIn('plan', result)

    def test_default_budget_allows_28_analysis_requests_and_two_submission_requests(self):
        from backend.architecture_agent import analyze_architecture
        invalid = sample_plan(self.snapshot)
        invalid['assignments'] = []
        fake = FakeModel([
            *[{'role': 'assistant', 'content': '继续分析'} for _ in range(28)],
            tool_call('submit_architecture', invalid, 'draft'),
            tool_call('submit_architecture', sample_plan(self.snapshot), 'repair'),
        ])
        result = analyze_architecture(self.snapshot, ModelConfig(), fake)
        self.assertEqual(result['status'], 'complete')
        self.assertEqual(result['requests'], 30)
        self.assertEqual([call['final'] for call in fake.calls], [False] * 28 + [True, True])

    def test_large_project_sends_all_targets_within_budget_and_can_read_details(self):
        from backend.architecture_agent import analyze_architecture
        members = ''.join(f'    def method_{i}(self, argument: str) -> str: return argument\n' for i in range(80))
        snapshot = Snapshot.from_sources({
            'app.py': 'from storage import Storage\nclass Application:\n    storage: Storage\n' + members,
            'storage.py': 'class Storage:\n' + members,
            'empty.py': '# module has no classes\n',
        })
        limit = 1800
        self.assertGreater(len(json.dumps(snapshot.summary())), limit)
        fake = FakeModel([
            tool_call('get_module_details', {'module_id': 'storage'}),
            tool_call('submit_architecture', sample_plan(snapshot), 'call_2'),
        ])
        result = analyze_architecture(snapshot, ModelConfig(max_summary_chars=limit), fake)
        self.assertEqual(result['status'], 'complete')
        self.assertEqual(result['requests'], 2)
        sent = fake.calls[0]['messages'][1]['content']
        self.assertLessEqual(len(sent), limit)
        summary = json.loads(sent)
        self.assertEqual(set(summary['module_ids']), {'app', 'storage', 'empty'})
        self.assertEqual(summary['targets']['storage'], {'path': 'storage.py', 'line': 1})
        self.assertIn('storage', summary['module_dependencies']['app'])
        self.assertIn('method_79', fake.calls[1]['messages'][-1]['content'])

    def test_budget_too_small_for_targets_does_not_drop_modules_or_call_provider(self):
        from backend.architecture_agent import analyze_architecture
        fake = FakeModel([])
        result = analyze_architecture(self.snapshot, ModelConfig(max_summary_chars=5), fake)
        self.assertEqual(result['status'], 'incomplete')
        self.assertEqual(fake.calls, [])

    def test_tool_batch_cannot_exceed_budget(self):
        from backend.architecture_agent import analyze_architecture
        reply = tool_call('read_file', {'path': 'app.py', 'start_line': 1, 'end_line': 2})
        reply['tool_calls'] *= 5
        fake = FakeModel([reply])
        result = analyze_architecture(self.snapshot, ModelConfig(max_requests=2, max_tool_calls=2), fake)
        self.assertLessEqual(result['tool_calls'], 2)
        self.assertNotEqual(result['status'], 'complete')

    def test_provider_failure_is_sanitized(self):
        from backend.architecture_agent import analyze_architecture
        class Broken:
            def complete(self, *args, **kwargs):
                raise RuntimeError('secret-key-should-not-leak')
        result = analyze_architecture(self.snapshot, ModelConfig(), Broken())
        self.assertEqual(result['status'], 'failed')
        self.assertNotIn('secret-key', json.dumps(result))

    def test_failed_database_status_write_still_has_terminal_job_status(self):
        import tempfile
        import time
        from pathlib import Path
        from unittest.mock import patch
        from backend.architecture_store import ArchitectureStore
        from backend.architecture_jobs import ArchitectureJobs
        with tempfile.TemporaryDirectory() as temp:
            store = ArchitectureStore(Path(temp) / 'db.sqlite')
            manager = ArchitectureJobs(store, ModelConfig(), lambda _: FakeModel([tool_call('submit_architecture', sample_plan(self.snapshot))]))
            with patch.object(store, 'update_run', side_effect=OSError('disk full')):
                job = manager.start(self.snapshot)
                for _ in range(100):
                    if manager.active is None:
                        break
                    time.sleep(.01)
            self.assertEqual(manager.get_run(job['id'])['status'], 'failed')


if __name__ == '__main__':
    unittest.main()
