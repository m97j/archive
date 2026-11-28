import { spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import * as dbModule from "../../../../packages/db/dist/index.js";
import * as schema from "../../../../packages/db/dist/schema/index.js";
import { buildApp } from "../../../api/dist/app.js";
import { createJwtAuthenticator } from "../../../api/dist/plugins/auth.js";
import { interactiveService } from "../../../api/dist/services/interactive.js";
import { createSignedWebhookHandler } from "../../../worker/dist/jobs/publication-webhook.js";
import { runCompilationBatch } from "../../../worker/dist/jobs/run-compile.js";
import { runInteractiveBatch } from "../../../worker/dist/jobs/run-interactive.js";
import { runOutboxBatch } from "../../../worker/dist/jobs/run-outbox.js";

// Only the login issuer is a fixture. Fastify, the Next apps, migrations and worker jobs
// use their application code. PostgreSQL runs in memory through PGlite for this run.
const dbRequire = createRequire(new URL("../../../../packages/db/package.json", import.meta.url));
const { PGlite } = dbRequire("@electric-sql/pglite");
const { drizzle } = dbRequire("drizzle-orm/pglite");
const client = new PGlite();
const db = drizzle(client, { schema });
const migrationFolder = new URL("../../../../supabase/migrations/", import.meta.url);
const { entries } = JSON.parse(
  await readFile(new URL("meta/_journal.json", migrationFolder), "utf8"),
);
for (const entry of entries) {
  await client.exec(await readFile(new URL(entry.tag + ".sql", migrationFolder), "utf8"));
}

const host = "127.0.0.1";
const agentDrafts = process.env.ARCHIVE_E2E_AGENT_DRAFTS === "1";
const siteCms = process.env.ARCHIVE_E2E_SITE_CMS === "1";
const agentGrants = process.env.ARCHIVE_E2E_AGENT_GRANTS === "1";
const fixedPorts = agentDrafts || siteCms || agentGrants;
const webOrigin = "http://" + host + ":3040";
const cmsOrigin = "http://" + host + ":3041";
const webhookSecret = randomBytes(32).toString("base64url");
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const kid = "interactive-e2e";
const publicJwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "ES256", use: "sig" };
const user = {
  id: "00000000-0000-4000-8000-000000000001",
  aud: "authenticated",
  role: "authenticated",
  email: "owner@example.test",
  app_metadata: { roles: ["archive_admin"] },
  user_metadata: {},
  created_at: "2026-01-01T00:00:00Z",
};

const writerRole = "archive_draft_writer";
const writerProfiles = [
  ["writer-a", [writerRole], []],
  ["writer-b", [writerRole], []],
  ["claimed-writer", [], [writerRole]],
  ["dual-role", ["archive_admin", writerRole], []],
].map(([username, roles, userRoles], index) => ({
  ...user,
  id: "00000000-0000-4000-8000-00000000000" + (index + 2),
  email: username + "@example.test",
  app_metadata: { roles },
  user_metadata: { roles: userRoles },
}));
const activeTokens = new Map();
const siteNotifications = [];

function sendJson(response, status, body) {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

function authSession(issuer, profile) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const tokenBody =
    encode({ alg: "ES256", kid, typ: "JWT" }) +
    "." +
    encode({ ...profile, sub: profile.id, iss: issuer, iat: now, exp: now + 3600 });
  const signature = sign("sha256", Buffer.from(tokenBody), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  const accessToken = tokenBody + "." + signature;
  activeTokens.set(accessToken, profile);
  return {
    access_token: accessToken,
    refresh_token: "interactive-e2e-refresh",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: now + 3600,
    user: profile,
  };
}

let authOrigin;
const auth = createServer(async (request, response) => {
  const path = new URL(request.url, authOrigin).pathname;
  if (siteCms && path === "/fixture/site-notifications" && request.method === "GET") {
    return sendJson(response, 200, { locales: siteNotifications });
  }
  if (path === "/auth/v1/.well-known/jwks.json")
    return sendJson(response, 200, { keys: [publicJwk] });
  if (path === "/auth/v1/user") {
    const token = request.headers.authorization?.replace(/^Bearer /, "");
    const profile = activeTokens.get(token);
    return profile ? sendJson(response, 200, profile) : sendJson(response, 401, {});
  }
  if (path === "/auth/v1/logout" && request.method === "POST") {
    activeTokens.delete(request.headers.authorization?.replace(/^Bearer /, ""));
    response.writeHead(204);
    return response.end();
  }
  if (path === "/auth/v1/token" && request.method === "POST") {
    try {
      let raw = "";
      for await (const chunk of request) {
        raw += chunk;
        if (raw.length > 8192) return sendJson(response, 413, {});
      }
      const input = JSON.parse(raw);
      const profile =
        input.email === user.email
          ? user
          : agentDrafts
            ? writerProfiles.find((candidate) => candidate.email === input.email)
            : undefined;
      if (profile && input.password === "fixture-password") {
        return sendJson(response, 200, authSession(authOrigin + "/auth/v1", profile));
      }
    } catch {
      return sendJson(response, 400, { msg: "Invalid request" });
    }
    return sendJson(response, 400, { msg: "Invalid login credentials" });
  }
  return sendJson(response, 404, {});
});
await new Promise((resolve, reject) => {
  auth.once("error", reject);
  auth.listen(fixedPorts ? 3043 : 0, host, resolve);
});
authOrigin = "http://" + host + ":" + auth.address().port;

const compilerVersion = "content-engine-interactive-e2e";
const issuer = authOrigin + "/auth/v1";
let agentOptions = {};
if (agentDrafts) {
  const [{ agentDraftService }, { createDraftWriterAuthenticator }] = await Promise.all([
    import("../../../api/dist/services/agent-drafts.js"),
    import("../../../api/dist/plugins/auth.js"),
  ]);
  agentOptions = {
    agentDrafts: agentDraftService(db, compilerVersion),
    authenticateDraftWriter: createDraftWriterAuthenticator({
      jwksUrl: issuer + "/.well-known/jwks.json",
      issuer,
      audience: "authenticated",
    }),
  };
}
if (agentGrants) {
  const { agentGrantService } = await import("../../../api/dist/services/agent-grants.js");
  agentOptions = { agentGrants: agentGrantService(db, compilerVersion) };
}
const {
  attachTag,
  createClaim,
  createContentRelation,
  createContentIdentity,
  createDraftRevision,
  createEvidence,
  createHypothesis,
  createResearchProgram,
  createTag,
  createTaxonomyNode,
  getPublicNavigation,
  listAdminContent,
  listPublicContent,
  placeContentInTaxonomy,
  publishLocalizedRevision,
  resolvePublicContent,
  reviewRevision,
  reviewTranslation,
  updateContentAccess,
  getAdminDraft,
  listTaxonomyNodes,
  listTags,
  claimJobs,
  completeCompilationJob,
  failJob,
  loadCompilationSource,
  claimOutboxEvents,
  markOutboxFailed,
  markOutboxPublished,
} = dbModule;
const siteOptions = siteCms
  ? {
      siteConfiguration: (
        await import("../../../api/dist/services/site-configuration.js")
      ).siteConfigurationService(db),
    }
  : {};
const app = buildApp({
  ...agentOptions,
  ...siteOptions,
  authenticate: createJwtAuthenticator({
    jwksUrl: authOrigin + "/auth/v1/.well-known/jwks.json",
    issuer: authOrigin + "/auth/v1",
    audience: "authenticated",
    requiredRole: "archive_admin",
  }),
  interactive: interactiveService(db),
  publisher: {
    publish: (input, actor) => publishLocalizedRevision(db, input, { actorId: actor.id }),
  },
  workflow: {
    createContent: (input, actor) => createContentIdentity(db, input, actor.id),
    createRevision: (contentId, input, actor) =>
      createDraftRevision(db, contentId, input, actor.id, compilerVersion),
    reviewRevision: (id, input, actor) => reviewRevision(db, id, input, actor.id),
    reviewTranslation: (id, input, actor) => reviewTranslation(db, id, input, actor.id),
  },
  updateContentAccess: (id, input, actor) => updateContentAccess(db, id, input, actor.id),
  getAdminDraft: (id, locale) => getAdminDraft(db, id, locale),
  resolvePublic: (locale, path) => resolvePublicContent(db, locale, path),
  listPublic: (query) => listPublicContent(db, query),
  resolveNavigation: (query) => getPublicNavigation(db, query),
  archive: {
    listTaxonomyNodes: () => listTaxonomyNodes(db),
    listTags: () => listTags(db),
    listContents: (query) => listAdminContent(db, query),
    createTaxonomyNode: (input, actor) => createTaxonomyNode(db, input, actor.id),
    placeContent: (contentId, nodeId, input) =>
      placeContentInTaxonomy(db, contentId, nodeId, input),
    createTag: (input) => createTag(db, input),
    attachTag: (contentId, input) => attachTag(db, contentId, input.tagId),
    createRelation: (contentId, input) => createContentRelation(db, contentId, input),
    createResearchProgram: (input) => createResearchProgram(db, input),
    createHypothesis: (id, input) => createHypothesis(db, id, input),
    createClaim: (input) => createClaim(db, input),
    createEvidence: (input) => createEvidence(db, input),
  },
});
const apiOrigin = await app.listen({ host, port: fixedPorts ? 3042 : 0 });

const workerId = "interactive-e2e-worker";
const webhook = createSignedWebhookHandler({
  url: webOrigin + "/api/revalidate",
  secret: webhookSecret,
});
const compileRepository = {
  claim: (limit, now) => claimJobs(db, workerId, "COMPILE_DOCUMENT", limit, now),
  load: (id) => loadCompilationSource(db, id),
  complete: (jobId, revisionId, version, document, now) =>
    completeCompilationJob(db, jobId, workerId, revisionId, version, document, now),
  fail: (job, error, retryAt) => failJob(db, job, workerId, error, retryAt),
};
const outbox = {
  claim: (limit, now) => claimOutboxEvents(db, workerId, limit, now),
  markPublished: (id, now) => markOutboxPublished(db, id, workerId, now),
  markFailed: (event, error, retryAt) => markOutboxFailed(db, event, workerId, error, retryAt),
};
const handlers = {
  REVISION_CREATED: webhook,
  DOCUMENT_COMPILED: webhook,
  REVISION_PUBLISHED: webhook,
  CONTENT_ACCESS_CHANGED: webhook,
  SITE_CONFIG_PUBLISHED: async (event) => {
    await webhook(event);
    if (siteCms) siteNotifications.push(event.payload.locale);
  },
};

function startNext(name, port, env) {
  const appRoot = new URL("../../../" + name + "/", import.meta.url);
  // Inherit OS tooling and supply local service settings only.
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(path|pathext|systemroot|windir|comspec|temp|tmp|home|userprofile|appdata|localappdata|systemdrive|number_of_processors)$/i.test(
        key,
      ),
    ),
  );
  return spawn(
    process.execPath,
    [
      fileURLToPath(new URL("node_modules/next/dist/bin/next", appRoot)),
      ...(process.env.ARCHIVE_E2E_PRODUCTION === "1" ? ["start"] : ["dev", "--webpack"]),
      "--hostname",
      host,
      "--port",
      String(port),
    ],
    {
      cwd: fileURLToPath(appRoot),
      windowsHide: true,
      stdio: "inherit",
      env: {
        ...environment,
        NEXT_TELEMETRY_DISABLED: "1",
        ARCHIVE_API_BASE_URL: apiOrigin,
        ARCHIVE_API_BEARER_TOKEN: "",
        ARCHIVE_API_UPSTREAM_BEARER_TOKEN: "",
        AI_PROVIDER_ENABLED: "false",
        ACTIVITY_COLLECTION_ENABLED: "false",
        GA4_ENABLED: "false",
        ...env,
      },
    },
  );
}
const web = agentGrants
  ? null
  : startNext("web", 3040, {
      NEXT_PUBLIC_SITE_URL: webOrigin,
      OUTBOX_WEBHOOK_SECRET: webhookSecret,
    });
const cms = startNext("cms", 3041, {
  SUPABASE_URL: authOrigin,
  SUPABASE_PUBLISHABLE_KEY: "interactive-e2e-fixture",
  CMS_SESSION_SECRET: randomBytes(32).toString("base64url"),
  CMS_PUBLIC_URL: cmsOrigin,
  CMS_COOKIE_MODE: "top-level",
  ARCHIVE_PUBLIC_SITE_URL: webOrigin,
  PUBLISHER_ROLE: "archive_admin",
});

let stopping = false;
let timer;
let pending = Promise.resolve();
async function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  for (const child of [web, cms]) child?.kill();
  await pending.catch(() => {});
  await app.close();
  await new Promise((resolve) => auth.close(resolve));
  await client.close();
  process.exitCode = exitCode;
}
async function tick() {
  await runInteractiveBatch(db, workerId);
  await runCompilationBatch(compileRepository);
  if (!agentGrants) await runOutboxBatch(outbox, handlers);
}
function schedule() {
  if (!stopping) {
    timer = setTimeout(() => {
      pending = tick();
      void pending.then(schedule, (error) => {
        process.stderr.write("Local worker failed: " + error.message + "\n");
        void stop(1);
      });
    }, 150);
  }
}
for (const child of [web, cms]) {
  if (!child) continue;
  child.once("exit", () => void stop(1));
  child.once("error", (error) => {
    process.stderr.write("Local application failed: " + error.message + "\n");
    void stop(1);
  });
}
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
schedule();
