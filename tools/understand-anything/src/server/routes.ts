import { Router, Request, Response } from 'express';
import { existsSync, statSync } from 'fs';
import { resolve } from 'path';
import { CodebaseGraph, ExplainResult, QueryResult } from '../shared/types.js';
import { loadRecents, addRecent, removeRecent } from './recent.js';
import { createCloneJob, getCloneJob } from './clone.js';

interface RouterDeps {
  getGraph: () => CodebaseGraph | null;
  setGraph: (graph: CodebaseGraph) => void;
  parseAndCache: (rootDir: string, config: import('./config.js').ResolvedConfig) => Promise<CodebaseGraph>;
  getCurrentRoot: () => string | null;
  getCurrentConfig: () => import('./config.js').ResolvedConfig | null;
}

export function createRouter(deps: RouterDeps): Router {
  const router = Router();

  router.get('/api/graph', (_req: Request, res: Response) => {
    const graph = deps.getGraph();
    if (!graph) {
      res.status(404).json({ error: 'No graph available. Run the parser first.' });
      return;
    }
    res.json(graph);
  });

  router.get('/api/explain', (req: Request, res: Response) => {
    const graph = deps.getGraph();
    if (!graph) {
      res.status(404).json({ error: 'No graph available.' });
      return;
    }

    const id = req.query.id;
    if (!id || typeof id !== 'string') {
      res.status(400).json({ error: 'Query parameter "id" is required.' });
      return;
    }

    const node = graph.nodes.find(n => n.id === id);
    if (!node) {
      res.status(404).json({ error: `Node "${id}" not found.` });
      return;
    }

    const incomingEdges = graph.edges.filter(e => e.target === id);
    const outgoingEdges = graph.edges.filter(e => e.source === id);

    const incomingNames = incomingEdges
      .map(e => graph.nodes.find(n => n.id === e.source)?.name)
      .filter(Boolean);
    const outgoingNames = outgoingEdges
      .map(e => graph.nodes.find(n => n.id === e.target)?.name)
      .filter(Boolean);

    const parts: string[] = [node.description];
    if (incomingNames.length > 0) {
      parts.push(`Referenced by: ${incomingNames.join(', ')}.`);
    }
    if (outgoingNames.length > 0) {
      parts.push(`References: ${outgoingNames.join(', ')}.`);
    }

    const result: ExplainResult = {
      node,
      incomingEdges,
      outgoingEdges,
      summary: parts.join(' '),
    };

    res.json(result);
  });

  router.get('/api/query', (req: Request, res: Response) => {
    const graph = deps.getGraph();
    if (!graph) {
      res.status(404).json({ error: 'No graph available.' });
      return;
    }

    const q = req.query.q;
    if (!q || typeof q !== 'string' || q.trim().length === 0) {
      res.status(400).json({ error: 'Query parameter "q" is required.' });
      return;
    }

    const query = q.toLowerCase().trim();
    const scored = graph.nodes.map(node => {
      let score = 0;

      if (node.name.toLowerCase().includes(query)) {
        score += 10;
      }
      if (node.name.toLowerCase() === query) {
        score += 20;
      }
      if (node.description.toLowerCase().includes(query)) {
        score += 5;
      }
      if (node.path.toLowerCase().includes(query)) {
        score += 3;
      }
      if (node.domain.toLowerCase().includes(query)) {
        score += 2;
      }

      const context = `(${node.type}) ${node.path}:${node.lineStart}-${node.lineEnd}`;

      return { node, relevance: score, context };
    });

    const matches = scored
      .filter(s => s.relevance > 0)
      .sort((a, b) => b.relevance - a.relevance)
      .slice(0, 50);

    const result: QueryResult = { matches };
    res.json(result);
  });

  router.get('/api/recent', (_req: Request, res: Response) => {
    const recents = loadRecents();
    res.json(recents);
  });

  router.post('/api/recent/remove', (req: Request, res: Response) => {
    const { path } = req.body;
    if (!path || typeof path !== 'string') {
      res.status(400).json({ error: '"path" is required.' });
      return;
    }
    const updated = removeRecent(path);
    res.json(updated);
  });

  router.post('/api/clone', (req: Request, res: Response) => {
    const { url, branch } = req.body;
    if (!url || typeof url !== 'string') {
      res.status(400).json({ error: '"url" is required.' });
      return;
    }

    try {
      const jobId = createCloneJob(url, branch);
      res.json({ jobId });
    } catch (err) {
      res.status(500).json({ error: `Failed to start clone: ${(err as Error).message}` });
    }
  });

  router.get('/api/clone/status/:jobId', (req: Request, res: Response) => {
    const jobId = req.params.jobId as string;
    const job = getCloneJob(jobId);

    if (!job) {
      res.status(404).json({ error: `Job "${jobId}" not found.` });
      return;
    }

    if (job.status === 'done' && job.result) {
      res.json({ status: 'done', dirPath: job.result.dirPath });
      return;
    }

    if (job.status === 'error') {
      res.json({ status: 'error', error: job.error });
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    const onProgress = (progress: { stage: string; percent: number; message: string }) => {
      res.write(`event: progress\ndata: ${JSON.stringify(progress)}\n\n`);
    };

    const onDone = (result: { dirPath: string }) => {
      res.write(`event: complete\ndata: ${JSON.stringify({ status: 'done', dirPath: result.dirPath })}\n\n`);
      res.end();
      cleanup();
    };

    const onError = (error: string) => {
      res.write(`event: error\ndata: ${JSON.stringify({ status: 'error', error })}\n\n`);
      res.end();
      cleanup();
    };

    const cleanup = () => {
      job.emitter.off('progress', onProgress);
      job.emitter.off('done', onDone);
      job.emitter.off('error', onError);
    };

    job.emitter.on('progress', onProgress);
    job.emitter.on('done', onDone);
    job.emitter.on('error', onError);

    req.on('close', cleanup);
  });

  router.post('/api/refresh', async (_req: Request, res: Response) => {
    const root = deps.getCurrentRoot();
    if (!root) {
      res.status(400).json({ error: 'No project is currently loaded. Open a directory first.' });
      return;
    }

    const config = deps.getCurrentConfig();
    if (!config) {
      res.status(400).json({ error: 'No config is loaded.' });
      return;
    }

    try {
      const graph = await deps.parseAndCache(root, config);
      deps.setGraph(graph);
      res.json({ graph, root });
    } catch (err) {
      res.status(500).json({ error: `Failed to refresh: ${(err as Error).message}` });
    }
  });

  router.post('/api/open', async (req: Request, res: Response) => {
    const dirPath = req.body.path;
    if (!dirPath || typeof dirPath !== 'string') {
      res.status(400).json({ error: '"path" is required.' });
      return;
    }

    const resolved = resolve(dirPath);

    try {
      if (!existsSync(resolved)) {
        res.status(404).json({ error: `Directory not found: ${resolved}` });
        return;
      }
      const stat = statSync(resolved);
      if (!stat.isDirectory()) {
        res.status(400).json({ error: `Not a directory: ${resolved}` });
        return;
      }
    } catch (err) {
      res.status(500).json({ error: `Failed to access path: ${(err as Error).message}` });
      return;
    }

    const config = deps.getCurrentConfig();
    if (!config) {
      res.status(400).json({ error: 'No config is loaded.' });
      return;
    }

    try {
      const graph = await deps.parseAndCache(resolved, config);
      deps.setGraph(graph);
      addRecent(resolved);
      res.json({ graph, recent: loadRecents() });
    } catch (err) {
      res.status(500).json({ error: `Failed to parse project: ${(err as Error).message}` });
    }
  });

  return router;
}
