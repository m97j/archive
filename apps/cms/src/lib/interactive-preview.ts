import type { InteractiveArtifact, InteractiveRevision } from "@archive/contracts";

export const interactiveEditorFileLimit = 12;
export const interactiveEditorRequestLimit = 900_000;

export function interactivePreparedHtml(revision: InteractiveRevision): string | undefined {
  return (
    revision.preparedHtml ?? (Object.keys(revision.files ?? {}).length ? undefined : revision.html)
  );
}

export interface DocumentPreview {
  html: string;
  interactives?: Record<string, InteractiveArtifact>;
}

export const interactivePreviewKey = (
  key: string,
  revision: number | string,
  preset: string | undefined,
) => [key, revision, preset ?? ""].join(":");
