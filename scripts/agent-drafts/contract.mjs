import * as z from "zod/v4";

const locale = z.enum(["en", "ko", "ja", "zh", "es", "fr", "de"]);
const canonicalKey = z
  .string()
  .max(160)
  .regex(/^[a-z0-9][a-z0-9._/-]*$/);
const interactiveKey = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const interactiveFileName = z
  .string()
  .max(100)
  .regex(/^[A-Za-z0-9_-]+(?:[.][A-Za-z0-9_-]+)*[.](?:js|css)$/);
const interactiveSource = z
  .string()
  .max(200_000)
  .refine((value) => !value.includes("\0"));

export const maxRequestBytes = 2_100_000;

const requestId = z
  .uuid()
  .describe("Client-generated UUID. Reuse it when retrying the same submission.");
const documentFields = {
  locale,
  slug: z.string().min(1).max(240),
  title: z.string().min(1).max(500),
  description: z.string().max(2_000).optional(),
  sourceMarkdown: z.string().min(1).max(2_000_000),
};

export const documentDraftInput = z.strictObject({
  requestId,
  canonicalKey,
  ...documentFields,
});

export const documentRevisionInput = z.strictObject({
  requestId,
  contentId: z.uuid(),
  sourceRevisionId: z.uuid(),
  ...documentFields,
});

export const readDocumentInput = z.strictObject({ contentId: z.uuid(), locale });
export const documentSource = z.object({
  contentId: readDocumentInput.shape.contentId,
  revisionId: z.uuid(),
  ...documentFields,
});

export const interactiveDraftInput = z.strictObject({
  requestId: documentDraftInput.shape.requestId,
  key: interactiveKey,
  title: z.string().min(1).max(200),
  html: interactiveSource.refine((value) => value.length > 0),
  files: z.record(interactiveFileName, interactiveSource).optional(),
  presets: z.record(
    interactiveKey,
    z.record(interactiveKey, z.union([z.string().max(500), z.number(), z.boolean()])),
  ),
});

export const statusInput = z.strictObject({ receiptId: z.uuid() });

export const draftReceipt = z.object({
  receiptId: statusInput.shape.receiptId,
  kind: z.enum(["document", "interactive"]),
  key: canonicalKey,
  revisionId: z.uuid(),
  revisionNumber: z.int().positive(),
  status: z.enum(["PENDING", "READY", "FAILED"]),
  contentId: z.uuid().optional(),
  locale: locale.optional(),
});
