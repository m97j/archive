import { clientErrorMessage, createDraftClient, DraftClientError, readJson } from "./client.mjs";
import { maxRequestBytes } from "./contract.mjs";

const [command, ...args] = process.argv.slice(2);
const writeMethods = new Map([
  ["create-document", "createDocument"],
  ["create-interactive", "createInteractive"],
  ["revise-document", "reviseDocument"],
]);

try {
  let result;
  if (writeMethods.has(command) && args.length === 0) {
    const client = createDraftClient();
    const payload = await readJson(process.stdin, maxRequestBytes);
    result = await client[writeMethods.get(command)](payload);
  } else if (command === "status" && args.length === 1) {
    result = await createDraftClient().getStatus({ receiptId: args[0] });
  } else if (command === "read-document" && args.length === 2) {
    result = await createDraftClient().readDocument({ contentId: args[0], locale: args[1] });
  } else {
    throw new DraftClientError(
      "Use create-document, create-interactive or revise-document with JSON on stdin, read-document <contentId> <locale>, or status <receiptId>.",
    );
  }

  process.stdout.write(JSON.stringify(result) + "\n");
} catch (error) {
  process.stderr.write(clientErrorMessage(error) + "\n");
  process.exitCode = 1;
}
