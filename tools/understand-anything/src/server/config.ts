import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { z, ZodError } from 'zod';

export const DEFAULT_IGNORE_PATTERNS = [
  'node_modules', '.git', 'dist', '.understand-anything',
  '.cache', 'coverage', '.nyc_output', '.next', '.nuxt',
  '.output', 'build', '.vscode', '.idea', '*.sln',
];

export const DEFAULT_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rs', '.go'];

const DomainOverrideSchema = z.object({
  pattern: z.string(),
  domain: z.string(),
});

const EntryPointSchema = z.object({
  path: z.string(),
  function: z.string(),
});

export const ConfigFileSchema = z.object({
  ignorePatterns: z.array(z.string()).default([]),
  extensions: z.array(z.string()).default([]),
  domains: z.array(DomainOverrideSchema).default([]),
  entryPoints: z.array(EntryPointSchema).default([]),
});

export type ConfigFile = z.infer<typeof ConfigFileSchema>;

export interface ResolvedConfig {
  ignorePatterns: string[];
  extensions: string[];
  domains: DomainOverride[];
  entryPoints: EntryPoint[];
  port: number;
  parseOnStart: boolean;
  profile: boolean;
}

export interface DomainOverride {
  pattern: string;
  domain: string;
}

export interface EntryPoint {
  path: string;
  function: string;
}

export function loadConfig(rootDir: string): ConfigFile {
  const configPath = join(rootDir, '.understandrc');
  try {
    if (!existsSync(configPath)) return ConfigFileSchema.parse({});
    const raw = readFileSync(configPath, 'utf-8').trim();
    if (!raw) return ConfigFileSchema.parse({});
    const parsed = JSON.parse(raw);
    const result = ConfigFileSchema.parse(parsed);
    return result;
  } catch (err) {
    if (err instanceof ZodError) {
      console.warn('[config] Invalid .understandrc:');
      for (const issue of err.issues) {
        console.warn(`  - ${issue.path.join('.')}: ${issue.message}`);
      }
      console.warn('[config] Falling back to defaults.');
    } else if (!(err instanceof SyntaxError) && !(err instanceof ZodError)) {
      console.warn(`[config] Failed to load .understandrc: ${(err as Error).message}`);
    }
    return ConfigFileSchema.parse({});
  }
}

export function resolveConfig(
  fileConfig: ConfigFile,
  cliOverrides: { port?: number; ignore?: string[]; parseOnStart?: boolean; profile?: boolean },
): ResolvedConfig {
  return {
    ignorePatterns: [
      ...DEFAULT_IGNORE_PATTERNS,
      ...fileConfig.ignorePatterns,
      ...(cliOverrides.ignore ?? []),
    ],
    extensions: [
      ...DEFAULT_EXTENSIONS,
      ...fileConfig.extensions,
    ],
    domains: fileConfig.domains ?? [],
    entryPoints: fileConfig.entryPoints ?? [],
    port: cliOverrides.port ?? 3001,
    parseOnStart: cliOverrides.parseOnStart ?? false,
    profile: cliOverrides.profile ?? false,
  };
}
