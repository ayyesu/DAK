import { ensureUsersTable, getPool } from "./db.js";

export interface UserRow {
  clerkId: string;
  email: string;
  firstName: string;
  lastName: string;
  imageUrl: string;
}

/** The slice of a Clerk user object (webhook payload or Backend API) we store. */
export interface ClerkUserLike {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  image_url?: string | null;
  primary_email_address_id?: string | null;
  email_addresses?: Array<{ id: string; email_address: string }> | null;
}

export function clerkUserToRow(user: ClerkUserLike): UserRow {
  const addresses = user.email_addresses ?? [];
  const primary =
    addresses.find((address) => address.id === user.primary_email_address_id) ?? addresses[0];
  return {
    clerkId: user.id,
    email: primary?.email_address ?? "",
    firstName: user.first_name ?? "",
    lastName: user.last_name ?? "",
    imageUrl: user.image_url ?? "",
  };
}

export async function upsertUser(row: UserRow): Promise<void> {
  await ensureUsersTable();
  await getPool().query(
    `
      INSERT INTO users (clerk_id, email, first_name, last_name, image_url)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (clerk_id) DO UPDATE SET
        email = EXCLUDED.email,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        image_url = EXCLUDED.image_url,
        updated_at = now()
    `,
    [row.clerkId, row.email, row.firstName, row.lastName, row.imageUrl],
  );
}

export async function deleteUser(clerkId: string): Promise<void> {
  await ensureUsersTable();
  await getPool().query("DELETE FROM users WHERE clerk_id = $1", [clerkId]);
}
