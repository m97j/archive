import {
  AdminDraftSchema,
  CreateContentInputSchema,
  InteractiveDraftInputSchema,
  interactiveSourceByteLimit,
  LocaleSchema,
  LocalizedDraftInputSchema,
  type InteractiveDraftInput,
  type Locale,
} from "@archive/contracts";
import {
  createAgentDraft,
  getAdminDraft,
  getAgentDraftReceipt,
  type AgentDocumentDraft,
  type AgentDocumentRevision,
  type AgentDraftInput,
  type AgentGrantDatabase,
  type AgentGrantRequirement,
} from "@archive/db";
import { Type } from "@sinclair/typebox";
import { TypeCompiler } from "@sinclair/typebox/compiler";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { uuidPattern } from "../plugins/auth.js";

export function agentDraftService(
  db: AgentGrantDatabase,
  compilerVersion: string,
  ownerId?: string,
) {
  return {
    create: (actorId: string, requestId: string, input: AgentDraftInput) =>
      createAgentDraft(db, actorId, requestId, input, compilerVersion, ownerId),
    getSource: (contentId: string, locale: Locale) => getAdminDraft(db, contentId, locale),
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
const documentRevisionSchema = Type.Composite(
  [
    Type.Omit(documentDraftSchema, ["canonicalKey"]),
    Type.Object({ contentId: uuid, sourceRevisionId: uuid }),
  ],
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
const revisionValidator = TypeCompiler.Compile(documentRevisionSchema);
const interactiveValidator = TypeCompiler.Compile(interactiveDraftSchema);

export type RunAgentDraft = <T>(
  request: FastifyRequest,
  requirement: AgentGrantRequirement,
  action: (drafts: AgentDraftService, actorId: string) => Promise<T>,
) => Promise<T>;

export function registerAgentDraftRoutes(app: FastifyInstance, run: RunAgentDraft) {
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
      const { requestId, ...body } = request.body;
      if (!body.title.trim() || !body.slug.trim() || !body.sourceMarkdown.trim()) {
        return reply.code(400).send({ error: "INVALID_REQUEST" });
      }
      const receipt = await run(request, { scope: "CREATE_DOCUMENT" }, (drafts, actorId) =>
        drafts.create(actorId, requestId, { kind: "document", body }),
      );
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
      const receipt = await run(request, { scope: "CREATE_INTERACTIVE" }, (drafts, actorId) =>
        drafts.create(actorId, requestId, { kind: "interactive", body }),
      );
      return reply.code(201).send(receipt);
    },
  );
  app.post<{ Body: AgentDocumentRevision & { requestId: string } }>(
    `${prefix}/revisions`,
    {
      onRequest: noStore,
      schema: { body: documentRevisionSchema, response: { 201: receiptSchema } },
      validatorCompiler: () => (value) =>
        revisionValidator.Check(value)
          ? { value }
          : { error: new Error("Invalid document revision") },
    },
    async (request, reply) => {
      const { requestId, ...body } = request.body;
      if (!body.title.trim() || !body.slug.trim() || !body.sourceMarkdown.trim()) {
        return reply.code(400).send({ error: "INVALID_REQUEST" });
      }
      const receipt = await run(
        request,
        { scope: "REVISE_DOCUMENT", contentId: body.contentId },
        (drafts, actorId) => drafts.create(actorId, requestId, { kind: "revision", body }),
      );
      return reply.code(201).send(receipt);
    },
  );
  app.get<{ Params: { contentId: string }; Querystring: { locale: Locale } }>(
    `${prefix}/documents/:contentId`,
    {
      onRequest: noStore,
      schema: {
        params: Type.Object({ contentId: uuid }),
        querystring: Type.Object({ locale: LocaleSchema }),
        response: { 200: AdminDraftSchema },
      },
    },
    async (request, reply) => {
      const { contentId } = request.params;
      const draft = await run(request, { scope: "REVISE_DOCUMENT", contentId }, (drafts) =>
        drafts.getSource(contentId, request.query.locale),
      );
      return draft ?? reply.code(404).send({ error: "DRAFT_NOT_FOUND" });
    },
  );
  app.get<{ Params: { receiptId: string } }>(
    `${prefix}/:receiptId`,
    {
      onRequest: noStore,
      schema: { params: Type.Object({ receiptId: uuid }), response: { 200: receiptSchema } },
    },
    async (request, reply) => {
      const receipt = await run(request, { scope: "RECEIPT" }, (drafts, actorId) =>
        drafts.get(actorId, request.params.receiptId),
      );
      if (!receipt) return reply.code(404).send({ error: "DRAFT_NOT_FOUND" });
      return receipt;
    },
  );
}
