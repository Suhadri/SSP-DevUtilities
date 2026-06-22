import { CodeNode, CodeEdge, CodebaseGraph } from '../shared/types.js';

interface FileAnalysis {
  fileNode: CodeNode;
  symbolNodes: CodeNode[];
  edges: CodeEdge[];
}

export function buildGraph(analyses: FileAnalysis[]): CodebaseGraph {
  const nodeMap = new Map<string, CodeNode>();
  const edgeMap = new Map<string, CodeEdge>();

  for (const analysis of analyses) {
    addNode(nodeMap, analysis.fileNode);

    for (const symbol of analysis.symbolNodes) {
      addNode(nodeMap, symbol);
    }

    for (const edge of analysis.edges) {
      const existing = edgeMap.get(edge.id);
      if (!existing) {
        edgeMap.set(edge.id, edge);
      }
    }
  }

  const nodes = Array.from(nodeMap.values());
  const edges = pruneOrphanEdges(Array.from(edgeMap.values()), nodeMap);

  return { nodes, edges };
}

function addNode(map: Map<string, CodeNode>, node: CodeNode): void {
  const existing = map.get(node.id);
  if (!existing) {
    map.set(node.id, node);
  }
}

function pruneOrphanEdges(edges: CodeEdge[], nodeMap: Map<string, CodeNode>): CodeEdge[] {
  return edges.filter(edge => {
    return nodeMap.has(edge.source) && nodeMap.has(edge.target);
  });
}
