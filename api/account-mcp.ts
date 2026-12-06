import { verifyToken } from "@clerk/backend";
import {
  describeAccountMcpPresets,
  getAccountMcpPresetIds,
  setAccountMcpPresetIds,
  validateAccountMcpPresetIds,
} from "./_lib/accountMcp";

/**
 * The desktop app (file:// origin), local web dev, the deployed website, and
 * the hosted web app may read/write the signed-in user's saved MCP presets.
 * Everything else gets no CORS grant.
 */
export function allowedAccountMcpOrigin(origin: string | null): string | null {
  if (origin === null) return null;
  if (
    origin === "null" ||
    origin === "https://dak-code.vercel.app" ||
    origin === "https://app.dak.codes" ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/u.test(origin)
  ) {
    return origin;
  }
  return null;
}

function corsHeaders(request: Request): Record<string, string> {
  const allowed = allowedAccountMcpOrigin(request.headers.get("origin"));
  if (allowed === null) return {};
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    Vary: "Origin",
  };
}

function json(request: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...corsHeaders(request),
    },
  });
}

async function userIdFromRequest(request: Request): Promise<string | null> {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) return null;
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : "";
  if (!token) return null;
  try {
    const claims = await verifyToken(token, { secretKey });
    return claims.sub ?? null;
  } catch {
    return null;
  }
}

/**
 * GET/PUT /api/account-mcp
 *
 * The signed-in user's saved MCP preset set. Desktop/web calls this with the
 * Clerk session token to save the connectors on one computer and apply them
 * on the next; agents on each computer then receive them through that
 * environment's normal connector flow.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }
  if (request.method !== "GET" && request.method !== "PUT") {
    return json(request, { error: "method_not_allowed" }, 405);
  }
  if (!process.env.CLERK_SECRET_KEY) {
    return json(request, { error: "auth_not_configured" }, 500);
  }
  if (!process.env.DATABASE_URL) {
    return json(request, { error: "database_not_configured" }, 500);
  }

  const userId = await userIdFromRequest(request);
  if (userId === null) {
    return json(request, { error: "unauthorized" }, 401);
  }

  try {
    if (request.method === "GET") {
      const presetIds = await getAccountMcpPresetIds(userId);
      return json(request, { presetIds, presets: describeAccountMcpPresets(presetIds) });
    }

    let body: unknown;
    try {
      body = JSON.parse(await request.text()) as unknown;
    } catch {
      return json(request, { error: "invalid_json" }, 400);
    }
    const presetIds = validateAccountMcpPresetIds(
      (body as { presetIds?: unknown } | null)?.presetIds,
    );
    if (presetIds === null) {
      return json(request, { error: "invalid_preset" }, 400);
    }
    await setAccountMcpPresetIds(userId, presetIds);
    return json(request, { presetIds, presets: describeAccountMcpPresets(presetIds) });
  } catch (error) {
    console.error("Account MCP preset request failed", error);
    return json(request, { error: "database_write_failed" }, 500);
  }
}
