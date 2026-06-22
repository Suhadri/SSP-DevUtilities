import { EventEmitter } from 'events';
import { simpleGit } from 'simple-git';
import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomBytes } from 'crypto';

export interface CloneProgress {
  stage: string;
  percent: number;
  message: string;
}

export interface CloneResult {
  dirPath: string;
}

export interface CloneJob {
  id: string;
  status: 'queued' | 'cloning' | 'parsing' | 'done' | 'error';
  emitter: EventEmitter;
  result?: CloneResult;
  error?: string;
}

const jobs = new Map<string, CloneJob>();
const CLONE_BASE = join(tmpdir(), 'understand-repos');

function ensureBaseDir(): void {
  if (!existsSync(CLONE_BASE)) {
    mkdirSync(CLONE_BASE, { recursive: true });
  }
}

export function createCloneJob(url: string, branch?: string): string {
  ensureBaseDir();
  const hash = randomBytes(8).toString('hex');
  const id = hash;
  const dirName = url.split('/').pop()?.replace(/\.git$/, '') ?? `repo-${hash}`;
  const targetDir = join(CLONE_BASE, `${dirName}-${hash}`);

  const emitter = new EventEmitter();

  const job: CloneJob = {
    id,
    status: 'queued',
    emitter,
  };

  jobs.set(id, job);

  runClone(url, targetDir, branch, job);

  return id;
}

export function getCloneJob(id: string): CloneJob | undefined {
  return jobs.get(id);
}

function emitProgress(job: CloneJob, progress: CloneProgress): void {
  job.emitter.emit('progress', progress);
}

function emitDone(job: CloneJob, result: CloneResult): void {
  job.status = 'done';
  job.result = result;
  job.emitter.emit('done', result);
}

function emitError(job: CloneJob, error: string): void {
  job.status = 'error';
  job.error = error;
  job.emitter.emit('error', error);
}

async function runClone(url: string, targetDir: string, branch: string | undefined, job: CloneJob): Promise<void> {
  job.status = 'cloning';
  emitProgress(job, { stage: 'cloning', percent: 0, message: 'Starting clone...' });

  try {
    const git = simpleGit({ progress: ({ method, stage, progress }) => {
      if (method === 'clone') {
        emitProgress(job, {
          stage: 'cloning',
          percent: progress,
          message: `${stage}: ${progress}%`,
        });
      }
    } });

    const args: string[] = [];
    if (branch) {
      args.push('--branch', branch);
    }
    args.push('--depth', '1');

    emitProgress(job, { stage: 'cloning', percent: 5, message: 'Cloning repository...' });

    await git.clone(url, targetDir, args);

    emitProgress(job, { stage: 'parsing', percent: 90, message: 'Parsing project...' });

    job.status = 'parsing';

    emitDone(job, { dirPath: targetDir });
  } catch (err) {
    emitError(job, (err as Error).message);
  }
}
