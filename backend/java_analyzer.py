"""Parse Java source into the same graph used by the UML scene."""
import hashlib
import re
from collections import defaultdict

from tree_sitter import Language, Parser
import tree_sitter_java

from .analyzer import layers


JAVA = Language(tree_sitter_java.language())
DECLARATIONS = {
    'class_declaration': 'class', 'interface_declaration': 'interface',
    'enum_declaration': 'enum', 'record_declaration': 'record',
    'annotation_type_declaration': 'annotation',
}
METHODS = {'method_declaration', 'constructor_declaration', 'compact_constructor_declaration',
           'annotation_type_element_declaration'}
TYPE_NAMES = {'type_identifier', 'scoped_type_identifier'}


def text(node):
    return node.text.decode('utf-8') if node is not None else ''


def line(node):
    return node.start_point.row + 1


def named(node, kind):
    return next((child for child in node.named_children if child.type == kind), None)


def qualified(*parts):
    return '.'.join(part for part in parts if part)


def dotted(node):
    return re.sub(r'\s+', '', text(node))


def unadorned_type(node):
    if node.type == 'generic_type':
        return unadorned_type(node.named_children[0])
    if node.type in TYPE_NAMES:
        return re.sub(r'\s+', '', text(node))
    return ''


def type_parameters(node):
    params = node.child_by_field_name('type_parameters')
    return {text(name) for param in params.named_children
            if (name := named(param, 'type_identifier')) is not None} if params else set()


def body_members(node):
    body = node.child_by_field_name('body')
    if body is None:
        return
    for child in body.named_children:
        if child.type == 'enum_body_declarations':
            yield from child.named_children
        else:
            yield child


def visibility(node, default='~'):
    modifiers = named(node, 'modifiers')
    if modifiers:
        values = {'public': '+', 'protected': '#', 'private': '-'}
        for child in modifiers.children:
            if child.type in values:
                return values[child.type]
    return default


def documentation(node):
    previous = node.prev_named_sibling
    raw = text(previous)
    if not raw.startswith('/**'):
        return ''
    return '\n'.join(re.sub(r'^\s*\*\s?', '', row).strip() for row in raw[3:-2].splitlines()).strip()


def parameters_as_fields(node):
    params = node.child_by_field_name('parameters')
    if params is None:
        return
    for parameter in params.named_children:
        variable = parameter
        dtype = parameter.child_by_field_name('type')
        suffix = ''
        if parameter.type == 'spread_parameter':
            variable = named(parameter, 'variable_declarator')
            dtype = next((child for child in parameter.named_children
                          if child.type not in ('modifiers', 'variable_declarator')), None)
            suffix = '...'
        if variable is not None and (name := variable.child_by_field_name('name')) is not None:
            yield {'name': text(name), 'type': text(dtype) + suffix, 'line': line(name), 'visibility': '-'}


def describe_members(node):
    kind = DECLARATIONS[node.type]
    default = '+' if kind in ('interface', 'annotation') else '~'
    attributes = list(parameters_as_fields(node)) if kind == 'record' else []
    methods = []
    for member in body_members(node):
        if member.has_error:
            continue
        if member.type in ('field_declaration', 'constant_declaration'):
            dtype = member.child_by_field_name('type')
            for variable in member.children_by_field_name('declarator'):
                name = variable.child_by_field_name('name')
                if name:
                    attributes.append({'name': text(name), 'type': text(dtype) + text(variable.child_by_field_name('dimensions')),
                                       'line': line(name), 'visibility': visibility(member, default)})
        elif member.type == 'enum_constant':
            name = member.child_by_field_name('name')
            attributes.append({'name': text(name), 'type': text(node.child_by_field_name('name')),
                               'line': line(member), 'visibility': '+'})
        elif member.type in METHODS:
            name = text(member.child_by_field_name('name'))
            dtype = text(member.child_by_field_name('type'))
            params = text(member.child_by_field_name('parameters'))
            if member.type == 'compact_constructor_declaration':
                params = text(node.child_by_field_name('parameters'))
            signature = re.sub(r'\s+', ' ', name + (params or '()'))
            if dtype:
                signature += ' → ' + dtype
            modifiers = named(member, 'modifiers')
            annotations = [text(child) for child in modifiers.named_children] if modifiers else []
            methods.append({'name': name, 'signature': signature, 'line': line(member),
                            'decorators': annotations, 'async': False, 'visibility': visibility(member, default)})
    return attributes, methods


def inheritance_types(node):
    parent = node.child_by_field_name('superclass')
    if parent and parent.named_children:
        yield 'inherits', parent.named_children[0]
    for clause in node.named_children:
        if clause.type not in ('extends_interfaces', 'super_interfaces'):
            continue
        targets = named(clause, 'type_list')
        if targets:
            kind = 'inherits' if clause.type == 'extends_interfaces' else 'implements'
            for target in targets.named_children:
                yield kind, target


def reference_types(root, shadow, excluded):
    stack = [(root, shadow)]
    while stack:
        node, shadow = stack.pop()
        if node != root and node.type in DECLARATIONS:
            continue
        if node.type in METHODS:
            shadow = shadow | type_parameters(node)
        key = (node.start_byte, node.end_byte)
        if node.type in TYPE_NAMES:
            if key not in excluded:
                yield node, shadow
            continue
        if node.type == 'type_parameter':
            stack.extend((child, shadow) for child in reversed(node.named_children)
                         if child.type != 'type_identifier')
            continue
        if node.type in ('annotation', 'marker_annotation'):
            target = node.child_by_field_name('name')
            if target is not None:
                yield target, shadow
        for child in reversed(node.named_children):
            if child.type == 'class_body' and node.type in ('object_creation_expression', 'enum_constant'):
                continue
            stack.append((child, shadow))


def file_context(root):
    package = named(root, 'package_declaration')
    package_name = ''
    if package:
        package_name = dotted(next((child for child in package.named_children
                                    if child.type in ('identifier', 'scoped_identifier')), None))
    imports, wildcards = defaultdict(set), set()
    for node in root.named_children:
        if node.type != 'import_declaration':
            continue
        name = next((child for child in node.named_children
                     if child.type in ('identifier', 'scoped_identifier')), None)
        if name is None:
            continue
        ref = dotted(name)
        if named(node, 'asterisk'):
            wildcards.add(ref)
        else:
            imports[ref.rsplit('.', 1)[-1]].add(ref)
    return package_name, imports, wildcards


def parse_issue(root):
    stack = [root]
    while stack:
        node = stack.pop()
        if node.is_error or node.is_missing:
            return line(node)
        stack.extend(child for child in reversed(node.children) if child.has_error)
    return 1


def analyze_java(sources):
    parser = Parser(JAVA)
    classes, package_paths, diagnostics = {}, defaultdict(list), []
    duplicate = set()
    for path, source in sorted(sources.items()):
        root = parser.parse(source.encode('utf-8')).root_node
        if root.has_error:
            diagnostics.append({'kind': 'syntax', 'path': path, 'line': parse_issue(root),
                                'message': 'Java 语法未能完整解析。'})
        if named(root, 'module_declaration'):
            continue
        package, imports, wildcards = file_context(root)
        package_paths[package].append(path)
        stack = [(node, '', set()) for node in reversed(root.named_children)]
        while stack:
            node, prefix, parent_parameters = stack.pop()
            if node.type not in DECLARATIONS or node.has_error:
                continue
            name = text(node.child_by_field_name('name'))
            qualname = qualified(prefix, name)
            ident = qualified(package, qualname)
            if ident in classes or ident in duplicate:
                classes.pop(ident, None)
                duplicate.add(ident)
                diagnostics.append({'kind': 'duplicate', 'path': path, 'line': line(node),
                                    'message': f'重复的 Java 类型 {ident}，请缩小源码目录。'})
                continue
            shadow = parent_parameters | type_parameters(node)
            classes[ident] = (node, path, package, qualname, imports, wildcards, shadow)
            if len(classes) > 600:
                raise ValueError('Demo 最多分析 600 个类型，请缩小源码子目录。')
            stack.extend((child, qualname, shadow) for child in reversed(list(body_members(node))))

    nodes, edges = [], {}
    for ident, (node, path, package, qualname, imports, wildcards, shadow) in sorted(classes.items()):
        def resolve(ref, type_vars):
            first, _, suffix = ref.partition('.')
            if first in type_vars:
                return None
            scope = qualname.split('.')
            while scope:
                local = qualified(package, *scope, ref)
                if local in classes:
                    return local
                scope.pop()
            if first in imports:
                candidates = {qualified(origin, suffix) for origin in imports[first]}
                if len(candidates) == 1:
                    match = next(iter(candidates))
                    return match if match in classes else None
                return None
            local = qualified(package, ref)
            if local in classes:
                return local
            if ref in classes and '.' in ref:
                return ref
            candidates = {qualified(origin, ref) for origin in wildcards | {'java.lang'}}
            matches = candidates & classes.keys()
            return next(iter(matches)) if len(matches) == 1 else None

        def relation(ref, kind, anchor, type_vars, reason):
            if not ref:
                return
            target = resolve(ref, type_vars)
            if target and target != ident:
                key = (ident, target, kind)
                edge = edges.setdefault(key, {'source': ident, 'target': target, 'kind': kind, 'evidence': []})
                evidence = {'path': path, 'line': line(anchor), 'expression': ref, 'reason': reason}
                if evidence not in edge['evidence']:
                    edge['evidence'].append(evidence)
            elif not target and kind != 'references':
                diagnostics.append({'kind': 'unresolved', 'path': path, 'line': line(anchor), 'classId': ident,
                                    'message': f'{ident} 无法解析类型 {ref}，可能在依赖或当前源码范围之外。'})

        excluded = set()
        for kind, base in inheritance_types(node):
            relation(unadorned_type(base), kind, base, shadow, 'implements' if kind == 'implements' else 'extends')
            base_name = base.named_children[0] if base.type == 'generic_type' else base
            excluded.add((base_name.start_byte, base_name.end_byte))
        for ref, type_vars in reference_types(node, shadow, excluded):
            relation(dotted(ref), 'references', ref, type_vars, 'Java 源码类型引用')

        attributes, methods = describe_members(node)
        nodes.append({'id': ident, 'name': qualname.rsplit('.', 1)[-1], 'qualname': qualname,
                      'module': package, 'path': path, 'line': line(node), 'endLine': node.end_point.row + 1,
                      'attributes': attributes, 'methods': methods, 'docstring': documentation(node),
                      'declaration': DECLARATIONS[node.type],
                      'fingerprint': hashlib.sha256(node.text).hexdigest()[:16]})
    edge_list = [edges[key] for key in sorted(edges)]
    layers(nodes, edge_list)
    return {'nodes': nodes, 'edges': edge_list, 'diagnostics': diagnostics,
            'modulePaths': {pkg: paths[0] for pkg, paths in package_paths.items()},
            'moduleSourcePaths': dict(package_paths),
            'stats': {'files': len(sources), 'classes': len(nodes), 'edges': len(edge_list),
                      'layers': max((node['layer'] for node in nodes), default=-1) + 1}}
