/**
 * Files of the import module, all below MEDIA_DIR and all with generated names:
 * - `import-work/<jobId>/` holds the upload and unpacked pictures of one job until it is committed or discarded
 * - `imported/<uuid>.<ext>` holds the pictures of committed notes
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { and, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import type { AppContext } from '../../context.js';
import { importJob, importStaging, mediaAsset } from '../../db/schema.js';
import { mediaDir } from '../media/settings.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const HOUR = 3600_000;
/** An import that was never committed is discarded after this time. */
const EXPIRY_MS = 7 * 24 * HOUR;

export function createWorkspace(ctx: Pick<AppContext, 'config' | 'db'>) {
  const root = () => mediaDir(ctx);
  const jobDir = (jobId: string) => {
    if (!UUID.test(jobId)) throw new Error('invalid job id');
    return path.join(root(), 'import-work', jobId);
  };
  const importedDir = () => path.join(root(), 'imported');

  return {
    jobDir,
    uploadPath: (jobId: string) => path.join(jobDir(jobId), 'upload'),

    async saveUpload(jobId: string, body: Buffer) {
      await fs.mkdir(jobDir(jobId), { recursive: true, mode: 0o700 });
      await fs.writeFile(path.join(jobDir(jobId), 'upload'), body, { flag: 'wx', mode: 0o600 });
    },

    removeJob: (jobId: string) => fs.rm(jobDir(jobId), { recursive: true, force: true }),

    /** Absolute path of a committed picture; refuses anything but our own generated names. */
    importedPath(stored: string): string | null {
      const m = /^imported\/([0-9a-f-]{36}\.(?:png|jpg|gif|webp))$/.exec(stored);
      return m ? path.join(importedDir(), m[1]!) : null;
    },
    ensureImportedDir: () => fs.mkdir(importedDir(), { recursive: true, mode: 0o700 }),

    /** Removes files nobody refers to: crashed runs, expired imports, pictures of deleted accounts. */
    async sweep(now = Date.now()): Promise<void> {
      const expired = await ctx.db
        .update(importJob)
        .set({
          status: 'failed',
          finishedAt: new Date(now),
          progress: sql`${importJob.progress} || '{"phase":"failed","error":"This import expired. Please upload the file again."}'::jsonb`,
        })
        .where(
          and(
            sql`${importJob.progress}->>'phase' = 'staged'`,
            lt(importJob.createdAt, new Date(now - EXPIRY_MS)),
          ),
        )
        .returning({ id: importJob.id });
      if (expired.length > 0)
        await ctx.db.delete(importStaging).where(
          inArray(
            importStaging.jobId,
            expired.map((e) => e.id),
          ),
        );

      const old = async (file: string) => {
        const st = await fs.stat(file).catch(() => null);
        return st !== null && now - st.mtimeMs > HOUR;
      };

      const workRoot = path.join(root(), 'import-work');
      for (const id of await fs.readdir(workRoot).catch(() => [])) {
        if (!UUID.test(id) || !(await old(path.join(workRoot, id)))) continue;
        const [job] = await ctx.db
          .select({ phase: sql<string>`${importJob.progress}->>'phase'` })
          .from(importJob)
          .where(eq(importJob.id, id));
        if (!job || job.phase === 'committed' || job.phase === 'failed')
          await fs.rm(path.join(workRoot, id), { recursive: true, force: true });
      }

      const files = await fs.readdir(importedDir()).catch(() => []);
      for (let i = 0; i < files.length; i += 500) {
        const names = files.slice(i, i + 500).map((f) => `imported/${f}`);
        const known = new Set(
          (
            await ctx.db
              .select({ p: mediaAsset.storedPath })
              .from(mediaAsset)
              .where(and(isNotNull(mediaAsset.storedPath), inArray(mediaAsset.storedPath, names)))
          ).map((r) => r.p),
        );
        for (const name of names) {
          const file = this.importedPath(name);
          if (file && !known.has(name) && (await old(file))) await fs.rm(file, { force: true });
        }
      }
    },
  };
}
export type Workspace = ReturnType<typeof createWorkspace>;
