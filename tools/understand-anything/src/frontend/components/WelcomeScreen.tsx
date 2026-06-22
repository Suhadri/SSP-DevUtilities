import { useState, useEffect, useRef } from 'react';
import { CodebaseGraph, RecentProject, fetchRecents, openDirectory, removeRecent, cloneRepository } from '../utils/api';

interface WelcomeScreenProps {
  onGraphLoaded: (graph: CodebaseGraph) => void;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  const diffHour = Math.floor(diffMs / 3600000);
  const diffDay = Math.floor(diffMs / 86400000);

  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHour < 24) return `${diffHour}h ago`;
  if (diffDay < 7) return `${diffDay}d ago`;
  return d.toLocaleDateString();
}

interface CloneProgressState {
  active: boolean;
  stage: string;
  percent: number;
  message: string;
}

export default function WelcomeScreen({ onGraphLoaded }: WelcomeScreenProps) {
  const [dirPath, setDirPath] = useState('');
  const [gitUrl, setGitUrl] = useState('');
  const [gitBranch, setGitBranch] = useState('');
  const [recents, setRecents] = useState<RecentProject[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cloneProgress, setCloneProgress] = useState<CloneProgressState>({
    active: false,
    stage: '',
    percent: 0,
    message: '',
  });
  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    fetchRecents()
      .then(setRecents)
      .catch(() => {});
    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

  async function handleOpen() {
    const trimmed = dirPath.trim();
    if (!trimmed) return;

    setLoading(true);
    setError(null);
    try {
      const result = await openDirectory(trimmed);
      setRecents(result.recent);
      onGraphLoaded(result.graph);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleClone() {
    const trimmed = gitUrl.trim();
    if (!trimmed) return;

    setError(null);
    setCloneProgress({ active: true, stage: 'starting', percent: 0, message: 'Starting...' });

    try {
      const jobId = await cloneRepository(trimmed, gitBranch.trim() || undefined);

      const es = new EventSource(`/api/clone/status/${jobId}`);
      eventSourceRef.current = es;

      es.addEventListener('progress', (e: MessageEvent) => {
        const data = JSON.parse(e.data);
        setCloneProgress({
          active: true,
          stage: data.stage,
          percent: data.percent,
          message: data.message,
        });
      });

      es.addEventListener('complete', async (e: MessageEvent) => {
        es.close();
        eventSourceRef.current = null;
        const data = JSON.parse(e.data);
        setCloneProgress(prev => ({ ...prev, active: false, stage: 'loading', percent: 100, message: 'Loading graph...' }));
        try {
          const result = await openDirectory(data.dirPath);
          setRecents(result.recent);
          onGraphLoaded(result.graph);
        } catch (err) {
          setError((err as Error).message);
          setCloneProgress({ active: false, stage: '', percent: 0, message: '' });
        }
      });

      es.addEventListener('error', (e: MessageEvent) => {
        es.close();
        eventSourceRef.current = null;
        let errMsg = 'Clone failed';
        try {
          const data = JSON.parse(e.data);
          errMsg = data.error || errMsg;
        } catch {}
        setError(errMsg);
        setCloneProgress({ active: false, stage: '', percent: 0, message: '' });
      });
    } catch (err) {
      setError((err as Error).message);
      setCloneProgress({ active: false, stage: '', percent: 0, message: '' });
    }
  }

  async function handleRecentClick(path: string) {
    setDirPath(path);
    setLoading(true);
    setError(null);
    try {
      const result = await openDirectory(path);
      setRecents(result.recent);
      onGraphLoaded(result.graph);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleRemoveRecent(e: React.MouseEvent, path: string) {
    e.stopPropagation();
    try {
      const updated = await removeRecent(path);
      setRecents(updated);
    } catch {
      setRecents(recents.filter(r => r.path !== path));
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') handleOpen();
  }

  function handleCloneKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') handleClone();
  }

  return (
    <div className="w-full h-full flex items-center justify-center bg-gray-950 overflow-y-auto">
      <div className="max-w-lg w-full px-6 py-12">
        <div className="text-center mb-10">
          <h1 className="text-3xl font-bold text-white tracking-tight mb-2">
            Understand Anything
          </h1>
          <p className="text-gray-400 text-sm">
            Open a local project to explore its dependency graph
          </p>
        </div>

        <div className="bg-gray-900 rounded-xl border border-gray-800 p-5 mb-6">
          <label className="text-xs text-gray-400 uppercase tracking-wider font-medium block mb-2">
            Open Local Directory
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={dirPath}
              onChange={e => setDirPath(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="/home/user/project"
              className="flex-1 bg-gray-800 border border-gray-700 rounded-lg px-3 py-2.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono"
              disabled={loading}
            />
            <button
              onClick={handleOpen}
              disabled={loading || !dirPath.trim()}
              className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <span className="inline-block w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Opening...
                </span>
              ) : (
                'Open'
              )}
            </button>
          </div>

          {error && (
            <div className="mt-3 text-xs text-red-400 bg-red-950/50 border border-red-900/50 rounded-lg px-3 py-2">
              {error}
            </div>
          )}
        </div>

        <div className="bg-gray-900 rounded-xl border border-gray-800 p-5 mb-6">
          <label className="text-xs text-gray-400 uppercase tracking-wider font-medium block mb-2">
            Clone Git Repository
          </label>
          <div className="flex gap-2 mb-2">
            <input
              type="text"
              value={gitUrl}
              onChange={e => setGitUrl(e.target.value)}
              onKeyDown={handleCloneKeyDown}
              placeholder="https://github.com/user/repo.git"
              className="flex-1 bg-gray-800 border border-gray-700 rounded-lg px-3 py-2.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono"
              disabled={cloneProgress.active}
            />
            <button
              onClick={handleClone}
              disabled={cloneProgress.active || !gitUrl.trim()}
              className="px-5 py-2.5 bg-green-700 hover:bg-green-600 disabled:bg-gray-700 disabled:text-gray-500 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              {cloneProgress.active ? (
                <span className="flex items-center gap-2">
                  <span className="inline-block w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Clone
                </span>
              ) : (
                'Clone'
              )}
            </button>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={gitBranch}
              onChange={e => setGitBranch(e.target.value)}
              placeholder="branch (optional, default: default)"
              className="flex-1 bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-xs text-gray-400 placeholder-gray-600 focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono"
              disabled={cloneProgress.active}
            />
          </div>
          {cloneProgress.active && (
            <div className="mt-3">
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-gray-400">{cloneProgress.message || cloneProgress.stage}</span>
                <span className="text-gray-500 font-mono">{cloneProgress.percent}%</span>
              </div>
              <div className="w-full bg-gray-800 rounded-full h-1.5">
                <div
                  className="bg-green-600 h-1.5 rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(cloneProgress.percent, 100)}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {recents.length > 0 && (
          <div className="bg-gray-900 rounded-xl border border-gray-800 p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xs text-gray-400 uppercase tracking-wider font-medium">
                Recent Projects
              </h2>
              <span className="text-[10px] text-gray-600">{recents.length}</span>
            </div>
            <ul className="space-y-1">
              {recents.map(r => (
                <li key={r.path}>
                  <button
                    onClick={() => handleRecentClick(r.path)}
                    disabled={loading}
                    className="w-full flex items-center justify-between text-left px-3 py-2 rounded-lg hover:bg-gray-800 transition-colors group cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="text-sm text-gray-200 font-medium block truncate">
                        {r.name}
                      </span>
                      <span className="text-[11px] text-gray-500 font-mono block truncate mt-0.5">
                        {r.path}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 ml-3 shrink-0">
                      <span className="text-[10px] text-gray-600">
                        {formatDate(r.lastOpened)}
                      </span>
                      <button
                        onClick={e => handleRemoveRecent(e, r.path)}
                        className="text-gray-600 hover:text-red-400 transition-colors p-0.5 text-xs opacity-0 group-hover:opacity-100"
                        title="Remove from recents"
                      >
                        ✕
                      </button>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {recents.length === 0 && !loading && (
          <div className="text-center">
            <p className="text-gray-600 text-xs">
              No recent projects. Open a directory above to get started.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
