import { Webhook } from "svix";
import { clerkUserToRow, deleteUser, upsertUser, type ClerkUserLike } from "../_lib/users";

interface ClerkWebhookEvent {
  type: string;
  data: ClerkUserLike & { deleted?: boolean };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * POST /api/webhooks/clerk
 *
 * Clerk (Svix) webhook that mirrors users into Neon. Configure the endpoint
 * in the Clerk Dashboard with CLERK_WEBHOOK_SIGNING_SECRET from the
 * Dashboard's webhook key page. Requests without a valid signature are
 * rejected before any database work happens.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const signingSecret = process.env.CLERK_WEBHOOK_SIGNING_SECRET;
  if (!signingSecret) {
    console.error("CLERK_WEBHOOK_SIGNING_SECRET is not configured");
    return json({ error: "webhook_not_configured" }, 500);
  }
  const body = await request.text();
  let event: ClerkWebhookEvent;
  try {
    const verified = new Webhook(signingSecret).verify(body, {
      "svix-id": request.headers.get("svix-id") ?? "",
      "svix-timestamp": request.headers.get("svix-timestamp") ?? "",
      "svix-signature": request.headers.get("svix-signature") ?? "",
    });
    event = verified as ClerkWebhookEvent;
  } catch {
    return json({ error: "invalid_signature" }, 400);
  }

  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not configured");
    return json({ error: "database_not_configured" }, 500);
  }

  try {
    if (event.type === "user.created" || event.type === "user.updated") {
      await upsertUser(clerkUserToRow(event.data));
    } else if (event.type === "user.deleted") {
      await deleteUser(event.data.id);
    }
  } catch (error) {
    console.error("Failed to apply Clerk webhook event", error);
    return json({ error: "database_write_failed" }, 500);
  }

  return json({ received: true });
}

// Vercel's Node runtime dispatches /api files by named method exports.
export const POST = handler;
