import { readdirSync, statSync } from 'fs';
import { join, resolve } from 'path';
import { normalizePath } from '../shared/types.js';
import { DEFAULT_IGNORE_PATTERNS, DEFAULT_EXTENSIONS } from '../server/config.js';

export interface ScannerOptions {
  rootDir: string;
  ignorePatterns?: string[];
  extensions?: string[];
  logSkippedDirs?: boolean;
}

export function scanFiles(options: ScannerOptions): string[] {
  const { rootDir, ignorePatterns, extensions, logSkippedDirs = true } = options;

  const ignoreSet = new Set(DEFAULT_IGNORE_PATTERNS);
  if (ignorePatterns) {
    for (const p of ignorePatterns) {
      ignoreSet.add(p);
    }
  }

  const extSet = new Set(extensions ?? DEFAULT_EXTENSIONS);

  const result: string[] = [];

  function walk(dir: string): void {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch (err) {
      console.warn(`[scanner] Failed to read directory ${dir}: ${(err as Error).message}`);
      return;
    }

    for (const entry of entries) {
      if (ignoreSet.has(entry)) {
        if (logSkippedDirs) {
          const fullPath = join(dir, entry);
          try {
            const s = statSync(fullPath);
            if (s.isDirectory()) {
              let count = 0;
              try {
                const children = readdirSync(fullPath);
                for (const child of children) {
                  if (extSet.has(extname(child))) count++;
                }
              } catch {}
              if (count > 0) {
                console.log(`Skipped ${count} file${count > 1 ? 's' : ''} in ignored directory: ${entry}/`);
              }
            }
          } catch {}
        }
        continue;
      }

      const fullPath = join(dir, entry);

      let stat;
      try {
        stat = statSync(fullPath);
      } catch (err) {
        console.warn(`[scanner] Failed to stat ${fullPath}: ${(err as Error).message}`);
        continue;
      }

      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (stat.isFile()) {
        const ext = extname(entry);
        if (extSet.has(ext)) {
          result.push(normalizePath(fullPath));
        }
      }
    }
  }

  walk(resolve(rootDir));
  return result;
}

function extname(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx === -1) return '';
  return filename.slice(idx);
}
