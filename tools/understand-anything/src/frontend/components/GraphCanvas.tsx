import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ReactFlow,
  Node,
  Edge,
  Controls,
  Background,
  useNodesState,
  useEdgesState,
  NodeProps,
  Handle,
  Position,
  MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { CodebaseGraph, CodeNode, CodeEdge } from '@shared/types';

interface GraphCanvasProps {
  graph: CodebaseGraph;
  selectedNodeId: string | null;
  onNodeSelect: (nodeId: string | null) => void;
  viewMode: ViewMode;
  searchQuery: string;
  filterTypes: Set<string>;
  filterDomains: Set<string>;
}

export type ViewMode = 'technical' | 'business' | 'guided' | 'diff';

const NODE_TYPE_COLORS: Record<CodeNode['type'], string> = {
  file: '#3b82f6',
  class: '#22c55e',
  function: '#f59e0b',
  interface: '#a855f7',
  wiki: '#ec4899',
};

const EDGE_TYPE_COLORS: Record<CodeEdge['type'], string> = {
  imports: '#6b7280',
  calls: '#f59e0b',
  extends: '#22c55e',
  documents: '#a855f7',
};

function buildDisambiguatedLabel(node: CodeNode, allNodes: CodeNode[]): string {
  const sameName = allNodes.filter(n => n.name === node.name && n.id !== node.id);
  if (sameName.length === 0) return node.name;
  const filePart = node.path.split('/').pop() ?? '';
  return `${filePart} → ${node.name}`;
}

function CodeNodeComponent({ data, selected }: NodeProps) {
  const node = data.node as CodeNode;
  const color = NODE_TYPE_COLORS[node.type];
  const label = data.label as string || node.name;

  return (
    <div
      className={`rounded-lg border-2 bg-gray-900 px-3 py-2 min-w-[160px] max-w-[280px] shadow-lg transition-shadow ${
        selected ? 'shadow-blue-500/50' : 'shadow-black/50'
      }`}
      style={{ borderColor: selected ? '#3b82f6' : color }}
    >
      <Handle type="target" position={Position.Top} className="!bg-gray-400" />
      <div className="flex items-center gap-1 mb-1">
        <span
          className="w-2 h-2 rounded-full inline-block"
          style={{ backgroundColor: color }}
        />
        <span className="text-xs text-gray-400 uppercase tracking-wide font-medium ml-1">
          {node.type}
        </span>
      </div>
      <div className="text-sm font-semibold text-gray-100 truncate" title={node.name}>
        {label}
      </div>
      <div className="text-xs text-gray-500 mt-0.5 truncate" title={node.domain}>
        {node.domain}
      </div>
      <Handle type="source" position={Position.Bottom} className="!bg-gray-400" />
    </div>
  );
}

const nodeTypes = { codeNode: CodeNodeComponent };

function filterNodesByQuery(
  graph: CodebaseGraph,
  searchQuery: string,
  filterTypes: Set<string>,
  filterDomains: Set<string>,
): CodeNode[] {
  const lowerQuery = searchQuery.toLowerCase().trim();
  const searchActive = lowerQuery.length > 0;

  return graph.nodes.filter(n => {
    if (filterTypes.size > 0 && !filterTypes.has(n.type)) return false;
    if (filterDomains.size > 0 && !filterDomains.has(n.domain)) return false;
    if (searchActive && !n.name.toLowerCase().includes(lowerQuery) && !n.description.toLowerCase().includes(lowerQuery)) {
      return false;
    }
    return true;
  });
}

function convertToFlowEdges(
  graph: CodebaseGraph,
  visibleNodeIds: Set<string>,
): Edge[] {
  return graph.edges
    .filter(e => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target))
    .map(e => {
      const color = EDGE_TYPE_COLORS[e.type];
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: 'smoothstep',
        animated: e.type === 'calls',
        style: { stroke: color, strokeWidth: e.type === 'extends' ? 2.5 : 1.5 },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color,
          width: 16,
          height: 16,
        },
        label: e.type,
        labelStyle: { fontSize: 10, fill: color, fontWeight: 600 },
        labelBgStyle: { fill: '#1f2937', fillOpacity: 0.85 },
        labelBgPadding: [4, 2] as [number, number],
        labelBgBorderRadius: 4,
      };
    });
}

function computeLayout(nodes: Node[], edges: Edge[]): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  if (nodes.length === 0) return positions;

  const adjacency = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  const nodeSet = new Set(nodes.map(n => n.id));

  for (const n of nodes) {
    adjacency.set(n.id, []);
    inDegree.set(n.id, 0);
  }

  for (const e of edges) {
    if (nodeSet.has(e.source) && nodeSet.has(e.target)) {
      adjacency.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
    }
  }

  const layers: string[][] = [];
  const remaining = new Set(nodes.map(n => n.id));

  while (remaining.size > 0) {
    const current = Array.from(remaining).filter(id => (inDegree.get(id) ?? 0) === 0);
    if (current.length === 0) {
      layers.push(Array.from(remaining));
      break;
    }
    layers.push(current);
    for (const id of current) {
      remaining.delete(id);
      for (const neighbor of adjacency.get(id) ?? []) {
        inDegree.set(neighbor, (inDegree.get(neighbor) ?? 1) - 1);
      }
    }
  }

  const MAX_PER_LAYER = 20;

  for (const n of nodes) {
    const layerIdx = layers.findIndex(l => l.includes(n.id));
    const layer = layerIdx === -1 ? 0 : layerIdx;
    const posInLayer = layers[layer]?.indexOf(n.id) ?? 0;
    const center = (MAX_PER_LAYER - 1) / 2;

    positions.set(n.id, {
      x: (posInLayer - center) * 320 + 400,
      y: layer * 200 + 100,
    });
  }

  return positions;
}

function computeBusinessLayout(nodes: Node[], _edges: Edge[]): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  const clusters = new Map<string, string[]>();

  for (const n of nodes) {
    const node = n.data.node as CodeNode;
    const key = node.domain;
    if (!clusters.has(key)) clusters.set(key, []);
    clusters.get(key)!.push(n.id);
  }

  const domains = Array.from(clusters.keys());
  const COLS = Math.ceil(Math.sqrt(domains.length));

  for (const n of nodes) {
    const node = n.data.node as CodeNode;
    const col = (domains.indexOf(node.domain) % COLS);
    const row = Math.floor(domains.indexOf(node.domain) / COLS);
    const domainX = col * 800 + 200;
    const domainY = row * 600 + 100;

    const clusterIds = clusters.get(node.domain) ?? [];
    const idx = clusterIds.indexOf(n.id);
    const perRow = Math.ceil(Math.sqrt(clusterIds.length));
    const xOffset = (idx % perRow) * 280;
    const yOffset = Math.floor(idx / perRow) * 160;

    positions.set(n.id, {
      x: domainX + xOffset,
      y: domainY + yOffset,
    });
  }

  return positions;
}

export default function GraphCanvas({
  graph,
  selectedNodeId,
  onNodeSelect,
  viewMode,
  searchQuery,
  filterTypes,
  filterDomains,
}: GraphCanvasProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const layoutPositions = useRef<Map<string, { x: number; y: number }>>(new Map());
  const [shiftHeld, setShiftHeld] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Shift') setShiftHeld(true); };
    const onKeyUp = (e: KeyboardEvent) => { if (e.key === 'Shift') setShiftHeld(false); };
    const onBlur = () => setShiftHeld(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Recompute layout only when graph or viewMode changes
  useEffect(() => {
    const allNodes = graph.nodes.map(n => ({
      id: n.id,
      type: 'codeNode' as const,
      position: { x: 0, y: 0 },
      data: { node: n, label: buildDisambiguatedLabel(n, graph.nodes) },
      selected: n.id === selectedNodeId,
    }));
    const allEdges = convertToFlowEdges(graph, new Set(graph.nodes.map(n => n.id)));
    const layoutFn = viewMode === 'business' ? computeBusinessLayout : computeLayout;
    const newPositions = layoutFn(allNodes, allEdges);

    layoutPositions.current = newPositions;

    const filtered = filterNodesByQuery(graph, searchQuery, filterTypes, filterDomains);
    const visibleIds = new Set(filtered.map(n => n.id));
    const filteredEdges = convertToFlowEdges(graph, visibleIds);

    setNodes(
      filtered.map(n => ({
        id: n.id,
        type: 'codeNode',
        position: layoutPositions.current.get(n.id) ?? { x: 0, y: 0 },
        data: { node: n, label: buildDisambiguatedLabel(n, graph.nodes) },
        selected: n.id === selectedNodeId,
      })),
    );
    setEdges(filteredEdges);
  }, [graph, viewMode]);

  // Update visibility and selection when filters/search/selection change
  useEffect(() => {
    const filtered = filterNodesByQuery(graph, searchQuery, filterTypes, filterDomains);
    const visibleIds = new Set(filtered.map(n => n.id));
    const filteredEdges = convertToFlowEdges(graph, visibleIds);

    setNodes(prev => {
      const existingPositions = new Map(prev.map(n => [n.id, n.position]));
      return filtered.map(n => ({
        id: n.id,
        type: 'codeNode' as const,
        position: existingPositions.get(n.id) ?? layoutPositions.current.get(n.id) ?? { x: 0, y: 0 },
        data: { node: n, label: buildDisambiguatedLabel(n, graph.nodes) },
        selected: n.id === selectedNodeId,
      }));
    });
    setEdges(filteredEdges);
  }, [searchQuery, filterTypes, filterDomains, selectedNodeId, graph]);

  const onNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      const id = node.id === selectedNodeId ? null : node.id;
      onNodeSelect(id);
    },
    [selectedNodeId, onNodeSelect],
  );

  const onPaneClick = useCallback(() => {
    if (selectedNodeId) {
      onNodeSelect(null);
    }
  }, [selectedNodeId, onNodeSelect]);

  return (
    <div className="w-full h-full relative">
      {!selectedNodeId && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-10 pointer-events-none">
          <div className="bg-gray-900/90 border border-gray-700 rounded-lg px-4 py-2 text-sm text-gray-300 shadow-lg backdrop-blur-sm">
            Click a node to inspect details · Shift+drag to move nodes · Scroll to zoom
          </div>
        </div>
      )}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.1}
        maxZoom={4}
        deleteKeyCode={null}
        multiSelectionKeyCode="Shift"
        panOnDrag={[0, 1, 2]}
        panOnScroll={false}
        selectionOnDrag={false}
        nodesDraggable={shiftHeld}
      >
        <Controls className="!bg-gray-800 !border-gray-700 !text-gray-200" />
        <Background color="#374151" gap={20} size={1} />
      </ReactFlow>
    </div>
  );
}

export { nodeTypes };
