import { interactiveKeyPattern, LOCALES } from "@archive/contracts";
import { NextResponse } from "next/server";
import { ArchiveApiError, getPublicInteractive } from "@/lib/archive-api.server";

const keyPattern = new RegExp(interactiveKeyPattern);
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const locale = LOCALES.find((candidate) => candidate === query.get("locale"));
  const path = query.get("path");
  const key = query.get("key");
  const revisionValue = query.get("revision");
  const revision = Number(revisionValue);
  const preset = query.get("preset");
  if (
    !locale ||
    !path?.startsWith("/" + locale + "/") ||
    path.length > 2048 ||
    !key ||
    !keyPattern.test(key) ||
    !revisionValue ||
    !/^[1-9]\d{0,9}$/.test(revisionValue) ||
    revision > 2_147_483_647 ||
    (preset !== null && !keyPattern.test(preset))
  ) {
    return NextResponse.json({ error: "Invalid interactive reference." }, { status: 400, headers });
  }

  try {
    const result = await getPublicInteractive({
      locale,
      path,
      key,
      revision,
      ...(preset === null ? {} : { preset }),
    });
    return NextResponse.json(result, { headers });
  } catch (error) {
    const status = error instanceof ArchiveApiError && error.status === 404 ? 404 : 502;
    return NextResponse.json({ error: "Interactive content is unavailable." }, { status, headers });
  }
}
