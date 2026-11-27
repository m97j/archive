import {
  CreateContentInputSchema,
  InteractiveDraftInputSchema,
  interactiveSourceByteLimit,
  LocaleSchema,
  LocalizedDraftInputSchema,
  type InteractiveDraftInput,
} from "@archive/contracts";
import {
  createAgentDraft,
  getAgentDraftReceipt,
  type AgentDocumentDraft,
  type AgentDraftInput,
  type ArchiveDatabase,
} from "@archive/db";
import { Type } from "@sinclair/typebox";
import { TypeCompiler } from "@sinclair/typebox/compiler";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { BuildAppOptions } from "../app.js";
import { uuidPattern } from "../plugins/auth.js";

export function agentDraftService(db: ArchiveDatabase, compilerVersion: string) {
  return {
    create: (actorId: string, requestId: string, input: AgentDraftInput) =>
      createAgentDraft(db, actorId, requestId, input, compilerVersion),
    get: (actorId: string, receiptId: string) => getAgentDraftReceipt(db, actorId, receiptId),
  };
}

export type AgentDraftService = ReturnType<typeof agentDraftService>;

const uuid = Type.String({ pattern: uuidPattern });
const draftProperties = LocalizedDraftInputSchema.properties;
const noNullCharacters = "^[^\\u0000]*$";
const documentDraftSchema = Type.Object(
  {
    requestId: uuid,
    canonicalKey: CreateContentInputSchema.properties.canonicalKey,
    locale: draftProperties.locale,
    title: Type.String({ ...draftProperties.title, pattern: noNullCharacters }),
    description: Type.Optional(
      Type.String({ ...draftProperties.description, pattern: noNullCharacters }),
    ),
    slug: Type.String({ ...draftProperties.slug, pattern: noNullCharacters }),
    sourceMarkdown: Type.String({ ...draftProperties.sourceMarkdown, pattern: noNullCharacters }),
  },
  { additionalProperties: false },
);
const interactiveDraftSchema = Type.Object(
  { ...InteractiveDraftInputSchema.properties, requestId: uuid },
  { additionalProperties: false },
);
const receiptSchema = Type.Object({
  receiptId: uuid,
  kind: Type.Union([Type.Literal("document"), Type.Literal("interactive")]),
  key: Type.String(),
  revisionId: uuid,
  revisionNumber: Type.Integer({ minimum: 1 }),
  status: Type.Union([Type.Literal("PENDING"), Type.Literal("READY"), Type.Literal("FAILED")]),
  contentId: Type.Optional(uuid),
  locale: Type.Optional(LocaleSchema),
});

const documentValidator = TypeCompiler.Compile(documentDraftSchema);
const interactiveValidator = TypeCompiler.Compile(interactiveDraftSchema);

export function registerAgentDraftRoutes(
  app: FastifyInstance,
  drafts: AgentDraftService,
  authenticate: BuildAppOptions["authenticate"],
) {
  const prefix = "/v1/agent/drafts";
  const noStore = async (_request: unknown, reply: FastifyReply) => {
    reply.header("Cache-Control", "private, no-store");
  };
  app.post<{ Body: AgentDocumentDraft & { requestId: string } }>(
    `${prefix}/documents`,
    {
      onRequest: noStore,
      schema: { body: documentDraftSchema, response: { 201: receiptSchema } },
      validatorCompiler: () => (value) =>
        documentValidator.Check(value) ? { value } : { error: new Error("Invalid document draft") },
    },
    async (request, reply) => {
      const actor = await authenticate(request);
      const { requestId, ...body } = request.body;
      if (!body.title.trim() || !body.slug.trim() || !body.sourceMarkdown.trim()) {
        return reply.code(400).send({ error: "INVALID_REQUEST" });
      }
      const receipt = await drafts.create(actor.id, requestId, { kind: "document", body });
      return reply.code(201).send(receipt);
    },
  );
  app.post<{ Body: InteractiveDraftInput & { requestId: string } }>(
    `${prefix}/interactives`,
    {
      onRequest: noStore,
      schema: { body: interactiveDraftSchema, response: { 201: receiptSchema } },
      validatorCompiler: () => (value) =>
        interactiveValidator.Check(value)
          ? { value }
          : { error: new Error("Invalid interactive draft") },
    },
    async (request, reply) => {
      const actor = await authenticate(request);
      const { requestId, ...body } = request.body;
      if (!body.title.trim() || !body.html.trim() || body.title.includes("\0")) {
        return reply.code(400).send({ error: "INVALID_REQUEST" });
      }
      const sourceBytes = [body.html, ...Object.values(body.files ?? {})].reduce(
        (size, part) => size + Buffer.byteLength(part, "utf8"),
        0,
      );
      if (sourceBytes > interactiveSourceByteLimit) {
        return reply.code(413).send({ error: "INTERACTIVE_SOURCE_TOO_LARGE" });
      }
      const receipt = await drafts.create(actor.id, requestId, { kind: "interactive", body });
      return reply.code(201).send(receipt);
    },
  );
  app.get<{ Params: { receiptId: string } }>(
    `${prefix}/:receiptId`,
    {
      onRequest: noStore,
      schema: { params: Type.Object({ receiptId: uuid }), response: { 200: receiptSchema } },
    },
    async (request, reply) => {
      const actor = await authenticate(request);
      const receipt = await drafts.get(actor.id, request.params.receiptId);
      if (!receipt) return reply.code(404).send({ error: "DRAFT_NOT_FOUND" });
      return receipt;
    },
  );
}
