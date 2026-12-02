"""Run the real provider once and persist a preview draft, never auto-apply."""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.architecture_agent import analyze_architecture
from backend.architecture_source import Snapshot
from backend.architecture_store import ArchitectureStore
from backend.model_config import ModelConfig, ROOT
from backend.repository import Repository

parser = argparse.ArgumentParser()
parser.add_argument('repo')
parser.add_argument('--scope', default='')
parser.add_argument('--database', default=str(ROOT / 'data' / 'architecture.db'))
args = parser.parse_args()
snapshot = Snapshot.from_repository(Repository(args.repo, args.scope))
config = ModelConfig.load()
store = ArchitectureStore(args.database)
current = store.current(snapshot.input_id)
if current['draft'] or current['applied']:
    print(json.dumps({'reused': True, 'input_id': snapshot.input_id}))
    raise SystemExit(0)
run = store.create_run(snapshot, config.model)
def progress(data):
    store.update_run(run['id'], 'running', data)
    print(json.dumps({k: data.get(k) for k in ('stage', 'requests', 'tool_calls')}, ensure_ascii=False), flush=True)
result = analyze_architecture(snapshot, config, progress=progress)
if result['status'] == 'complete':
    draft = store.save_draft(run['id'], result['plan'])
    store.update_run(run['id'], 'ready', {k: v for k, v in result.items() if k != 'plan'})
    print(json.dumps({'status': 'ready', 'plan_id': draft['id'], 'commit': snapshot.commit,
                      'modules': len(snapshot.modules), 'classes': len(snapshot.graph['nodes']),
                      'layers': [l['name'] for l in result['plan']['layers']],
                      'requests': result['requests'], 'tool_calls': result['tool_calls'], 'usage': result['usage']}, ensure_ascii=False))
else:
    store.update_run(run['id'], result['status'], result)
    print(json.dumps(result, ensure_ascii=False))
    raise SystemExit(1)
