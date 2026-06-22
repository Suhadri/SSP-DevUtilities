import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { resolve } from 'path';
import { CodebaseGraph } from '../shared/types.js';
import { loadGraph, saveGraph } from './cache.js';
import { loadConfig, resolveConfig } from './config.js';
import type { ResolvedConfig } from './config.js';
import { parseProject } from '../parser/index.js';

function formatResults<T extends Record<string, unknown>>(items: T[], header: string): string {
  if (items.length === 0) return `${header}\n\n(no results)`;
  const keys = Object.keys(items[0]!);
  const maxColWidths = keys.map(k => Math.max(k.length, ...items.map(i => String(i[k] ?? '').length)));
   const sep = keys.map((_k, i) => '-'.repeat(maxColWidths[i]!)).join('-|-');
  const headerRow = keys.map((k, i) => k.padEnd(maxColWidths[i]!)).join(' | ');
  const rows = items.map(item =>
    keys.map((k, i) => String(item[k] ?? '').padEnd(maxColWidths[i]!)).join(' | '),
  );
  return [header, '', headerRow, sep, ...rows].join('\n');
}

export function buildMcpServer(rootDir: string, configOverride?: ResolvedConfig) {
  const config = configOverride ?? resolveConfig(loadConfig(rootDir), {});

  let graph: CodebaseGraph | null = loadGraph(rootDir);

  async function ensureGraph(): Promise<CodebaseGraph> {
    if (graph) return graph;
    console.error('[mcp] No cached graph found. Parsing project...');
    graph = await parseProject({ rootDir, config });
    saveGraph(graph, rootDir);
    return graph;
  }

  const server = new Server(
    { name: 'understand-anything', version: '0.1.0' },
    { capabilities: { tools: {}, resources: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [
      {
        name: 'query',
        description: 'Search symbols in the codebase by name, path, or description. Returns matching nodes with relevance scores.',
        inputSchema: {
          type: 'object',
          properties: {
            q: { type: 'string', description: 'Search term (matched against name, path, description, and domain)' },
            type: { type: 'string', enum: ['file', 'class', 'function', 'interface'], description: 'Filter by node type' },
            domain: { type: 'string', description: 'Filter by domain tag (e.g. Authentication, API, ML, Utilities)' },
            limit: { type: 'number', description: 'Maximum results (default 20, max 100)' },
          },
          required: ['q'],
        },
      },
      {
        name: 'explain',
        description: 'Get detailed information about a specific node: its description, incoming edges (what references it), and outgoing edges (what it references).',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Node ID (e.g. "src/utils.ts::parseConfig" for a function, or "src/utils.ts" for a file)' },
          },
          required: ['id'],
        },
      },
      {
        name: 'list_nodes',
        description: 'List all nodes in the graph, optionally filtered by type or domain. Returns id, name, type, path, and domain for each node.',
        inputSchema: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['file', 'class', 'function', 'interface'], description: 'Filter by node type' },
            domain: { type: 'string', description: 'Filter by domain tag' },
            limit: { type: 'number', description: 'Maximum results (default 50, max 500)' },
          },
        },
      },
      {
        name: 'list_edges',
        description: 'List edges (relationships) in the graph, optionally filtered by type. Shows source→target connections.',
        inputSchema: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['imports', 'calls', 'extends', 'documents'], description: 'Filter by edge type' },
            source: { type: 'string', description: 'Filter by source node ID (show outgoing edges from this node)' },
            target: { type: 'string', description: 'Filter by target node ID (show incoming edges to this node)' },
            limit: { type: 'number', description: 'Maximum results (default 50, max 500)' },
          },
        },
      },
      {
        name: 'graph_summary',
        description: 'Get a high-level summary of the codebase graph: total nodes, edges, node type counts, domain breakdown, and top-level directories.',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'list_domains',
        description: 'List all domain tags present in the graph and how many nodes each contains.',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const g = await ensureGraph();

    switch (name) {
      case 'query': {
        const q = (args?.q as string ?? '').toLowerCase().trim();
        const typeFilter = args?.type as string | undefined;
        const domainFilter = args?.domain as string | undefined;
        const limit = Math.min(args?.limit as number ?? 20, 100);

        const scored = g.nodes
          .filter(n => !typeFilter || n.type === typeFilter)
          .filter(n => !domainFilter || n.domain === domainFilter)
          .map(node => {
            let score = 0;
            const nl = node.name.toLowerCase();
            const pl = node.path.toLowerCase();
            const dl = node.description.toLowerCase();
            const doml = node.domain.toLowerCase();
            if (nl === q) score += 20;
            else if (nl.includes(q)) score += 10;
            if (pl.includes(q)) score += 3;
            if (dl.includes(q)) score += 2;
            if (doml.includes(q)) score += 1;
            return { node, score };
          })
          .filter(s => s.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, limit)
          .map(s => ({
            id: s.node.id,
            name: s.node.name,
            type: s.node.type,
            path: s.node.path,
            domain: s.node.domain,
            lines: `${s.node.lineStart}-${s.node.lineEnd}`,
            relevance: s.score,
          }));

        return {
          content: [{ type: 'text', text: formatResults(scored, `Found ${scored.length} result(s) for "${args?.q}"`) }],
        };
      }

      case 'explain': {
        const id = args?.id as string;
        if (!id) throw new Error('Missing required parameter: id');

        const node = g.nodes.find(n => n.id === id);
        if (!node) throw new Error(`Node "${id}" not found`);

        const incoming = g.edges.filter(e => e.target === id);
        const outgoing = g.edges.filter(e => e.source === id);

        const incomingNames = incoming
          .map(e => g.nodes.find(n => n.id === e.source)?.name)
          .filter(Boolean) as string[];

        const outgoingNames = outgoing
          .map(e => g.nodes.find(n => n.id === e.target)?.name)
          .filter(Boolean) as string[];

        const lines: string[] = [];
        lines.push(`# ${node.name}`);
        lines.push(`Type: ${node.type}  |  Domain: ${node.domain}  |  Path: ${node.path}:${node.lineStart}-${node.lineEnd}`);
        lines.push('');
        lines.push(node.description);

        if (incomingNames.length > 0) {
          lines.push('');
          lines.push('## Referenced by');
          for (const name of incomingNames.slice(0, 20)) {
            lines.push(`- ${name}`);
          }
          if (incomingNames.length > 20) lines.push(`- ... and ${incomingNames.length - 20} more`);
        }

        if (outgoingNames.length > 0) {
          lines.push('');
          lines.push('## References');
          for (const name of outgoingNames.slice(0, 20)) {
            lines.push(`- ${name}`);
          }
          if (outgoingNames.length > 20) lines.push(`- ... and ${outgoingNames.length - 20} more`);
        }

        return { content: [{ type: 'text', text: lines.join('\n') }] };
      }

      case 'list_nodes': {
        const typeFilter = args?.type as string | undefined;
        const domainFilter = args?.domain as string | undefined;
        const limit = Math.min(args?.limit as number ?? 50, 500);

        const nodes = g.nodes
          .filter(n => !typeFilter || n.type === typeFilter)
          .filter(n => !domainFilter || n.domain === domainFilter)
          .slice(0, limit)
          .map(n => ({
            id: n.id,
            name: n.name,
            type: n.type,
            path: n.path,
            domain: n.domain,
            lines: `${n.lineStart}-${n.lineEnd}`,
          }));

        return {
          content: [{ type: 'text', text: formatResults(nodes, `Showing ${nodes.length} of ${g.nodes.length} node(s)`) }],
        };
      }

      case 'list_edges': {
        const typeFilter = args?.type as string | undefined;
        const sourceFilter = args?.source as string | undefined;
        const targetFilter = args?.target as string | undefined;
        const limit = Math.min(args?.limit as number ?? 50, 500);

        const edges = g.edges
          .filter(e => !typeFilter || e.type === typeFilter)
          .filter(e => !sourceFilter || e.source === sourceFilter)
          .filter(e => !targetFilter || e.target === targetFilter)
          .slice(0, limit)
          .map(e => ({
            id: e.id,
            type: e.type,
            source: e.source,
            target: e.target,
            sourceName: g.nodes.find(n => n.id === e.source)?.name ?? e.source,
            targetName: g.nodes.find(n => n.id === e.target)?.name ?? e.target,
          }));

        return {
          content: [{ type: 'text', text: formatResults(edges, `Showing ${edges.length} of ${g.edges.length} edge(s)`) }],
        };
      }

      case 'graph_summary': {
        const typeCounts: Record<string, number> = {};
        for (const n of g.nodes) {
          typeCounts[n.type] = (typeCounts[n.type] ?? 0) + 1;
        }

        const domainCounts: Record<string, number> = {};
        for (const n of g.nodes) {
          domainCounts[n.domain] = (domainCounts[n.domain] ?? 0) + 1;
        }

        const topDirs = new Set<string>();
        for (const n of g.nodes) {
          const parts = n.path.split('/');
          if (parts.length > 1 && parts[0]) topDirs.add(parts[0]);
        }

        const edgeTypeCounts: Record<string, number> = {};
        for (const e of g.edges) {
          edgeTypeCounts[e.type] = (edgeTypeCounts[e.type] ?? 0) + 1;
        }

        const lines: string[] = [
          '# Codebase Graph Summary',
          '',
          `Total nodes: ${g.nodes.length}`,
          `Total edges: ${g.edges.length}`,
          '',
          '## Nodes by Type',
          ...Object.entries(typeCounts).sort().map(([t, c]) => `- ${t}: ${c}`),
          '',
          '## Nodes by Domain',
          ...Object.entries(domainCounts).sort((a, b) => b[1] - a[1]).map(([d, c]) => `- ${d}: ${c}`),
          '',
          '## Edges by Type',
          ...Object.entries(edgeTypeCounts).sort().map(([t, c]) => `- ${t}: ${c}`),
          '',
          '## Top-level Directories',
          ...[...topDirs].sort().map(d => `- ${d}/`),
        ];

        return { content: [{ type: 'text', text: lines.join('\n') }] };
      }

      case 'list_domains': {
        const domainCounts: Record<string, number> = {};
        for (const n of g.nodes) {
          domainCounts[n.domain] = (domainCounts[n.domain] ?? 0) + 1;
        }

        const lines = [
          '# Domains',
          '',
          ...Object.entries(domainCounts)
            .sort((a, b) => b[1] - a[1])
            .map(([d, c]) => `- ${d}: ${c} node${c > 1 ? 's' : ''}`),
        ];

        return { content: [{ type: 'text', text: lines.join('\n') }] };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  });

  server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: [
      {
        uri: 'understand-anything://graph/summary',
        name: 'Graph Summary',
        description: 'High-level overview of the codebase graph (node/edge counts, type and domain breakdowns)',
        mimeType: 'text/plain',
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;
    const g = await ensureGraph();

    if (uri === 'understand-anything://graph/summary') {
      const typeCounts: Record<string, number> = {};
      for (const n of g.nodes) typeCounts[n.type] = (typeCounts[n.type] ?? 0) + 1;

      const domainCounts: Record<string, number> = {};
      for (const n of g.nodes) domainCounts[n.domain] = (domainCounts[n.domain] ?? 0) + 1;

      const edgeTypeCounts: Record<string, number> = {};
      for (const e of g.edges) edgeTypeCounts[e.type] = (edgeTypeCounts[e.type] ?? 0) + 1;

      const text = [
        `Nodes: ${g.nodes.length}`,
        `Edges: ${g.edges.length}`,
        '',
        'Node types:',
        ...Object.entries(typeCounts).sort().map(([t, c]) => `  ${t}: ${c}`),
        '',
        'Domains:',
        ...Object.entries(domainCounts).sort((a, b) => b[1] - a[1]).map(([d, c]) => `  ${d}: ${c}`),
        '',
        'Edge types:',
        ...Object.entries(edgeTypeCounts).sort().map(([t, c]) => `  ${t}: ${c}`),
      ].join('\n');

      return {
        contents: [{ uri, mimeType: 'text/plain', text }],
      };
    }

    throw new Error(`Unknown resource: ${uri}`);
  });

  return server;
}

export async function startMcpServer(rootDir: string, config?: ResolvedConfig): Promise<void> {
  console.error(`[mcp] Starting MCP server for ${rootDir}`);
  const server = buildMcpServer(rootDir, config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isMainFile = (path: string): boolean =>
  path.endsWith('server/mcp.ts') || path.endsWith('server/mcp.js');

if (isMainFile(process.argv[1] ?? '')) {
  const rootDir = resolve(process.argv[2] ?? process.cwd());
  startMcpServer(rootDir).catch(err => {
    console.error('[mcp] Fatal error:', err);
    process.exit(1);
  });
}
