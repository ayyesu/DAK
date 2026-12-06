import { createClerkClient } from "@clerk/backend";
import { authConfigured, authenticate } from "./_lib/authenticate";
import { clerkUserToRow, upsertUser, type UserRow } from "./_lib/users";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/**
 * GET /api/me
 *
 * Accepts a DAK GitHub session (cookie or bearer) or a Clerk session token.
 * For Clerk it fetches the user from Clerk; either way it lazily syncs the row into Neon. The sync is best effort: the
 * Clerk webhook remains the durable path, so a database problem downgrades
 * to `synced: false` instead of failing the request.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return json({ error: "method_not_allowed" }, 405);
  }

  if (!authConfigured()) {
    return json({ error: "auth_not_configured" }, 500);
  }

  const caller = await authenticate(request);
  if (!caller) {
    return json({ error: "unauthorized" }, 401);
  }

  if (caller.provider === "github") {
    const name = caller.profile?.name ?? "";
    const [firstName = "", ...rest] = name.split(/\s+/u);
    const row: UserRow = {
      clerkId: caller.id,
      email: caller.profile?.email ?? "",
      firstName,
      lastName: rest.join(" "),
      imageUrl: caller.profile?.image ?? "",
    };
    // The sign-in callback already wrote this row; keep it fresh without making
    // a database problem fail the request.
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
  }

  const secretKey = process.env.CLERK_SECRET_KEY;
  const userId = caller.id;
  if (!secretKey) {
    return json({ error: "auth_not_configured" }, 500);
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

// Vercel's Node runtime dispatches /api files by named method exports.
export const GET = handler;
