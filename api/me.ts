import { createClerkClient, verifyToken } from "@clerk/backend";
import { clerkUserToRow, upsertUser } from "./_lib/users";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/**
 * GET /api/me
 *
 * Verifies the Clerk session token sent by the site, fetches the user from
 * Clerk, and lazily syncs the row into Neon. The sync is best effort: the
 * Clerk webhook remains the durable path, so a database problem downgrades
 * to `synced: false` instead of failing the request.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) {
    return json({ error: "auth_not_configured" }, 500);
  }

  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : "";
  if (!token) {
    return json({ error: "unauthorized" }, 401);
  }

  let userId: string | undefined;
  try {
    const claims = await verifyToken(token, { secretKey });
    userId = claims.sub;
  } catch {
    return json({ error: "unauthorized" }, 401);
  }
  if (!userId) {
    return json({ error: "unauthorized" }, 401);
  }

  try {
    const clerk = createClerkClient({ secretKey });
    const user = await clerk.users.getUser(userId);
    const row = clerkUserToRow(user);

    let synced = false;
    if (process.env.DATABASE_URL) {
      try {
        await upsertUser(row);
        synced = true;
      } catch (error) {
        console.error("Failed to sync user to database", error);
      }
    }

    return json({
      user: {
        id: row.clerkId,
        email: row.email,
        firstName: row.firstName,
        lastName: row.lastName,
        imageUrl: row.imageUrl,
      },
      synced,
    });
  } catch (error) {
    console.error("Failed to load Clerk user", error);
    return json({ error: "user_lookup_failed" }, 502);
  }
}
