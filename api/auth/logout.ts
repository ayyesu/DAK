import { cookieHeader, SESSION_COOKIE } from "../_lib/session";

/** POST /api/auth/logout. Same-origin only, so another site cannot sign a visitor out. */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) {
    return new Response(null, { status: 403 });
  }
  return new Response(null, {
    status: 204,
    headers: {
      "Cache-Control": "no-store",
      "Set-Cookie": cookieHeader(SESSION_COOKIE, "", {
        maxAge: 0,
        secure: new URL(request.url).protocol === "https:",
      }),
    },
  });
}

// Vercel's Node runtime dispatches /api files by named method exports.
export const POST = handler;
