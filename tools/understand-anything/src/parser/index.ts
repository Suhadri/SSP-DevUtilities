import { CodebaseGraph } from '../shared/types.js';
import { scanFiles } from './scanner.js';
import { buildGraph } from './graph-builder.js';
import { TreeSitterAnalyzer } from './tree-sitter-analyzer.js';
import type { ResolvedConfig } from '../server/config.js';

const analyzer = new TreeSitterAnalyzer();

export interface ParseProjectOptions {
  rootDir: string;
  config: ResolvedConfig;
}

export async function parseProject(options: ParseProjectOptions): Promise<CodebaseGraph> {
  const { rootDir, config } = options;

  console.error(`[parser] Scanning ${rootDir}...`);
  const filePaths = scanFiles({
    rootDir,
    ignorePatterns: config.ignorePatterns,
    extensions: config.extensions,
    logSkippedDirs: true,
  });
  console.error(`[parser] Found ${filePaths.length} files.`);

  if (filePaths.length === 0) {
    return { nodes: [], edges: [] };
  }

  console.error(`[parser] Analyzing ${filePaths.length} files with tree-sitter...`);
  const analyses = await analyzer.analyzeFiles(filePaths, rootDir, config.domains);
  console.error(`[parser] Successfully analyzed ${analyses.length} files.`);

  console.error(`[parser] Building graph...`);
  const graph = buildGraph(analyses);
  console.error(`[parser] Graph built: ${graph.nodes.length} nodes, ${graph.edges.length} edges.`);

  return graph;
}
