import { createHash, randomBytes } from "node:crypto";
import { metric } from "@vercel/functions";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
  ) {
    super(message);
  }
}

let adminClient: SupabaseClient | undefined;

export function database() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new ApiError(
      "The Secret Santa database is not configured yet. Add the Supabase settings and try again.",
      503,
    );
  }

  adminClient ??= createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
  return adminClient;
}

export async function api<T>(operation: string, run: () => Promise<T>) {
  const startedAt = performance.now();
  let outcome = "success";
  try {
    const result = await run();
    return Response.json(result);
  } catch (error) {
    if (error instanceof ApiError) {
      outcome = error.status >= 500 ? "error" : "rejected";
      return Response.json({ error: error.message }, { status: error.status });
    }

    outcome = "error";
    console.error("Secret Santa API failure:", error);
    return Response.json(
      { error: "Something went wrong. Please try again." },
      { status: 500 },
    );
  } finally {
    metric("secret_santa.api.requests", 1, { operation, outcome });
    metric("secret_santa.api.duration_ms", performance.now() - startedAt, {
      operation,
    });
  }
}

export async function body(request: Request) {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new ApiError("Please send valid JSON.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ApiError("Please send a JSON object.");
  return value;
}

export function text(value: unknown, label: string, maxLength: number) {
  if (typeof value !== "string") {
    throw new ApiError(`${label} is required.`);
  }

  const result = value.trim();
  if (!result || result.length > maxLength) {
    throw new ApiError(`${label} must be between 1 and ${maxLength} characters.`);
  }
  return result;
}

export function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function newToken() {
  return randomBytes(32).toString("base64url");
}

export function checked<T extends { error: { message: string } | null }>(
  result: T,
  message: string,
) {
  if (result.error) {
    console.error("Supabase query failed:", result.error.message);
    throw new ApiError(message, 503);
  }
  return result;
}

export async function participant(
  request: Request,
  eventId: string,
) {
  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer ([A-Za-z0-9_-]{32,100})$/)?.[1];
  if (!token) throw new ApiError("Join this event to continue.", 401);

  const result = await database()
    .from("santa_participants")
    .select("id, name, is_organizer")
    .eq("event_id", eventId)
    .eq("token_hash", tokenHash(token))
    .maybeSingle();
  checked(result, "Could not verify your event access.");
  if (!result.data) throw new ApiError("Your event access has expired.", 401);
  return result.data;
}
