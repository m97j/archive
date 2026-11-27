import { clientErrorMessage, createDraftClient, DraftClientError, readJson } from "./client.mjs";
import { maxRequestBytes } from "./contract.mjs";

const [command, receiptId, ...rest] = process.argv.slice(2);

try {
  let result;
  if (
    (command === "create-document" || command === "create-interactive") &&
    receiptId === undefined
  ) {
    const client = createDraftClient();
    const payload = await readJson(process.stdin, maxRequestBytes);
    const submit = command === "create-document" ? client.createDocument : client.createInteractive;
    result = await submit(payload);
  } else if (command === "status" && receiptId && rest.length === 0) {
    result = await createDraftClient().getStatus({ receiptId });
  } else {
    throw new DraftClientError(
      "Use create-document or create-interactive with JSON on stdin, or status followed by a receipt UUID.",
    );
  }

  process.stdout.write(JSON.stringify(result) + "\n");
} catch (error) {
  process.stderr.write(clientErrorMessage(error) + "\n");
  process.exitCode = 1;
}
