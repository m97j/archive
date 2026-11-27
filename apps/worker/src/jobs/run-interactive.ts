import { interactiveSourceByteLimit } from "@archive/contracts";
import {
  claimJobs,
  completeInteractivePreparation,
  failJob,
  hashInteractiveSource,
  INTERACTIVE_JOB,
  loadInteractiveSource,
  type ArchiveDatabase,
} from "@archive/db";
import { bundleInteractiveFiles } from "./interactive-bundle.js";

export async function prepareInteractiveHtml(
  source: string,
  files: Record<string, string> = {},
): Promise<string> {
  if (
    Buffer.byteLength(source, "utf8") > interactiveSourceByteLimit ||
    !source.trim() ||
    source.includes("\0")
  ) {
    throw new Error("INVALID_INTERACTIVE_HTML");
  }

  return bundleInteractiveFiles(source, files);
}

export async function runInteractiveBatch(
  db: ArchiveDatabase,
  workerId: string,
  batchSize = 10,
  now = new Date(),
): Promise<{ claimed: number; prepared: number; failed: number }> {
  const jobs = await claimJobs(db, workerId, INTERACTIVE_JOB, batchSize, now);
  let prepared = 0;
  let failed = 0;
  for (const job of jobs) {
    try {
      const revisionId = job.payload.revisionId;
      if (typeof revisionId !== "string") throw new Error("INVALID_INTERACTIVE_JOB");
      const source = await loadInteractiveSource(db, revisionId);
      if (!source || source.sourceHash !== hashInteractiveSource(source.html, source.files)) {
        throw new Error("INTERACTIVE_SOURCE_MISMATCH");
      }
      await completeInteractivePreparation(
        db,
        job.id,
        workerId,
        revisionId,
        source.sourceHash,
        await prepareInteractiveHtml(source.html, source.files),
      );
      prepared += 1;
    } catch {
      const retryAt = new Date(now.getTime() + 2_000 * 2 ** (job.attempts - 1));
      await failJob(db, job, workerId, "INTERACTIVE_PREPARATION_FAILED", retryAt);
      failed += 1;
    }
  }
  return { claimed: jobs.length, prepared, failed };
}
