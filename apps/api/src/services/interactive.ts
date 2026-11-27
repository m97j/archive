import {
  createInteractiveRevision,
  getInteractiveRevision,
  listInteractiveRevisions,
  publishInteractiveRevision,
  resolvePublicInteractive,
  resolveStandaloneInteractive,
  type ArchiveDatabase,
} from "@archive/db";
import type { InteractiveDraftInput } from "@archive/contracts";

export function interactiveService(db: ArchiveDatabase) {
  return {
    create: (input: InteractiveDraftInput, actorId: string) =>
      createInteractiveRevision(db, input, actorId),
    get: (key: string, revision: number) => getInteractiveRevision(db, key, revision),
    list: () => listInteractiveRevisions(db),
    publish: (key: string, revision: number, actorId: string, standalone?: boolean) =>
      publishInteractiveRevision(db, key, revision, actorId, standalone),
    resolveStandalone: (key: string) => resolveStandaloneInteractive(db, key),
    resolve: (input: Parameters<typeof resolvePublicInteractive>[1]) =>
      resolvePublicInteractive(db, input),
  };
}

export type InteractiveService = ReturnType<typeof interactiveService>;
