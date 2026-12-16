"""Repository state pinned to a commit, independent of the HTTP transport."""
import threading

from .architecture_models import validate_plan
from .architecture_source import Snapshot
from .city_timeline import build_timeline
from .history_analysis import HistoryAnalysis
from .history_store import baseline_plan, project_key


class ProjectSession:
    def __init__(self, repo, head, history, jobs):
        self.repo, self.head, self.project = repo, head, project_key(repo)
        self.history, self.store, self.jobs = history, history.store, jobs
        self.refs = repo.history_refs(head)
        self._lock = threading.Lock()
        self._snapshot = self._city = None

    @property
    def snapshot(self):
        with self._lock:
            if self._snapshot is None:
                self._snapshot = Snapshot.from_repository(self.repo, self.head)
            return self._snapshot

    def revision(self, sha):
        if sha in ('HEAD', self.head):
            return self.head
        resolved = self.repo.history_sha(sha, self.refs)
        self.repo.check_scope(resolved)
        return resolved

    def commits(self, offset, limit, refresh):
        with self._lock:
            refs = self.repo.history_refs(self.repo.resolve('HEAD')) if refresh else self.refs
            page = self.repo.history_page(refs, offset, limit)
            self.refs = refs
            return page

    def timeline(self, sample):
        with self._lock:
            if self._city is None or self._city[0] != sample:
                self._city = (sample, build_timeline(self.repo, sample, head=self.head))
            return self._city[1]

    def ensure_baseline(self):
        if self.history.active(self.project):
            return
        graph = self.repo.graph(self.head)
        applied = None
        if self.store.has_applied_snapshot(str(self.repo.root), self.repo.scope, self.head):
            applied = self.store.current(self.snapshot.input_id)['applied']
        self.history.initialize(self.project, graph, applied)
        self.history.project_graph(self.project, graph)

    def graph(self, sha):
        commit = self.revision(sha)
        self.ensure_baseline()
        return self.history.project_graph(self.project, self.repo.graph(commit))

    def current(self, historical, sha):
        if historical:
            commit = self.revision(sha)
            run, draft = self.history.current(self.project)
            active = self.history.active(self.project)
            if draft:
                manifest = self.history.manifest(draft['run_id'])
                draft = {**draft, 'mode': manifest['mode'], 'anchor': manifest['anchor']}
            result = {'commit': commit, 'input_id': active['id'], 'baselineId': active['id'],
                      'module_ids': sorted(self.repo.graph(commit)['modulePaths']), 'draft': draft,
                      'applied': baseline_plan(active) if active['plan_id'] else None}
        else:
            snapshot = self.snapshot
            result = dict(self.store.current(snapshot.input_id), input_id=snapshot.input_id,
                          commit=snapshot.commit, module_ids=list(snapshot.modules))
            run = result['run'] and result['run']['id']
        return dict(result, run=self.jobs.get_run(run) if run else None, model=self.jobs.config.public())

    def source(self, historical, plan, sha, path, line):
        if historical:
            active = self.history.active(self.project)
            if plan != (active['plan_id'] or active['id']):
                active = self.store.get_history_plan(plan, self.project)
            evidence = (e for item in active['payload']['assignments'] for e in item['evidence'])
            if not any((e.get('sha'), e['path'], e['start_line']) == (sha, path, line) for e in evidence):
                raise ValueError('未找到该方案的源码依据。')
            snapshot = Snapshot.from_repository(self.repo, sha, paths={path}, allow_empty=True)
        else:
            snapshot = self.snapshot
        result = snapshot.call_tool('read_file', {'path': path, 'start_line': max(1, line-3), 'end_line': line+25})
        return dict(result, sha=sha) if historical else result

    def job(self, historical, ident):
        if historical and not self.history.owns_run(ident, self.project):
            raise ValueError('任务不属于当前项目。')
        run = self.jobs.get_run(ident)
        if not historical and run['input_id'] != self.snapshot.input_id:
            raise ValueError('任务不属于当前项目。')
        return run

    def analyze(self, historical, data):
        if not historical:
            return self.jobs.start(self.snapshot)
        graph = self.history.project_graph(self.project, self.repo.graph(self.revision(data.get('sha', self.head))))
        active = self.history.active(self.project)
        if active['id'] != graph['baselineId']:
            raise ValueError('分层基准已变化，请重试分析。')
        context = HistoryAnalysis.start(self.repo, self.project, active, graph,
                                        self.history.symbols(self.project), data.get('mode'))
        return self.jobs.start(context)

    def update_plan(self, historical, ident, action):
        if not historical:
            snapshot = self.snapshot
            if action == 'discard':
                return self.store.discard(ident, snapshot.input_id)
            validate_plan(self.store.get_plan(ident, snapshot.input_id)['payload'], snapshot)
            return self.store.apply(ident, snapshot.input_id)

        plan = self.store.get_history_plan(ident, self.project)
        if action == 'discard':
            return self.store.discard(ident, plan['input_id'])
        manifest = self.history.manifest(plan['run_id'])
        active = self.history.active(self.project)
        if active['plan_id'] == ident:
            return baseline_plan(active)
        if active['id'] != manifest['base']:
            raise ValueError('分层基准已变化，请重新分析。')
        payload = HistoryAnalysis(self.repo, self.project, manifest).validate(plan['payload'])
        return baseline_plan(self.history.apply(self.project, plan, manifest, payload))
