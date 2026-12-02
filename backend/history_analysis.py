"""Frozen targets and bounded Git evidence for the two history analysis modes."""
import hashlib
import json
from functools import lru_cache

from .architecture_models import ArchitecturePlan, SupplementPlan, parse_plan
from .architecture_source import Snapshot


class HistoryAnalysis:
    def __init__(self, repo, project, manifest):
        self.repo, self.project, self.manifest = repo, project, manifest
        self.repository, self.scope, self.commit = str(repo.root), repo.scope, manifest['anchor']
        self.language = repo.language
        encoded = json.dumps([project, manifest], ensure_ascii=False, sort_keys=True).encode()
        self.input_id = self.fingerprint = hashlib.sha256(encoded).hexdigest()
        self.modules = manifest['targets']
        self.snapshot = lru_cache(maxsize=2)(self._load_snapshot)

    @classmethod
    def start(cls, repo, project, active, graph, symbols, mode):
        sha, paths = graph['commit'], graph['modulePaths']
        known = {a['module_id']: a for a in active['payload']['assignments']}
        if mode == 'supplement':
            modules = set(graph['pendingModules'])
        elif mode == 'replace':
            modules = set(paths) | set(known) | {item['module'] for item in symbols}
        else:
            raise ValueError('未知分层分析模式。')
        if not modules:
            raise ValueError('当前没有可分析的模块。')
        if len(modules) > 1500:
            raise ValueError('待分析模块超过 1500 个，请缩小项目范围。')

        module_sources = graph.get('moduleSourcePaths', {module: [path] for module, path in paths.items()})
        sources = {sha: {path for files in module_sources.values() for path in files}}
        targets = {module: {'sha': sha, 'path': path}
                   for module, path in paths.items() if module in modules}
        historical = []
        current_classes = {(node['module'], node['qualname']) for node in graph['nodes']}
        for item in symbols:
            module = item['module']
            if module not in modules:
                continue
            ref = {'sha': item['sha'], 'path': item['path']}
            if item['kind'] == 'module':
                targets.setdefault(module, ref)
            elif (module, item['name']) not in current_classes and mode == 'replace':
                historical.append({**item['summary'], **ref, 'module_id': module})
                sources.setdefault(ref['sha'], set()).add(ref['path'])
        if modules - targets.keys():
            raise ValueError('部分模块没有可用的历史源码来源。')
        for ref in targets.values():
            sources.setdefault(ref['sha'], set()).add(ref['path'])

        manifest = {
            'mode': mode, 'anchor': sha, 'base': active['id'],
            'targets': dict(sorted(targets.items())),
            'sources': {key: sorted(values) for key, values in sources.items() if values},
            'historicalClasses': historical,
            'layers': active['payload']['layers'],
            'knownAssignments': {module: a['layer_id'] for module, a in known.items()},
        }
        return cls(repo, project, manifest)

    def _load_snapshot(self, sha):
        paths = self.manifest['sources'].get(sha)
        if paths is None:
            raise ValueError('源码提交不在本次分析清单内。')
        return Snapshot.from_repository(self.repo, sha, paths=set(paths), include_context=sha == self.commit)

    def summary(self):
        m = self.manifest
        anchor = self.snapshot(self.commit).summary() if self.commit in m['sources'] else {}
        source_modules = []
        for module, ref in m['targets'].items():
            if ref['sha'] != self.commit:
                detail = self.snapshot(ref['sha']).modules.get(module)
                if detail is None:
                    raise ValueError(f'历史模块 {module} 无法解析。')
                source_modules.append({**detail, 'sha': ref['sha']})
        return {**anchor, 'commit': self.commit, 'mode': m['mode'], 'module_ids': list(self.modules),
                'targets': self.modules, 'existing_layers': m['layers'],
                'existing_assignments': m['knownAssignments'], 'historical_modules': source_modules,
                'historical_classes': m['historicalClasses']}

    def call_tool(self, name, args):
        if not isinstance(args, dict) or not isinstance(args.get('sha', self.commit), str):
            raise ValueError('源码工具需要有效的 SHA。')
        sha = args.get('sha', self.commit)
        result = self.snapshot(sha).call_tool(name, args)
        return {'sha': sha, 'result': result}

    def validate(self, data):
        plan = parse_plan(data, self.plan_schema)
        expected = set(self.modules)
        ids = [item.module_id for item in plan.assignments]
        if set(ids) != expected or len(ids) != len(expected):
            raise ValueError('目标模块必须完整且唯一。缺少：' + ', '.join(sorted(expected - set(ids)))[:1600])
        layers = {item.id: item for item in plan.layers}
        assigned = {item.layer_id for item in plan.assignments}
        if assigned - layers.keys():
            raise ValueError('方案引用了不存在的层。')
        existing = self.manifest['layers'] if self.manifest['mode'] == 'supplement' else []
        existing_ids = {layer['id'] for layer in existing}
        if len(layers.keys() - existing_ids) > 40:
            raise ValueError('每次最多新增 40 个架构层。')
        if layers.keys() - existing_ids - assigned:
            raise ValueError('新增层必须至少包含一个目标模块。')
        if existing:
            preserved = [item.id for item in sorted(layers.values(), key=lambda item: item.order)
                         if item.id in existing_ids]
            if preserved != [item['id'] for item in sorted(existing, key=lambda item: item['order'])]:
                raise ValueError('补充分层必须保留所有已有层及其相对顺序。')
            for item in existing:
                candidate = layers[item['id']]
                if (candidate.name, candidate.responsibility) != (item['name'], item['responsibility']):
                    raise ValueError('补充分层不能修改已有层的名称或职责。')

        for assignment in plan.assignments:
            own = self.modules[assignment.module_id]
            module = self.snapshot(own['sha']).modules.get(assignment.module_id)
            own_paths = module.get('paths', [own['path']]) if module else [own['path']]
            if not any((item.sha or self.commit) == own['sha'] and item.path in own_paths
                       for item in assignment.evidence):
                raise ValueError(f'{assignment.module_id} 缺少指定版本的本模块源码依据。')
            for item in assignment.evidence:
                item.sha = item.sha or self.commit
                snapshot = self.snapshot(item.sha)
                if item.path not in snapshot.files:
                    raise ValueError('源码依据不在本次分析清单内。')
                end = max(1, len(snapshot.files[item.path].splitlines()))
                if not item.start_line <= item.end_line <= end:
                    raise ValueError('源码依据的行号无效。')
        return plan.model_dump(exclude_none=True)

    @property
    def plan_schema(self):
        return SupplementPlan if self.manifest['mode'] == 'supplement' else ArchitecturePlan
