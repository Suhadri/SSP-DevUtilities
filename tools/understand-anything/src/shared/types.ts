export interface CodeNode {
  id: string;
  name: string;
  type: 'file' | 'class' | 'function' | 'interface' | 'wiki';
  path: string;
  description: string;
  domain: string;
  lineStart: number;
  lineEnd: number;
}

export interface CodeEdge {
  id: string;
  source: string;
  target: string;
  type: 'imports' | 'calls' | 'extends' | 'documents';
}

export interface CodebaseGraph {
  nodes: CodeNode[];
  edges: CodeEdge[];
}

export interface ParseOptions {
  rootDir: string;
  ignorePatterns?: string[];
  maxDepth?: number;
}

export interface ExplainResult {
  node: CodeNode;
  incomingEdges: CodeEdge[];
  outgoingEdges: CodeEdge[];
  summary: string;
}

export interface QueryRequest {
  q: string;
}

export interface QueryResult {
  matches: Array<{
    node: CodeNode;
    relevance: number;
    context: string;
  }>;
}

export function normalizePath(p: string): string {
  return p.replace(/\\/g, '/');
}

export function makeNodeId(filePath: string, symbol?: string): string {
  const normalised = normalizePath(filePath);
  return symbol ? `${normalised}::${symbol}` : normalised;
}

export function makeEdgeId(
  type: CodeEdge['type'],
  source: string,
  target: string
): string {
  return `${type}:${source}->${target}`;
}
