import { blobEnabled, createExchange, joinExchange } from "@/lib/exchanges";
import { randomBytes } from "node:crypto";
import { api, body, checked, database, newToken, text, tokenHash, ApiError } from "@/lib/server";

type EventInput = {
  action?: unknown;
  name?: unknown;
  eventName?: unknown;
  inviteCode?: unknown;
  budget?: unknown;
  exchangeDate?: unknown;
};

function optionalBudget(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 1 || amount > 10000) {
    throw new ApiError("Set a budget between $1 and $10,000.");
  }
  return amount;
}

function optionalDate(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ApiError("Choose a valid gift exchange date.");
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  )
    throw new ApiError("Choose a valid gift exchange date.");
  return value;
}

export async function POST(request: Request) {
  return api("events.create_or_join", async () => {
    const input = (await body(request)) as EventInput;
    const name = text(input.name, "Your name", 48);


    if (input.action === "create") {
      const eventName = text(input.eventName, "Event name", 72);
      const token = newToken();
      const inviteCode = randomBytes(9).toString("base64url").toUpperCase();
      if (blobEnabled()) return createExchange(name, inviteCode, eventName,
        optionalBudget(input.budget), optionalDate(input.exchangeDate));
      const db = database();
      const created = await db
        .from("santa_events")
        .insert({
          name: eventName,
          invite_code: inviteCode,
          budget: optionalBudget(input.budget),
          exchange_date: optionalDate(input.exchangeDate),
        })
        .select("id")
        .single();
      checked(created, "Couldn't create your event. Please try again.");
      if (!created.data) throw new ApiError("Couldn't create your event.", 503);
      const eventId = created.data.id;

      const added = await db
        .from("santa_participants")
        .insert({
          event_id: eventId,
          name,
          token_hash: tokenHash(token),
          is_organizer: true,
        })
        .select("id")
        .single();
      if (added.error) {
        console.error("Couldn't add the event host:", added.error.message);
        const cleanup = await db
          .from("santa_events")
          .delete()
          .eq("id", eventId);
        if (cleanup.error)
          console.error("Couldn't remove the incomplete event:", cleanup.error.message);
        throw new ApiError("Couldn't finish creating the event. Please try again.", 503);
      }
      if (!added.data) throw new ApiError("Couldn't add the event host.", 503);

      const linked = await db
        .from("santa_events")
        .update({ organizer_id: added.data.id })
        .eq("id", eventId);
      if (linked.error) {
        console.error("Couldn't link the event host:", linked.error.message);
        const cleanup = await db
          .from("santa_events")
          .delete()
          .eq("id", eventId);
        if (cleanup.error)
          console.error("Couldn't remove the incomplete event:", cleanup.error.message);
        throw new ApiError("Couldn't finish setting up the event.", 503);
      }
      return {
        eventId,
        participantId: added.data.id,
        token,
        inviteCode,
      };
    }

    if (input.action !== "join") throw new ApiError("Choose create or join.");
    const inviteCode = text(input.inviteCode, "Invite code", 32).toUpperCase();
    if (blobEnabled()) return joinExchange(inviteCode, name);
    const db = database();
    const found = await db
      .from("santa_events")
      .select("id, status, invite_code")
      .eq("invite_code", inviteCode)
      .maybeSingle();
    checked(found, "Couldn't look up that invitation.");
    if (!found.data) throw new ApiError("That invite code wasn't found.", 404);
    if (found.data.status !== "open")
      throw new ApiError("This Secret Santa draw has already started.", 409);

    const token = newToken();
    const added = await db.rpc("join_secret_santa", {
      p_event_id: found.data.id,
      p_name: name,
      p_token_hash: tokenHash(token),
    });
    if (added.error) {
      const message = added.error.message.toLowerCase();
      if (message.includes("already drawn"))
        throw new ApiError("This Secret Santa draw has already started.", 409);
      if (message.includes("event full"))
        throw new ApiError("This event is full (100 people maximum).", 409);
      console.error("Couldn't join the event:", added.error.message);
      throw new ApiError("Couldn't join this event. Please try again.", 503);
    }
    if (!added.data) throw new ApiError("Couldn't join this event.", 503);
    return {
      eventId: found.data.id,
      participantId: added.data,
      token,
      inviteCode: found.data.invite_code,
    };
  });
}
