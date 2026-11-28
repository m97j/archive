import { Type } from "@sinclair/typebox";
import { TypeCompiler } from "@sinclair/typebox/compiler";
import type { FastifyInstance } from "fastify";
import {
  agentGrantScopes,
  issueAgentGrant,
  listAgentGrants,
  revokeAgentGrant,
  withAgentGrant,
  type AgentGrantInput,
  type ArchiveDatabase,
} from "@archive/db";

import type { BuildAppOptions } from "../app.js";
import { resolveUserAuthorization, uuidPattern } from "../plugins/auth.js";
import { agentDraftService, registerAgentDraftRoutes, type RunAgentDraft } from "./agent-drafts.js";

export function agentGrantService(db: ArchiveDatabase, compilerVersion: string) {
  const run: RunAgentDraft = (request, requirement, action) => {
    const authorization = resolveUserAuthorization(request.headers);
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
    return withAgentGrant(db, token, requirement, (tx, grant) =>
      action(agentDraftService(tx, compilerVersion, grant.issuedBy), grant.id),
    );
  };
  return {
    run,
    issue: (issuedBy: string, input: AgentGrantInput) => issueAgentGrant(db, issuedBy, input),
    list: (issuedBy: string) => listAgentGrants(db, issuedBy),
    revoke: (issuedBy: string, id: string) => revokeAgentGrant(db, issuedBy, id),
  };
}

export type AgentGrantService = ReturnType<typeof agentGrantService>;

const uuid = Type.String({ pattern: uuidPattern });
const scope = Type.Union(agentGrantScopes.map((value) => Type.Literal(value)));
const metadata = Type.Object({
  id: uuid,
  label: Type.String(),
  scope,
  contentId: Type.Optional(uuid),
  expiresAt: Type.String({ format: "date-time" }),
  createdAt: Type.String({ format: "date-time" }),
  revokedAt: Type.Optional(Type.String({ format: "date-time" })),
});
const issueInput = Type.Object(
  {
    label: Type.String({ minLength: 1, maxLength: 80, pattern: "^[^\\u0000]*$" }),
    scope,
    contentId: Type.Optional(uuid),
    expiresInMinutes: Type.Integer({ minimum: 5, maximum: 120 }),
  },
  { additionalProperties: false },
);
const issueValidator = TypeCompiler.Compile(issueInput);
const route = "/v1/admin/agent-grants";

export function registerAgentGrantRoutes(
  app: FastifyInstance,
  grants: AgentGrantService,
  authenticate: BuildAppOptions["authenticate"],
) {
  app.get(
    route,
    {
      schema: { response: { 200: Type.Object({ items: Type.Array(metadata) }) } },
      onRequest: async (_, reply) => {
        reply.header("Cache-Control", "private, no-store");
      },
    },
    async (request) => {
      const actor = await authenticate(request);
      return { items: await grants.list(actor.id) };
    },
  );

  app.post<{ Body: AgentGrantInput }>(
    route,
    {
      onRequest: async (_, reply) => {
        reply.header("Cache-Control", "private, no-store");
      },
      schema: {
        body: issueInput,
        response: {
          201: Type.Object({
            grant: metadata,
            token: Type.String({ pattern: "^arc_job_[A-Za-z0-9_-]{43}$" }),
          }),
        },
      },
      validatorCompiler: () => (value) =>
        issueValidator.Check(value) ? { value } : { error: new Error("Invalid agent grant") },
    },
    async (request, reply) => {
      const actor = await authenticate(request);
      return reply.code(201).send(await grants.issue(actor.id, request.body));
    },
  );

  app.post<{ Params: { id: string } }>(
    route + "/:id/revoke",
    {
      onRequest: async (_, reply) => {
        reply.header("Cache-Control", "private, no-store");
      },
      schema: { params: Type.Object({ id: uuid }), response: { 200: metadata } },
    },
    async (request) => {
      const actor = await authenticate(request);
      return grants.revoke(actor.id, request.params.id);
    },
  );
  registerAgentDraftRoutes(app, grants.run);
}
