import { CodebaseGraph, ExplainResult, QueryResult } from '@shared/types';

const BASE = '';

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(`${BASE}${url}`);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${res.status} ${res.statusText}: ${body}`);
  }
  return res.json() as Promise<T>;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${res.status} ${res.statusText}: ${text}`);
  }
  return res.json() as Promise<T>;
}

export function fetchGraph(): Promise<CodebaseGraph> {
  return fetchJson<CodebaseGraph>('/api/graph');
}

export function fetchExplain(id: string): Promise<ExplainResult> {
  return fetchJson<ExplainResult>(`/api/explain?id=${encodeURIComponent(id)}`);
}

export function fetchQuery(q: string): Promise<QueryResult> {
  return fetchJson<QueryResult>(`/api/query?q=${encodeURIComponent(q)}`);
}

export interface RecentProject {
  path: string;
  name: string;
  lastOpened: string;
}

export function fetchRecents(): Promise<RecentProject[]> {
  return fetchJson<RecentProject[]>('/api/recent');
}

export function openDirectory(path: string): Promise<{ graph: CodebaseGraph; recent: RecentProject[] }> {
  return postJson('/api/open', { path });
}

export function removeRecent(path: string): Promise<RecentProject[]> {
  return postJson('/api/recent/remove', { path });
}

export function cloneRepository(url: string, branch?: string): Promise<string> {
  return postJson<{ jobId: string }>('/api/clone', { url, branch }).then(r => r.jobId);
}

export function refreshGraph(): Promise<{ graph: CodebaseGraph; root: string }> {
  return postJson('/api/refresh', {});
}

export type { CodebaseGraph, CodeNode, CodeEdge, ExplainResult, QueryResult } from '@shared/types';
