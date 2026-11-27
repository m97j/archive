import type { NextRequest } from "next/server";

import { updateSupabaseSession } from "@/lib/supabase/proxy";

export function proxy(request: NextRequest) {
  return updateSupabaseSession(request);
}

export const config = {
  matcher: ["/:locale/admin/:path*", "/admin/site-preview/:path*", "/api/admin/:path*"],
};
