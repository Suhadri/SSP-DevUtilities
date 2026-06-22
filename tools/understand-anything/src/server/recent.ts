import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { normalizePath } from '../shared/types.js';

export interface RecentProject {
  path: string;
  name: string;
  lastOpened: string;
}

const RECENT_FILE = 'recent.json';
const MAX_RECENT = 20;

function getRecentPath(rootDir?: string): string {
  const base = rootDir ?? process.cwd();
  return join(base, '.understand-anything', RECENT_FILE);
}

export function loadRecents(rootDir?: string): RecentProject[] {
  const path = getRecentPath(rootDir);
  try {
    if (!existsSync(path)) return [];
    const raw = readFileSync(path, 'utf-8');
    const list = JSON.parse(raw) as RecentProject[];
    return Array.isArray(list) ? list : [];
  } catch (err) {
    console.warn(`[recent] Failed to load recents: ${(err as Error).message}`);
    return [];
  }
}

export function saveRecents(recents: RecentProject[], rootDir?: string): void {
  const path = getRecentPath(rootDir);
  try {
    const dir = join(path, '..');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(path, JSON.stringify(recents, null, 2), 'utf-8');
  } catch (err) {
    console.warn(`[recent] Failed to save recents: ${(err as Error).message}`);
  }
}

export function addRecent(dirPath: string, rootDir?: string): RecentProject[] {
  const recents = loadRecents(rootDir);
  const normalised = normalizePath(dirPath);
  const name = normalised.split('/').filter(Boolean).pop() ?? normalised;

  const filtered = recents.filter(r => normalizePath(r.path) !== normalised);

  const entry: RecentProject = {
    path: normalised,
    name,
    lastOpened: new Date().toISOString(),
  };

  const updated = [entry, ...filtered].slice(0, MAX_RECENT);
  saveRecents(updated, rootDir);
  return updated;
}

export function removeRecent(dirPath: string, rootDir?: string): RecentProject[] {
  const recents = loadRecents(rootDir);
  const normalised = normalizePath(dirPath);
  const updated = recents.filter(r => normalizePath(r.path) !== normalised);
  saveRecents(updated, rootDir);
  return updated;
}
