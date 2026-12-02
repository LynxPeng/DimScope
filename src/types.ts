export type SourceLanguage = 'python' | 'java';
export type LanguageChoice = SourceLanguage | 'auto';
export type Visibility = '+' | '-' | '#' | '~';
export type Attribute = {name: string; type: string; line: number; visibility?: Visibility};
export type Method = {name: string; signature: string; line: number; decorators: string[]; async: boolean; visibility?: Visibility};
// layer is module dependency depth; cycle lists modules in a module SCC.
export type ClassNode = {id: string; name: string; qualname: string; module: string; path: string; line: number; endLine: number; attributes: Attribute[]; methods: Method[]; docstring: string; fingerprint: string; layer: number; dependencyLayer?: number; cycle: string[]; position: [number, number, number]; declaration?: 'class' | 'interface' | 'enum' | 'record' | 'annotation'};
export type Edge = {source: string; target: string; kind: 'inherits' | 'implements' | 'references'; evidence: {path: string; line: number; expression: string; reason: string}[]};
export type Graph = {nodes: ClassNode[]; edges: Edge[]; diagnostics: {kind: string; path: string; line: number; message: string; classId?: string}[]; stats: {files: number; classes: number; edges: number; layers: number}; commit: string; repository: string; scope: string; analysisMs: number; baselineId?: string; baselineKind?: 'dependency' | 'architecture'; pendingLayer?: number | null; pendingModules?: string[]; architectureId?: string | null; architectureLayers?: ArchitectureLayer[]; language?: SourceLanguage};
export type Commit = {sha: string; parents: string[]; date: string; subject: string; refs: string};
export type Version = {label: string; sha: string};
export type Repo = {id: string; name: string; path: string; scope: string; head: string; commits: Commit[]; versions: Version[]; limit: number; language?: SourceLanguage};
export type ArchitectureLayer = {id: string; name: string; responsibility: string; order: number};
export type AnalysisMode = 'replace' | 'supplement';
export type ArchitectureAssignment = {module_id: string; layer_id: string; reason: string; evidence: {sha?: string; path: string; start_line: number; end_line: number}[]};
export type ArchitecturePlan = {mode?: AnalysisMode; anchor?: string; baselineId?: string; baselineKind?: Graph['baselineKind']; id: string; status: string; input_id: string; payload: {layers: ArchitectureLayer[]; assignments: ArchitectureAssignment[]; unresolved: string[]}};
export type ArchitectureRun = {id: string; status: string; model: string; progress: {stage?: string; error?: string; requests?: number; tool_calls?: number; usage?: {prompt_tokens?: number; completion_tokens?: number}; events?: {tool: string; ok: boolean}[]}};
export type ArchitectureCurrent = {baselineId?: string; applied: ArchitecturePlan | null; draft: ArchitecturePlan | null; run: ArchitectureRun | null; commit: string; module_ids: string[]; model: {configured: boolean; model: string; maxRequests: number; maxToolCalls: number}};
