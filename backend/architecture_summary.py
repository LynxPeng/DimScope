"""Fit the initial architecture context without dropping any analysis target."""
import json
from collections import Counter, defaultdict


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':'))


def model_summary(summary, limit):
    """Return the richest complete target index that fits the configured budget."""
    full = encode(summary)
    if len(full) <= limit:
        return full

    modules = [*summary.get('modules', []), *summary.get('historical_modules', [])]
    targets = dict(summary.get('targets', {}))
    if not targets:
        targets = {module['id']: {'path': module['path']} for module in modules}
    anchors = targets.copy()
    for module in modules:
        target = targets.get(module['id'])
        if target is None or module.get('sha', summary['commit']) != target.get('sha', summary['commit']):
            continue
        # Send an indexed declaration line where available so most modules can
        # cite real evidence without one separate round trip per module.
        for symbol in [*module.get('classes', []), *module.get('functions', [])]:
            if symbol['path'] == target['path']:
                anchors[module['id']] = {**target, 'line': symbol['start_line']}
                break

    essential = {key: summary[key] for key in
                 ('commit', 'language', 'mode', 'module_ids', 'existing_layers', 'existing_assignments')
                 if key in summary}
    index = {**essential, 'targets': targets, 'summary_kind': 'target_index'}

    # Symbol IDs remain useful for read_symbols, and dependencies across modules
    # retain the architectural signal without repeating every class edge.
    symbol_modules = {}
    cards = []
    for module in modules:
        classes, functions = module.get('classes', []), module.get('functions', [])
        for symbol in classes + functions:
            symbol_modules[symbol['id']] = module['id']
        cards.append({
            'id': module['id'],
            **({'sha': module['sha']} if 'sha' in module else {}),
            'class_count': len(classes),
            'function_count': len(functions),
            'classes': [symbol['id'] for symbol in classes[:4]],
            'functions': [symbol['id'] for symbol in functions[:3]],
            **({'docstring': module['docstring'][:220]} if module.get('docstring') else {}),
        })

    dependencies = defaultdict(Counter)
    for relation in summary.get('relationships', []):
        source, target = (symbol_modules.get(relation[key]) for key in ('source', 'target'))
        if source is not None and target is not None and source != target:
            dependencies[source][target] += 1

    historical_classes = defaultdict(list)
    for symbol in summary.get('historical_classes', []):
        historical_classes[symbol['module_id']].append(symbol)

    compact = {
        **index, 'targets': anchors, 'summary_kind': 'module_overview', 'modules': cards,
        'module_dependencies': {source: dict(counts.most_common(5)) for source, counts in dependencies.items()},
        'historical_classes': {
            module: {'count': len(symbols), 'examples': [
                {key: symbol[key] for key in ('id', 'sha', 'path', 'start_line') if key in symbol}
                for symbol in symbols[:3]]}
            for module, symbols in historical_classes.items()},
        'context_files': summary.get('context_files', []),
    }
    for candidate in (compact, index):
        encoded = encode(candidate)
        if len(encoded) <= limit:
            return encoded
    return None
