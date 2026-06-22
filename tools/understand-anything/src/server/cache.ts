import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { CodebaseGraph } from '../shared/types.js';

const CACHE_DIR = '.understand-anything';
const GRAPH_FILE = 'graph.json';

export function getCacheDir(rootDir?: string): string {
  const base = rootDir ?? process.cwd();
  return join(base, CACHE_DIR);
}

export function getGraphPath(rootDir?: string): string {
  return join(getCacheDir(rootDir), GRAPH_FILE);
}

export function loadGraph(rootDir?: string): CodebaseGraph | null {
  const path = getGraphPath(rootDir);
  try {
    if (!existsSync(path)) return null;
    const raw = readFileSync(path, 'utf-8');
    const graph = JSON.parse(raw) as CodebaseGraph;

    if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
      console.warn('[cache] Invalid graph.json format');
      return null;
    }

    return graph;
  } catch (err) {
    console.warn(`[cache] Failed to load graph from ${path}: ${(err as Error).message}`);
    return null;
  }
}

export function saveGraph(graph: CodebaseGraph, rootDir?: string): boolean {
  const dir = getCacheDir(rootDir);
  const path = getGraphPath(rootDir);
  try {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(path, JSON.stringify(graph, null, 2), 'utf-8');
    return true;
  } catch (err) {
    console.warn(`[cache] Failed to save graph to ${path}: ${(err as Error).message}`);
    return false;
  }
}
