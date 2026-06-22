import { useState, useEffect, useCallback } from 'react';
import { CodebaseGraph } from '@shared/types';
import GraphCanvas, { ViewMode } from './components/GraphCanvas';
import Sidebar from './components/Sidebar';
import WelcomeScreen from './components/WelcomeScreen';
import { fetchGraph } from './utils/api';

export default function App() {
  const [graph, setGraph] = useState<CodebaseGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('technical');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterTypes, setFilterTypes] = useState<Set<string>>(new Set());
  const [filterDomains, setFilterDomains] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    fetchGraph()
      .then(g => {
        if (!cancelled) {
          setGraph(g);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, []);

  const handleNodeSelect = useCallback((id: string | null) => {
    setSelectedNodeId(id);
  }, []);

  const handleViewModeChange = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    setSelectedNodeId(null);
  }, []);

  const handleRefresh = useCallback((g: CodebaseGraph) => {
    setGraph(g);
  }, []);

  const handleHome = useCallback(() => {
    setGraph(null);
    setSelectedNodeId(null);
    setSearchQuery('');
    setFilterTypes(new Set());
    setFilterDomains(new Set());
  }, []);

  if (loading) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-gray-950">
        <div className="text-center">
          <div className="animate-spin w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full mx-auto mb-4" />
          <p className="text-gray-400 text-sm">Connecting to server...</p>
        </div>
      </div>
    );
  }

  if (!graph) {
    return <WelcomeScreen onGraphLoaded={g => setGraph(g)} />;
  }

  return (
    <div className="w-full h-full flex bg-gray-950">
      <Sidebar
        graph={graph}
        selectedNodeId={selectedNodeId}
        viewMode={viewMode}
        searchQuery={searchQuery}
        filterTypes={filterTypes}
        filterDomains={filterDomains}
        onViewModeChange={handleViewModeChange}
        onSearchQueryChange={setSearchQuery}
        onFilterTypesChange={setFilterTypes}
        onFilterDomainsChange={setFilterDomains}
        onNodeSelect={handleNodeSelect}
        onRefresh={handleRefresh}
        onHome={handleHome}
      />
      <div className="flex-1 h-full">
        <GraphCanvas
          graph={graph}
          selectedNodeId={selectedNodeId}
          onNodeSelect={handleNodeSelect}
          viewMode={viewMode}
          searchQuery={searchQuery}
          filterTypes={filterTypes}
          filterDomains={filterDomains}
        />
      </div>
    </div>
  );
}
