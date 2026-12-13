/**
 * Background jobs (pg-boss). SHARED contract: modules declare `JobDefinition`s, the server registers them.
 * Handlers must be idempotent: a job may run more than once.
 */
import { PgBoss } from 'pg-boss';
import type { Logger } from '../lib/logger.js';

export interface JobDefinition<T = unknown> {
  /** Globally unique, "<module>.<verb>", e.g. "lexicon.import". */
  name: string;
  handler: (data: T, meta: { jobId: string; signal: AbortSignal }) => Promise<void>;
  /** Max concurrent runs of this job. Default 1 (the machine has 2 cores). */
  concurrency?: number;
}

export interface JobQueue {
  enqueue<T>(name: string, data: T, opts?: { singletonKey?: string }): Promise<string | null>;
  register(jobs: JobDefinition[]): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** In-memory queue for tests and tooling: records jobs and runs them on demand (`drain`). */
export function createMemoryQueue() {
  const handlers = new Map<string, JobDefinition>();
  const pending: { id: string; name: string; data: unknown; key?: string }[] = [];
  let seq = 0;
  const queue: JobQueue & { pending: typeof pending; drain(): Promise<void> } = {
    pending,
    async enqueue(name, data, opts) {
      if (opts?.singletonKey && pending.some((j) => j.key === opts.singletonKey)) return null;
      const id = `job-${++seq}`;
      pending.push({ id, name, data, key: opts?.singletonKey });
      return id;
    },
    async register(jobs) {
      for (const j of jobs) handlers.set(j.name, j);
    },
    async start() {},
    async stop() {},
    async drain() {
      while (pending.length > 0) {
        const job = pending.shift()!;
        const def = handlers.get(job.name);
        if (!def) throw new Error(`No handler registered for job ${job.name}`);
        await def.handler(job.data, { jobId: job.id, signal: new AbortController().signal });
      }
    },
  };
  return queue;
}

export function createPgBossQueue(connectionString: string, logger: Logger): JobQueue {
  const boss = new PgBoss({ connectionString, schema: 'pgboss' });
  boss.on('error', (err) => logger.error({ err }, 'pg-boss error'));
  return {
    async enqueue(name, data, opts) {
      return boss.send(
        name,
        data as object,
        opts?.singletonKey ? { singletonKey: opts.singletonKey } : {},
      );
    },
    async register(jobs) {
      for (const job of jobs) {
        await boss.createQueue(job.name);
        await boss.work(
          job.name,
          { batchSize: 1, localConcurrency: job.concurrency ?? 1 },
          async ([j]) => {
            if (!j) return;
            const ctl = new AbortController();
            await job.handler(j.data, { jobId: j.id, signal: ctl.signal });
          },
        );
      }
    },
    async start() {
      await boss.start();
    },
    async stop() {
      await boss.stop({ graceful: true, timeout: 10_000 });
    },
  };
}
