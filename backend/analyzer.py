"""Conservative, two-pass source analysis. Never imports analyzed code."""
import ast
import hashlib
import math
from collections import defaultdict
from pathlib import PurePosixPath


def module_name(path):
    parts = list(PurePosixPath(path).with_suffix('').parts)
    if parts[0] == 'src':
        parts.pop(0)
    if parts[-1] == '__init__':
        parts.pop()
    return '.'.join(parts)


def expression(node):
    return ast.unparse(node) if node is not None else ''


def dotted(node):
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        root = dotted(node.value)
        return f'{root}.{node.attr}' if root else ''
    return ''


def scope_nodes(node):
    """Walk a scope, without attributing nested classes/functions to its owner."""
    for child in ast.iter_child_nodes(node):
        yield child
        if not isinstance(child, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            yield from scope_nodes(child)


def imports_for(tree, module, package):
    result = {}
    for node in scope_nodes(tree):
        if isinstance(node, ast.Import):
            for item in node.names:
                result[item.asname or item.name.split('.')[0]] = item.name if item.asname else item.name.split('.')[0]
        elif isinstance(node, ast.ImportFrom):
            prefix = module.split('.') if package else module.split('.')[:-1]
            if node.level:
                prefix = prefix[:len(prefix) - node.level + 1]
                origin = '.'.join(prefix + ([node.module] if node.module else []))
            else:
                origin = node.module or ''
            for item in node.names:
                if item.name != '*':
                    result[item.asname or item.name] = '.'.join(filter(None, [origin, item.name]))
    return result


def analyze(sources):
    modules, classes, diagnostics = {}, {}, []
    for path, source in sorted(sources.items()):
        try:
            tree = ast.parse(source, filename=path)
        except (SyntaxError, ValueError) as exc:
            diagnostics.append({'kind': 'syntax', 'path': path, 'line': getattr(exc, 'lineno', 1), 'message': str(exc)})
            continue
        mod = module_name(path)
        rebound = {n.id for n in scope_nodes(tree) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}
        rebound.update(n.name for n in scope_nodes(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)))
        modules[mod] = {'tree': tree, 'path': path, 'imports': imports_for(tree, mod, path.endswith('__init__.py')), 'rebound': rebound}

        def collect(body, prefix=''):
            for stmt in body:
                if isinstance(stmt, ast.ClassDef):
                    qual = prefix + stmt.name
                    ident = '.'.join(filter(None, [mod, qual]))
                    classes[ident] = {'ast': stmt, 'module': mod, 'qualname': qual, 'path': path}
                    collect(stmt.body, qual + '.')
                elif isinstance(stmt, (ast.If, ast.Try)):
                    collect(stmt.body, prefix)
                    collect(stmt.orelse, prefix)
        collect(tree.body)
    if len(classes) > 600:
        raise ValueError('Demo 最多分析 600 个类，请缩小源码子目录。')

    def resolve(name, mod, qual=''):
        if not name:
            return None
        # Re-export chains, e.g. from package import Storage.
        def follow(candidate, seen):
            if candidate in classes:
                return candidate
            if candidate in seen:
                return None
            seen.add(candidate)
            parts = candidate.split('.')
            for split in range(len(parts) - 1, 0, -1):
                owner = '.'.join(parts[:split])
                tail = parts[split:]
                target = modules.get(owner, {}).get('imports', {}).get(tail[0])
                if target:
                    return follow('.'.join([target] + tail[1:]), seen)
            return None
        root, *rest = name.split('.')
        if root in modules[mod]['rebound']:
            return None
        imported = modules[mod]['imports'].get(root)
        if imported:
            return follow('.'.join([imported] + rest), set())
        scope = qual.split('.')[:-1]
        while scope:
            found = follow('.'.join([mod] + scope + [name]), set())
            if found:
                return found
            scope.pop()
        return follow('.'.join(filter(None, [mod, name])), set())

    nodes, edges = [], {}
    for ident, info in sorted(classes.items()):
        cls, mod, path = info['ast'], info['module'], info['path']
        attrs, methods = {}, []

        def add_relation(ref, kind, line, reason, unresolved=False):
            target = resolve(ref, mod, info['qualname'])
            if target:
                if target == ident:
                    return
                key = (ident, target, kind)
                edge = edges.setdefault(key, {'source': ident, 'target': target, 'kind': kind, 'evidence': []})
                evidence = {'path': path, 'line': line, 'expression': ref, 'reason': reason}
                if evidence not in edge['evidence']:
                    edge['evidence'].append(evidence)
            elif unresolved and ref not in {'object', 'ABC', 'dict', 'list', 'tuple', 'Exception', 'Generic', 'Protocol'}:
                diagnostics.append({'kind': 'unresolved', 'path': path, 'line': line, 'message': f'{ident}: 无法静态确定 {ref}', 'classId': ident})

        def annotation(node, line):
            if node is None:
                return
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                try:
                    node = ast.parse(node.value, mode='eval').body
                except SyntaxError:
                    return
            if isinstance(node, ast.Attribute):
                add_relation(dotted(node), 'references', line, '类型注解')
            elif isinstance(node, ast.Name):
                add_relation(node.id, 'references', line, '类型注解')
            else:
                for child in ast.iter_child_nodes(node):
                    annotation(child, line)

        for base in cls.bases:
            ref = dotted(base.value if isinstance(base, ast.Subscript) else base) or expression(base)
            add_relation(ref, 'inherits', base.lineno, '继承', unresolved=True)

        def scan(body, function=False, shadowed=None):
            shadowed = shadowed or set()
            for stmt in body:
                if isinstance(stmt, ast.ClassDef):
                    continue
                if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    if function:
                        continue
                    args = stmt.args
                    all_args = args.posonlyargs + args.args + args.kwonlyargs
                    all_args += [a for a in (args.vararg, args.kwarg) if a]
                    decorators = [expression(d) for d in stmt.decorator_list]
                    methods.append({'name': stmt.name, 'signature': f'{stmt.name}({expression(args)})' + (f' → {expression(stmt.returns)}' if stmt.returns else ''), 'line': stmt.lineno, 'decorators': decorators, 'async': isinstance(stmt, ast.AsyncFunctionDef)})
                    for arg in all_args:
                        annotation(arg.annotation, arg.lineno)
                    annotation(stmt.returns, stmt.lineno)
                    locals_ = {a.arg for a in all_args}
                    for child in scope_nodes(stmt):
                        if isinstance(child, ast.Name) and isinstance(child.ctx, ast.Store):
                            locals_.add(child.id)
                        elif isinstance(child, (ast.Import, ast.ImportFrom)):
                            locals_.update(a.asname or a.name.split('.')[0] for a in child.names)
                    scan(stmt.body, True, locals_)
                    continue
                targets = []
                if isinstance(stmt, ast.AnnAssign):
                    targets = [stmt.target]
                    annotation(stmt.annotation, stmt.lineno)
                elif isinstance(stmt, ast.Assign):
                    targets = stmt.targets
                for target in targets:
                    name = target.id if isinstance(target, ast.Name) and not function else ''
                    if isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name) and target.value.id == 'self':
                        name = target.attr
                    if name:
                        annotation_text = expression(stmt.annotation) if isinstance(stmt, ast.AnnAssign) else ''
                        old = attrs.get(name, {})
                        attrs[name] = {'name': name, 'type': annotation_text or old.get('type', ''), 'line': old.get('line', stmt.lineno)}
                # Examine calls/references in expressions only; nested statement bodies
                # are processed recursively so function-local scopes stay isolated.
                for child in ast.iter_child_nodes(stmt):
                    if isinstance(child, ast.expr):
                        for sub in ast.walk(child):
                            if isinstance(sub, ast.Call):
                                ref = dotted(sub.func)
                                if ref and ref.split('.')[0] not in shadowed:
                                    add_relation(ref, 'references', sub.lineno, '构造或类引用')
                            elif not function and isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Load):
                                add_relation(sub.id, 'references', sub.lineno, '类属性引用')
                for field in ('body', 'orelse', 'finalbody'):
                    nested = getattr(stmt, field, [])
                    if isinstance(nested, list):
                        scan(nested, function, shadowed)
                if isinstance(stmt, ast.Try):
                    for handler in stmt.handlers:
                        scan(handler.body, function, shadowed)
        scan(cls.body)
        fingerprint = hashlib.sha256(ast.dump(cls, include_attributes=False).encode()).hexdigest()[:16]
        nodes.append({'id': ident, 'name': cls.name, 'qualname': info['qualname'], 'module': mod, 'path': path, 'line': cls.lineno, 'endLine': cls.end_lineno, 'attributes': list(attrs.values()), 'methods': methods, 'docstring': ast.get_docstring(cls) or '', 'fingerprint': fingerprint})
    edge_list = sorted(edges.values(), key=lambda e: (e['source'], e['target'], e['kind']))
    layers(nodes, edge_list)
    return {'nodes': nodes, 'edges': edge_list, 'diagnostics': diagnostics,
            'modulePaths': {mod: info['path'] for mod, info in modules.items()},
            'stats': {'files': len(sources), 'classes': len(nodes), 'edges': len(edge_list), 'layers': max((n['layer'] for n in nodes), default=-1) + 1}}


def layers(nodes, edges):
    """Aggregate resolved class relations by module, then layer the module DAG.

    Internal class edges remain in the graph but do not raise their module.
    cycle contains module names, not a claim of a cycle for each member class.
    """
    module_of = {n['id']: n['module'] for n in nodes}
    adjacency = {n['module']: set() for n in nodes}
    for edge in edges:
        source, target = module_of[edge['source']], module_of[edge['target']]
        if source != target:
            adjacency[source].add(target)
    indices, low, stack, on_stack, components = {}, {}, [], set(), []

    def visit(v):
        indices[v] = low[v] = len(indices)
        stack.append(v)
        on_stack.add(v)
        for w in sorted(adjacency[v]):
            if w not in indices:
                visit(w)
                low[v] = min(low[v], low[w])
            elif w in on_stack:
                low[v] = min(low[v], indices[w])
        if low[v] == indices[v]:
            group = []
            while True:
                w = stack.pop()
                on_stack.remove(w)
                group.append(w)
                if w == v:
                    break
            components.append(sorted(group))
    for ident in adjacency:
        if ident not in indices:
            visit(ident)
    owner = {v: i for i, group in enumerate(components) for v in group}
    # Tarjan emits sink components first. Iteration avoids a second recursive
    # traversal whose generator frames can overflow within the 600-class limit.
    depths = {}
    for i, group in enumerate(components):
        deps = {owner[w] for v in group for w in adjacency[v] if owner[w] != i}
        depths[i] = max((depths[d] + 1 for d in deps), default=0)
    by_layer = defaultdict(list)
    for node in nodes:
        i = owner[node['module']]
        node['layer'] = depths[i]
        node['cycle'] = components[i] if len(components[i]) > 1 else []
        by_layer[node['layer']].append(node)
    for layer, group in by_layer.items():
        columns = max(2, math.ceil(math.sqrt(len(group))))
        rows = math.ceil(len(group) / columns)
        for index, node in enumerate(group):
            node['position'] = [(index % columns - (columns - 1) / 2) * 6.5, layer * 5.2 + 1.8, (index // columns - (rows - 1) / 2) * 5.2]
