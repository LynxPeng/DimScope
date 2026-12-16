import type { Graph, LanguageChoice, Repo } from '../types';

export type Project = { path: string; scope: string; language: LanguageChoice };
type Config = { samplePath: string; initialPath: string; initialScope: string; initialLanguage?: LanguageChoice };

export async function request<T>(url: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    signal,
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `请求失败 (${response.status})`);
  return result;
}

export const getConfig = (signal?: AbortSignal) => request<Config>('/api/config', undefined, signal);
export const openRepository = (project: Project, signal: AbortSignal) => request<Repo>('/api/open', project, signal);
export function getGraph(repo: Repo, signal: AbortSignal, sha = repo.head) {
  const query = new URLSearchParams({repo: repo.id, sha});
  return request<Graph>('/api/graph?' + query, undefined, signal);
}
