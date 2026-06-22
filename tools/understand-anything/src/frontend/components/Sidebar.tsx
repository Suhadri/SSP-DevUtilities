import { useState, useMemo } from 'react';
import { CodebaseGraph, CodeNode, ExplainResult } from '@shared/types';
import { ViewMode } from './GraphCanvas';
import { fetchExplain, refreshGraph } from '../utils/api';

const NODE_TYPE_COLORS: Record<CodeNode['type'], string> = {
  file: '#3b82f6',
  class: '#22c55e',
  function: '#f59e0b',
  interface: '#a855f7',
  wiki: '#ec4899',
};

function CollapsibleSection({ title, defaultOpen, children, desc }: { title: string; defaultOpen?: boolean; children: React.ReactNode; desc?: string }) {
  const [open, setOpen] = useState(defaultOpen ?? true);
  return (
    <div className="border-b border-gray-800">
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between px-4 py-2.5 text-xs text-gray-400 uppercase tracking-wider font-medium hover:text-gray-200 transition-colors"
      >
        <div className="flex items-center gap-1.5">
          <span>{title}</span>
          {desc && <span className="text-[10px] text-gray-600 font-normal normal-case tracking-normal">— {desc}</span>}
        </div>
        <svg className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && <div className="px-4 pb-3">{children}</div>}
    </div>
  );
}

interface SidebarProps {
  graph: CodebaseGraph;
  selectedNodeId: string | null;
  viewMode: ViewMode;
  searchQuery: string;
  filterTypes: Set<string>;
  filterDomains: Set<string>;
  onViewModeChange: (mode: ViewMode) => void;
  onSearchQueryChange: (q: string) => void;
  onFilterTypesChange: (types: Set<string>) => void;
  onFilterDomainsChange: (domains: Set<string>) => void;
  onNodeSelect: (id: string | null) => void;
  onRefresh: (graph: CodebaseGraph) => void;
  onHome: () => void;
}

const VIEW_OPTIONS: { value: ViewMode; label: string; desc: string }[] = [
  { value: 'technical', label: 'Technical', desc: 'Full dependency graph with all nodes and edges' },
  { value: 'business', label: 'Business Logic', desc: 'Nodes grouped by business domain' },
  { value: 'guided', label: 'Guided Tours', desc: 'Follow execution paths through the codebase' },
  { value: 'diff', label: 'Diff Impact', desc: 'See what a change would affect' },
];

const NODE_TYPES: CodeNode['type'][] = ['file', 'class', 'function', 'interface'];

function highlightText(text: string, query: string) {
  if (!query.trim()) return text;
  const lower = text.toLowerCase();
  const q = query.toLowerCase().trim();
  const idx = lower.indexOf(q);
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <span className="bg-yellow-500/30 text-yellow-200 rounded px-0.5">{text.slice(idx, idx + q.length)}</span>
      {text.slice(idx + q.length)}
    </>
  );
}

export default function Sidebar({
  graph,
  selectedNodeId,
  viewMode,
  searchQuery,
  filterTypes,
  filterDomains,
  onViewModeChange,
  onSearchQueryChange,
  onFilterTypesChange,
  onFilterDomainsChange,
  onNodeSelect,
  onRefresh,
  onHome,
}: SidebarProps) {
  const [explain, setExplain] = useState<ExplainResult | null>(null);
  const [explainLoading, setExplainLoading] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);
  const [guidedTarget, setGuidedTarget] = useState('');
  const [refreshLoading, setRefreshLoading] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const domains = useMemo(() => {
    const set = new Set<string>();
    for (const n of graph.nodes) set.add(n.domain);
    return Array.from(set).sort();
  }, [graph.nodes]);

  const stats = useMemo(() => {
    const byType = new Map<CodeNode['type'], number>();
    for (const n of graph.nodes) {
      byType.set(n.type, (byType.get(n.type) ?? 0) + 1);
    }
    return {
      total: graph.nodes.length,
      edges: graph.edges.length,
      byType: Array.from(byType.entries()).sort((a, b) => b[1] - a[1]),
    };
  }, [graph.nodes, graph.edges]);

  const selectedNode = useMemo(() => {
    if (!selectedNodeId) return null;
    return graph.nodes.find(n => n.id === selectedNodeId) ?? null;
  }, [selectedNodeId, graph.nodes]);

  const relatedNodes = useMemo(() => {
    if (!selectedNodeId) return [];
    const neighborIds = new Set<string>();
    for (const e of graph.edges) {
      if (e.source === selectedNodeId) neighborIds.add(e.target);
      if (e.target === selectedNodeId) neighborIds.add(e.source);
    }
    return graph.nodes.filter(n => neighborIds.has(n.id));
  }, [selectedNodeId, graph.nodes, graph.edges]);

  const guidedResults = useMemo(() => {
    if (viewMode !== 'guided' || !guidedTarget.trim()) return [];
    const q = guidedTarget.trim().toLowerCase();
    return graph.nodes
      .filter(n => n.name.toLowerCase().includes(q) || n.description.toLowerCase().includes(q))
      .slice(0, 20);
  }, [viewMode, guidedTarget, graph.nodes]);

  function handleSelectNode(id: string) {
    onNodeSelect(id);
    setExplain(null);
    setExplainError(null);
    setExplainLoading(true);
    fetchExplain(id)
      .then(setExplain)
      .catch(e => setExplainError(e.message))
      .finally(() => setExplainLoading(false));
  }

  async function handleRefresh() {
    setRefreshLoading(true);
    setRefreshError(null);
    try {
      const result = await refreshGraph();
      onRefresh(result.graph);
    } catch (err) {
      setRefreshError((err as Error).message);
    } finally {
      setRefreshLoading(false);
    }
  }

  function toggleType(type: CodeNode['type']) {
    const next = new Set(filterTypes);
    if (next.has(type)) next.delete(type);
    else next.add(type);
    onFilterTypesChange(next);
  }

  function toggleDomain(domain: string) {
    const next = new Set(filterDomains);
    if (next.has(domain)) next.delete(domain);
    else next.add(domain);
    onFilterDomainsChange(next);
  }

  return (
    <aside className="w-80 h-full flex flex-col bg-gray-900 border-r border-gray-800 overflow-y-auto">
      <div className="px-4 py-3 border-b border-gray-800">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold text-white tracking-tight">Understand Anything</h1>
            <p className="text-xs text-gray-500 mt-0.5">
              {stats.total} nodes · {stats.edges} edges
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={handleRefresh}
              disabled={refreshLoading}
              className="p-1.5 text-gray-400 hover:text-white hover:bg-gray-800 rounded transition-colors disabled:opacity-50"
              title="Re-parse current project"
            >
              <svg className={`w-4 h-4 ${refreshLoading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
            <button
              onClick={onHome}
              className="p-1.5 text-gray-400 hover:text-white hover:bg-gray-800 rounded transition-colors"
              title="Back to home"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
              </svg>
            </button>
          </div>
        </div>
        {refreshError && (
          <p className="text-xs text-red-400 mt-1">{refreshError}</p>
        )}
      </div>

      {/* Legend */}
      <CollapsibleSection title="Legend" defaultOpen={true} desc="node colors & symbols">
        <div className="grid grid-cols-2 gap-1.5">
          {Object.entries(NODE_TYPE_COLORS).filter(([t]) => t !== 'wiki').map(([type, color]) => (
            <div key={type} className="flex items-center gap-2 text-xs text-gray-300">
              <span className="w-2.5 h-2.5 rounded-full inline-block shrink-0" style={{ backgroundColor: color }} />
              <span className="capitalize">{type}</span>
            </div>
          ))}
        </div>
        <div className="mt-2 flex items-center gap-2 text-xs text-gray-500">
          <svg className="w-4 h-4" viewBox="0 0 16 16">
            <line x1="2" y1="8" x2="14" y2="8" stroke="#6b7280" strokeWidth="2" markerEnd="url(#arrow)" />
            <polyline points="10,4 14,8 10,12" fill="none" stroke="#6b7280" strokeWidth="1.5" />
          </svg>
          <span>imports / calls / extends</span>
        </div>
      </CollapsibleSection>

      <CollapsibleSection title="View Mode" defaultOpen={true} desc="layout style">
        <div className="flex flex-wrap gap-1">
          {VIEW_OPTIONS.map(opt => (
            <button
              key={opt.value}
              onClick={() => onViewModeChange(opt.value)}
              className={`text-xs px-2.5 py-1.5 rounded transition-colors ${
                viewMode === opt.value
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-800 text-gray-400 hover:bg-gray-700'
              }`}
              title={opt.desc}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </CollapsibleSection>

      <CollapsibleSection title="Search" defaultOpen={true} desc="filter by name">
        <input
          type="text"
          value={searchQuery}
          onChange={e => onSearchQueryChange(e.target.value)}
          placeholder="Type to filter nodes..."
          className="w-full bg-gray-800 border border-gray-700 rounded px-2.5 py-1.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
      </CollapsibleSection>

      <CollapsibleSection title="Node Types" defaultOpen={false} desc="toggle visibility">
        <div className="flex flex-wrap gap-1.5">
          {NODE_TYPES.map(type => (
            <button
              key={type}
              onClick={() => toggleType(type)}
              className={`text-xs px-2 py-1 rounded ${
                filterTypes.has(type)
                  ? 'bg-gray-600 text-gray-200 line-through'
                  : 'bg-gray-800 text-gray-400 hover:bg-gray-700'
              }`}
            >
              {type}
            </button>
          ))}
        </div>
      </CollapsibleSection>

      <CollapsibleSection title="Domains" defaultOpen={false} desc="toggle visibility">
        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
          {domains.map(domain => (
            <button
              key={domain}
              onClick={() => toggleDomain(domain)}
              className={`text-xs px-2 py-0.5 rounded ${
                filterDomains.has(domain)
                  ? 'bg-gray-600 text-gray-200 line-through'
                  : 'bg-gray-800 text-gray-400 hover:bg-gray-700'
              }`}
            >
              {domain}
            </button>
          ))}
        </div>
      </CollapsibleSection>

      <div className="flex-1 overflow-y-auto">
        {viewMode === 'guided' && (
          <div className="border-b border-gray-800">
            <CollapsibleSection title="Guided Tour" defaultOpen={true} desc="find a node to explore">
              <input
                type="text"
                value={guidedTarget}
                onChange={e => setGuidedTarget(e.target.value)}
                placeholder="Search for a node..."
                className="w-full bg-gray-800 border border-gray-700 rounded px-2.5 py-1.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-blue-500 mb-2"
              />
              {guidedResults.length > 0 && (
                <ul className="space-y-0.5">
                  {guidedResults.map(n => (
                    <li key={n.id}>
                      <button
                        onClick={() => handleSelectNode(n.id)}
                        className="w-full text-left text-xs text-gray-300 hover:text-blue-400 hover:bg-gray-800 rounded px-2 py-1 truncate"
                      >
                        {n.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </CollapsibleSection>
          </div>
        )}

        {selectedNode && (
          <CollapsibleSection title="Details" defaultOpen={true} desc="selected node">
            <div className="space-y-1.5 text-xs">
              <div>
                <span className="text-gray-500">Name:</span>{' '}
                <span className="text-gray-200 font-mono">{highlightText(selectedNode.name, searchQuery)}</span>
              </div>
              <div>
                <span className="text-gray-500">Type:</span>{' '}
                <span className="text-gray-200">{selectedNode.type}</span>
              </div>
              <div>
                <span className="text-gray-500">Domain:</span>{' '}
                <span className="text-gray-200">{selectedNode.domain}</span>
              </div>
              <div>
                <span className="text-gray-500">File:</span>{' '}
                <span className="text-gray-200 font-mono text-[11px] break-all">{selectedNode.path}</span>
              </div>
              <div>
                <span className="text-gray-500">Lines:</span>{' '}
                <span className="text-gray-200">{selectedNode.lineStart}–{selectedNode.lineEnd}</span>
              </div>
              <div className="mt-2">
                <span className="text-gray-500">Description:</span>
                <p className="text-gray-300 mt-0.5 leading-relaxed">{selectedNode.description}</p>
              </div>
            </div>

            {explainLoading && (
              <div className="mt-2 text-xs text-gray-500">Loading explanation...</div>
            )}
            {explainError && (
              <div className="mt-2 text-xs text-red-400">{explainError}</div>
            )}
            {explain && !explainLoading && (
              <div className="mt-2">
                <h3 className="text-xs font-medium text-gray-400 mb-1">Summary</h3>
                <p className="text-xs text-gray-300 leading-relaxed">{explain.summary}</p>
              </div>
            )}

            {relatedNodes.length > 0 && (
              <div className="mt-3">
                <h3 className="text-xs font-medium text-gray-400 mb-1">
                  Related ({relatedNodes.length})
                </h3>
                <ul className="space-y-0.5 max-h-40 overflow-y-auto">
                  {relatedNodes.map(n => (
                    <li key={n.id}>
                      <button
                        onClick={() => handleSelectNode(n.id)}
                        className="w-full text-left text-xs text-gray-400 hover:text-blue-400 truncate font-mono"
                      >
                        {n.name}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CollapsibleSection>
        )}

        {!selectedNode && (
          <CollapsibleSection title="Stats" defaultOpen={true} desc="overview">
            <div className="space-y-1 text-xs">
              {stats.byType.map(([type, count]) => (
                <div key={type} className="flex justify-between">
                  <span className="text-gray-400 capitalize">{type}</span>
                  <span className="text-gray-200 font-mono">{count}</span>
                </div>
              ))}
            </div>
          </CollapsibleSection>
        )}
      </div>

      <div className="px-4 py-2 border-t border-gray-800 text-[10px] text-gray-600">
        Understand Anything v0.1.0
      </div>
    </aside>
  );
}
