import express, { Request, Response, NextFunction } from 'express';
import { resolve, join } from 'path';
import { existsSync } from 'fs';
import { Command } from 'commander';
import { CodebaseGraph } from '../shared/types.js';
import { loadGraph, saveGraph } from './cache.js';
import { loadConfig, resolveConfig } from './config.js';
import type { ResolvedConfig, ConfigFile } from './config.js';
import { createRouter } from './routes.js';
import { parseProject } from '../parser/index.js';
import { startMcpServer } from './mcp.js';

export interface ServerOptions {
  port: number;
  rootDir: string;
  frontendDir?: string;
  parseOnStart?: boolean;
  config: ResolvedConfig;
}

let currentGraph: CodebaseGraph | null = null;
let currentRoot: string | null = null;
let currentConfig: ResolvedConfig | null = null;

function getGraph(): CodebaseGraph | null {
  return currentGraph;
}

function getCurrentRoot(): string | null {
  return currentRoot;
}

function getCurrentConfig(): ResolvedConfig | null {
  return currentConfig;
}

function setGraph(graph: CodebaseGraph): void {
  currentGraph = graph;
}

async function parseAndCache(rootDir: string, config: ResolvedConfig): Promise<CodebaseGraph> {
  const graph = await parseProject({ rootDir, config });
  saveGraph(graph, rootDir);
  currentRoot = rootDir;
  currentConfig = config;
  return graph;
}

function logConfig(config: ResolvedConfig): void {
  const parts: string[] = [];
  parts.push(`ignore: ${config.ignorePatterns.length} patterns`);
  parts.push(`extensions: ${config.extensions.length}`);
  if (config.domains.length > 0) parts.push(`domains: ${config.domains.length} override${config.domains.length > 1 ? 's' : ''}`);
  if (config.entryPoints.length > 0) parts.push(`entry points: ${config.entryPoints.length}`);
  console.error(`[config] ${parts.join(', ')}`);
}

export function startServer(options: ServerOptions): void {
  const {
    port,
    rootDir,
    frontendDir,
    parseOnStart = false,
    config,
  } = options;

  currentConfig = config;

  logConfig(config);

  currentGraph = loadGraph(rootDir);
  if (currentGraph) currentRoot = rootDir;

  if (!currentGraph && parseOnStart) {
    console.error('[server] No cached graph found. Parsing project...');
    parseProject({ rootDir, config }).then(graph => {
      currentGraph = graph;
      currentRoot = rootDir;
      saveGraph(currentGraph, rootDir);
      console.error(`[server] Graph built: ${currentGraph.nodes.length} nodes, ${currentGraph.edges.length} edges.`);
    }).catch(err => {
      console.error(`[server] Failed to parse project: ${(err as Error).message}`);
    });
  }

  const app = express();

  app.use(express.json());

  const apiRouter = createRouter({ getGraph, setGraph, parseAndCache, getCurrentRoot, getCurrentConfig });
  app.use(apiRouter);

  const staticDir = frontendDir ?? join(resolve(process.cwd()), 'dist', 'frontend');
  if (existsSync(staticDir)) {
    app.use(express.static(staticDir));

    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(join(staticDir, 'index.html'));
    });
  } else {
    app.get('/', (_req: Request, res: Response) => {
      res.json({
        status: 'running',
        graphLoaded: currentGraph !== null,
        nodeCount: currentGraph?.nodes.length ?? 0,
        edgeCount: currentGraph?.edges.length ?? 0,
        message: 'Frontend not built. Run `npm run build` to build the dashboard, or use the API directly.',
      });
    });
  }

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[server] Unhandled error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  });

  app.listen(port, () => {
    console.error(`[server] Understand Anything running on http://localhost:${port}`);
    if (currentGraph) {
      console.error(`[server] Graph loaded: ${currentGraph.nodes.length} nodes, ${currentGraph.edges.length} edges`);
    } else {
      console.error(`[server] No graph loaded. Run with --parse to analyze a project.`);
    }
    console.error(`[server] Config: ${config.ignorePatterns.length} ignore patterns, ${config.extensions.length} extensions, ${config.domains.length} domain overrides`);
  });
}

function parseCLI(): { rootDir: string; port: number; parseOnStart: boolean; profile: boolean; ignore: string[]; mcp: boolean } {
  const program = new Command();
  program.name('understand-anything')
    .description('Local codebase intelligence tool')
    .argument('[dir]', 'Project root directory', process.cwd())
    .option('-p, --port <number>', 'Server port', '3001')
    .option('-i, --ignore <patterns>', 'Comma-separated ignore patterns to append')
    .option('--parse', 'Parse project on start', false)
    .option('--profile', 'Enable profiling sidecar', false)
    .option('--mcp', 'Start MCP server (stdio) for AI agent integration', false)
    .allowExcessArguments(false);

  program.parse();

  const rootDir = resolve(program.args[0] ?? process.cwd());
  const opts = program.opts();

  return {
    rootDir,
    port: parseInt(opts.port, 10),
    parseOnStart: opts.parse ?? false,
    profile: opts.profile ?? false,
    ignore: opts.ignore ? (opts.ignore as string).split(',').map((s: string) => s.trim()).filter(Boolean) : [],
    mcp: opts.mcp ?? false,
  };
}

function main(): void {
  const cli = parseCLI();
  const fileConfig: ConfigFile = loadConfig(cli.rootDir);
  const config: ResolvedConfig = resolveConfig(fileConfig, {
    port: cli.port,
    ignore: cli.ignore,
    parseOnStart: cli.parseOnStart,
    profile: cli.profile,
  });

  if (cli.mcp) {
    startMcpServer(cli.rootDir, config).catch(err => {
      console.error('[server] MCP server error:', err);
      process.exit(1);
    });
    return;
  }

  startServer({
    port: config.port,
    rootDir: cli.rootDir,
    parseOnStart: config.parseOnStart,
    config,
  });
}

const isMainFile = (path: string): boolean =>
  path.endsWith('server/index.ts') ||
  path.endsWith('server/index.js') ||
  path.endsWith('opencode_server');

if (isMainFile(process.argv[1] ?? '')) {
  main();
}
