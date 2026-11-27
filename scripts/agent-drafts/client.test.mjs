import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath, URL } from "node:url";
import { createDraftClient, readJson } from "./client.mjs";

const requestId = "00000000-0000-4000-8000-000000000001";
const receiptId = "00000000-0000-4000-8000-000000000002";
const revisionId = "00000000-0000-4000-8000-000000000003";
const documentInput = {
  requestId,
  canonicalKey: "docs/ko-note",
  locale: "ko",
  slug: "ko-note",
  title: "한국어 문서",
  sourceMarkdown: "본문과 수식 $a^2$",
};
const interactiveInput = {
  requestId,
  key: "delta-rule-lab",
  title: "Delta Rule Lab",
  html: '<script src="main.js"></script>',
  files: { "main.js": "const value = 2;", "main.css": "body { color: blue; }" },
  presets: { slow: { rate: 0.2 } },
};
const documentReceipt = {
  receiptId,
  kind: "document",
  key: documentInput.canonicalKey,
  revisionId,
  revisionNumber: 1,
  status: "PENDING",
  locale: "ko",
};
const interactiveReceipt = { ...documentReceipt, kind: "interactive", key: interactiveInput.key };
delete interactiveReceipt.locale;

async function draftApi(t, handle) {
  const server = createServer(handle);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await once(server, "close");
  });
  return {
    ARCHIVE_AGENT_TARGET: "local",
    ARCHIVE_AGENT_LOCAL_ORIGIN: "http://127.0.0.1:" + server.address().port,
    ARCHIVE_AGENT_LOCAL_DRAFT_JWT: "fake.local.jwt",
    ARCHIVE_AGENT_HF_TOKEN: "hf_production_unused",
    ARCHIVE_AGENT_DRAFT_JWT: "fake.prod.unused",
  };
}

function sendJson(response, statusCode, data) {
  response.writeHead(statusCode, { "Content-Type": "application/json" });
  response.end(JSON.stringify(data));
}

function run(entry, env, ...args) {
  const path = fileURLToPath(new URL("./" + entry, import.meta.url));
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.toUpperCase().startsWith("ARCHIVE_AGENT_"),
    ),
  );
  return spawn(process.execPath, [path, ...args], { env: { ...inherited, ...env } });
}

test("production uses the fixed Space origin and separate auth headers", async () => {
  const requests = [];
  const client = createDraftClient(
    {
      ARCHIVE_AGENT_TARGET: "production",
      ARCHIVE_AGENT_LOCAL_ORIGIN: "http://127.0.0.1:9999",
      ARCHIVE_AGENT_LOCAL_DRAFT_JWT: "unused.local.jwt",
      ARCHIVE_AGENT_HF_TOKEN: "hf_workspace",
      ARCHIVE_AGENT_DRAFT_JWT: "draft.writer.jwt",
    },
    async (...args) => {
      requests.push(args);
      return new globalThis.Response(
        JSON.stringify({ ...documentReceipt, debug: "never forwarded" }),
        { status: 201 },
      );
    },
  );
  assert.deepEqual(await client.createDocument(documentInput), documentReceipt);
  assert.equal(requests.length, 1);
  const [[url, options]] = requests;
  assert.equal(url, "https://m97j-archive-core.hf.space/v1/agent/drafts/documents");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers.Authorization, "Bearer hf_workspace");
  assert.equal(options.headers["X-Archive-User-Authorization"], "Bearer draft.writer.jwt");
  assert.deepEqual(JSON.parse(options.body), documentInput);
});

test("local requires explicit loopback and credentials for that target", () => {
  assert.throws(() => createDraftClient({}), /target to local or production explicitly/i);
  for (const origin of [
    "https://127.0.0.1:1234",
    "http://localhost:1234",
    "http://127.0.0.1:1234/a",
    "http://127.0.0.1:1234@localhost",
    "http://127.0.0.1:1234?leak",
    "http://127.0.0.1:65536",
    "http://127.0.0.1:1234\nx",
  ]) {
    assert.throws(
      () =>
        createDraftClient({
          ARCHIVE_AGENT_TARGET: "local",
          ARCHIVE_AGENT_LOCAL_ORIGIN: origin,
          ARCHIVE_AGENT_LOCAL_DRAFT_JWT: "fake.local.jwt",
        }),
      /ARCHIVE_AGENT_LOCAL_ORIGIN/,
    );
  }
  assert.throws(
    () =>
      createDraftClient({
        ARCHIVE_AGENT_TARGET: "local",
        ARCHIVE_AGENT_LOCAL_ORIGIN: "http://127.0.0.1:9999",
        ARCHIVE_AGENT_DRAFT_JWT: "unused.production.jwt",
      }),
    /ARCHIVE_AGENT_LOCAL_DRAFT_JWT is missing/,
  );
  assert.throws(
    () =>
      createDraftClient({
        ARCHIVE_AGENT_TARGET: "production",
        ARCHIVE_AGENT_HF_TOKEN: "fake\nline",
      }),
    /ARCHIVE_AGENT_HF_TOKEN is missing or invalid/,
  );
});

test("local request shapes and statuses, including idempotent retry and named source files", async (t) => {
  const requests = [];
  const env = await draftApi(t, async (request, response) => {
    let requestBody;
    if (request.method === "POST") requestBody = await readJson(request, 2_100_000);
    requests.push({
      path: request.url,
      auth: request.headers.authorization,
      userAuth: request.headers["x-archive-user-authorization"],
      requestBody,
    });
    if (request.url.endsWith("/documents")) sendJson(response, 201, documentReceipt);
    else if (request.url.endsWith("/interactives")) sendJson(response, 201, interactiveReceipt);
    else sendJson(response, 200, { ...documentReceipt, status: "READY" });
  });
  const client = createDraftClient(env);
  assert.deepEqual(await client.createDocument(documentInput), documentReceipt);
  assert.deepEqual(await client.createDocument(documentInput), documentReceipt);
  assert.deepEqual(await client.createInteractive(interactiveInput), interactiveReceipt);
  assert.equal((await client.getStatus({ receiptId })).status, "READY");
  assert.deepEqual(
    requests.map(({ path }) => path),
    [
      "/v1/agent/drafts/documents",
      "/v1/agent/drafts/documents",
      "/v1/agent/drafts/interactives",
      "/v1/agent/drafts/" + receiptId,
    ],
  );
  for (const request of requests) {
    assert.equal(request.auth, undefined);
    assert.equal(request.userAuth, "Bearer fake.local.jwt");
  }
  assert.deepEqual(requests[0].requestBody, documentInput);
  assert.deepEqual(requests[1].requestBody, documentInput);
  assert.deepEqual(requests[2].requestBody, interactiveInput);
});

test("rejects extra publish fields and untrusted receipts or responses", async (t) => {
  let totalRequests = 0;
  const env = await draftApi(t, async (request, response) => {
    ++totalRequests;
    if (request.method === "GET") {
      sendJson(response, 200, { ...documentReceipt, receiptId: requestId });
    } else {
      await readJson(request, 2_100_000);
      sendJson(response, 409, { debug: "never forwarded" });
    }
  });
  const client = createDraftClient(env);
  await assert.rejects(
    client.createDocument({ ...documentInput, visibility: "PUBLIC" }),
    /Supply requestId/,
  );
  assert.equal(totalRequests, 0);
  await assert.rejects(client.createDocument(documentInput), {
    message:
      "The content key or request ID is already in use. Retry only with the original request ID and identical fields.",
  });
  await assert.rejects(client.getStatus({ receiptId }), /matching draft receipt/);
});

test("refuses to follow an HTTP redirect", async (t) => {
  const requests = [];
  const env = await draftApi(t, (request, response) => {
    requests.push(request.url);
    response.writeHead(307, { Location: "/unexpected" }).end();
  });
  await assert.rejects(createDraftClient(env).getStatus({ receiptId }), /could not be reached/);
  assert.deepEqual(requests, ["/v1/agent/drafts/" + receiptId]);
});

test(
  "CLI JSON stdin submits the draft and emits only its receipt",
  { timeout: 10_000 },
  async (t) => {
    const received = [];
    const env = await draftApi(t, async (request, response) => {
      received.push(await readJson(request, 2_100_000));
      sendJson(response, 201, documentReceipt);
    });
    const cli = run("cli.mjs", env, "create-document");
    const stdout = [];
    const stderr = [];
    cli.stdout.setEncoding("utf8").on("data", (data) => stdout.push(data));
    cli.stderr.setEncoding("utf8").on("data", (data) => stderr.push(data));
    cli.stdin.end(JSON.stringify(documentInput));
    assert.equal((await once(cli, "close"))[0], 0, stderr.join(""));
    assert.deepEqual(JSON.parse(stdout.join("")), documentReceipt);
    assert.deepEqual(received, [documentInput]);
    assert.deepEqual(stderr, []);
  },
);

for (const protocolVersion of ["2025-11-25", "2026-07-28"]) {
  test(
    "stdio MCP on " + protocolVersion + " exposes the three draft-only tools",
    { timeout: 10_000 },
    async (t) => {
      const requests = [];
      const env = await draftApi(t, async (request, response) => {
        if (request.method === "GET") {
          requests.push(request.url);
          sendJson(response, 200, { ...interactiveReceipt, status: "READY" });
          return;
        }
        requests.push(await readJson(request, 2_100_000));
        sendJson(response, 201, interactiveReceipt);
      });
      const child = run("mcp.mjs", env);
      t.after(() => child.kill());
      const stderr = [];
      child.stderr.setEncoding("utf8").on("data", (data) => stderr.push(data));
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      let id = 0;
      function send(message) {
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
      }
      const clientInfo = { name: "archive-test-client", version: "1.0.0" };
      const modern = protocolVersion === "2026-07-28";
      async function call(method, params) {
        if (modern) {
          params = {
            ...params,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": protocolVersion,
              "io.modelcontextprotocol/clientInfo": clientInfo,
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          };
        }
        send({ id: ++id, method, params });
        const line = await lines.next();
        assert.equal(line.done, false, stderr.join(""));
        const data = JSON.parse(line.value);
        assert.equal(data.id, id);
        assert.equal(data.error, undefined, JSON.stringify(data.error));
        return data.result;
      }
      if (modern) {
        const opening = await call("server/discover", {});
        assert.equal(opening._meta["io.modelcontextprotocol/serverInfo"].name, "archive-drafts");
      } else {
        const opening = await call("initialize", { protocolVersion, capabilities: {}, clientInfo });
        assert.equal(opening.protocolVersion, protocolVersion);
        send({ method: "notifications/initialized" });
      }
      const list = await call("tools/list", {});
      assert.deepEqual(
        list.tools.map(({ name }) => name),
        ["create_document_draft", "create_interactive_draft", "get_draft_status"],
      );
      const created = await call("tools/call", {
        name: "create_interactive_draft",
        arguments: interactiveInput,
      });
      assert.deepEqual(created.structuredContent, interactiveReceipt);
      const status = await call("tools/call", {
        name: "get_draft_status",
        arguments: { receiptId },
      });
      assert.deepEqual(status.structuredContent, { ...interactiveReceipt, status: "READY" });
      assert.deepEqual(requests, [interactiveInput, "/v1/agent/drafts/" + receiptId]);
      child.stdin.end();
      assert.equal((await once(child, "close"))[0], 0, stderr.join(""));
    },
  );
}
