import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { clientErrorMessage, createDraftClient } from "./client.mjs";
import {
  documentDraftInput,
  draftReceipt,
  interactiveDraftInput,
  maxRequestBytes,
  statusInput,
} from "./contract.mjs";

function buildServer(client) {
  const server = new McpServer({ name: "archive-drafts", version: "1.0.0" });

  function register(name, description, inputSchema, action, readOnlyHint = false) {
    server.registerTool(
      name,
      {
        description,
        inputSchema,
        outputSchema: draftReceipt,
        annotations: { readOnlyHint, destructiveHint: false, idempotentHint: true },
      },
      async (input, context) => {
        try {
          const receipt = await action(input, context.mcpReq.signal);
          return {
            content: [{ type: "text", text: JSON.stringify(receipt) }],
            structuredContent: receipt,
          };
        } catch (error) {
          return {
            content: [{ type: "text", text: clientErrorMessage(error) }],
            isError: true,
          };
        }
      },
    );
  }

  register(
    "create_document_draft",
    "Create a new private Markdown document draft for review in the Archive CMS. Preserve requestId and all fields when retrying.",
    documentDraftInput,
    client.createDocument,
  );
  register(
    "create_interactive_draft",
    "Create a new private HTML/CSS/JS interactive draft for review in the Archive CMS. The HTML may reference named CSS and JS files. Preserve requestId and all fields when retrying.",
    interactiveDraftInput,
    client.createInteractive,
  );
  register(
    "get_draft_status",
    "Retrieve the preparation status of a draft submitted by this identity, using its receipt UUID.",
    statusInput,
    client.getStatus,
    true,
  );

  return server;
}

try {
  const client = createDraftClient();
  serveStdio(() => buildServer(client), {
    transport: new StdioServerTransport(process.stdin, process.stdout, {
      maxBufferSize: maxRequestBytes + 16_384,
    }),
    onerror() {
      process.stderr.write("The Archive MCP transport encountered an error.\n");
    },
  });
} catch (error) {
  process.stderr.write(clientErrorMessage(error) + "\n");
  process.exitCode = 1;
}
