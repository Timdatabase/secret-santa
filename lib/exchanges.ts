import { randomInt, randomUUID } from "node:crypto";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { ApiError, newToken, tokenHash } from "./server";

type Idea = { id: string; title: string; claimedBy?: string };
type Member = {
  id: string;
  name: string;
  hash: string;
  is_organizer: boolean;
  items: Idea[];
  recipients: string[];
};
type Exchange = {
  event: {
    id: string;
    invite_code: string;
    name: string;
    budget: number | null;
    exchange_date: string | null;
    created_at: string;
    status: "open" | "drawn";
  };
  members: Member[];
};

export function blobEnabled() {
  return !process.env.SUPABASE_URL && Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

function path(id: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new ApiError("Invalid exchange.", 404);
  return "exchanges/" + id + ".json";
}

async function load(id: string) {
  // Request the original representation so compression cannot change the ETag.
  const data = await get(path(id), {
    access: "private", useCache: false, headers: { "accept-encoding": "identity" },
  });
  if (!data || data.statusCode !== 200)
    throw new ApiError("That invitation wasn't found.", 404);
  const room: Exchange = await new Response(data.stream).json();
  return { room, etag: data.blob.etag };
}

// Retry against fresh state if another participant saved first.
async function update<T>(id: string, change: (room: Exchange) => T) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { room, etag } = await load(id);
    const result = change(room);
    try {
      await put(path(id), JSON.stringify(room), {
        access: "private", contentType: "application/octet-stream", allowOverwrite: true, ifMatch: etag,
      });
      return result;
    } catch (error) {
      if (!(error instanceof BlobPreconditionFailedError)) throw error;
      await new Promise(resolve => setTimeout(resolve, randomInt(50, 300)));
    }
  }
  throw new ApiError("The exchange is busy. Please try again.", 409);
}

function addMember(room: Exchange, name: string) {
  if (room.event.status !== "open") throw new ApiError("Names have already been drawn.", 409);
  if (room.members.length >= 100) throw new ApiError("This event is full.", 409);
  const token = newToken();
  const participantId = randomUUID();
  room.members.push({
    id: participantId, name, hash: tokenHash(token), is_organizer: !room.members.length,
    items: [], recipients: [],
  });
  return { eventId: room.event.id, participantId, token, inviteCode: room.event.invite_code };
}

export async function createExchange(name: string, invite: string, eventName: string,
  budget: number | null, date: string | null) {
  const id = tokenHash(invite);
  const room: Exchange = {
    event: { id, invite_code: invite, name: eventName, budget, exchange_date: date,
      created_at: new Date().toISOString(), status: "open" },
    members: [],
  };
  const session = addMember(room, name);
  await put(path(id), JSON.stringify(room), { access: "private", contentType: "application/octet-stream", allowOverwrite: false });
  return session;
}

export function joinExchange(invite: string, name: string) {
  return update(tokenHash(invite), room => addMember(room, name));
}

function identify(request: Request, room: Exchange) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([\w-]{43})$/)?.[1];
  const hash = token && tokenHash(token);
  const me = room.members.find(member => member.hash === hash);
  if (!me) throw new ApiError("Join this event to continue.", 401);
  return me;
}

export async function readExchange(request: Request, id: string) {
  const { room } = await load(id);
  const me = identify(request, room);
  return {
    event: room.event,
    me: { id: me.id, name: me.name, isOrganizer: me.is_organizer },
    members: room.members.map(({ id, name, is_organizer }) => ({
      id, name, is_organizer, hasWishlist: id === me.id ? me.items.length > 0 : undefined,
    })),
    wishlist: me.items.map(({ id, title }) => ({ id, title })),
    recipients: room.members.filter(m => me.recipients.includes(m.id)).map(m => ({
      id: m.id, name: m.name, items: m.items.map(({ id, title, claimedBy }) => ({
        id, title, claimed: Boolean(claimedBy), claimedByMe: claimedBy === me.id,
      })),
    })),
  };
}

export function draw(request: Request, id: string) {
  return update(id, room => {
    if (!identify(request, room).is_organizer) throw new ApiError("Only the host can draw.", 403);
    if (room.event.status !== "open") throw new ApiError("Names have already been drawn.", 409);
    const shuffled = [...room.members];
    const n = shuffled.length;
    if (n < 3) throw new ApiError("At least three people must join.", 409);
    for (let i = n - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    shuffled.forEach((m, i) => {
      m.recipients = [shuffled[(i + 1) % n].id, shuffled[(i + 2) % n].id];
    });
    room.event.status = "drawn";
    return { success: true };
  });
}

export function addIdeas(request: Request, id: string, titles: string[]) {
  return update(id, room => {
    const me = identify(request, room);
    const existing = new Set(me.items.map(item => item.title.toLowerCase()));
    const before = me.items.length;
    for (const title of titles) {
      if (existing.has(title.toLowerCase())) continue;
      existing.add(title.toLowerCase());
      me.items.push({ id: randomUUID(), title });
    }
    if (before === me.items.length) throw new ApiError("Those ideas are already on your list.", 409);
    if (me.items.length > 20) throw new ApiError("Keep your wishlist to 20 ideas or fewer.");
    return { added: me.items.length - before, eventStatus: room.event.status };
  });
}

export function removeIdea(request: Request, id: string, itemId: string) {
  return update(id, room => {
    const me = identify(request, room);
    if (room.event.status !== "open") throw new ApiError("Names have already been drawn.", 409);
    const index = me.items.findIndex(item => item.id === itemId);
    if (index < 0) throw new ApiError("Idea not found.", 404);
    me.items.splice(index, 1);
    return { success: true };
  });
}

export function claimIdea(request: Request, id: string, itemId: string, claim: boolean) {
  return update(id, room => {
    const me = identify(request, room);
    const item = room.members.filter(m => me.recipients.includes(m.id))
      .flatMap(m => m.items).find(item => item.id === itemId);
    if (!item || (claim ? item.claimedBy : item.claimedBy !== me.id))
      throw new ApiError("That claim is unavailable. Refresh the list.", 409);
    item.claimedBy = claim ? me.id : undefined;
    return { success: true };
  });
}

export function removeGuest(request: Request, id: string, memberId: string) {
  return update(id, room => {
    const me = identify(request, room);
    if (!me.is_organizer || me.id === memberId)
      throw new ApiError("Only the host can remove other guests.", 403);
    if (room.event.status !== "open") throw new ApiError("Names have already been drawn.", 409);
    const index = room.members.findIndex(m => m.id === memberId && !m.is_organizer);
    if (index < 0) throw new ApiError("This guest is no longer in the exchange.", 404);
    room.members.splice(index, 1);
    return { success: true };
  });
}

export function editIdea(request: Request, id: string, itemId: string, title: string) {
  return update(id, room => {
    const me = identify(request, room);
    if (room.event.status !== "open") throw new ApiError("Names have already been drawn.", 409);
    const item = me.items.find(idea => idea.id === itemId);
    if (!item) throw new ApiError("Idea not found.", 404);
    if (me.items.some(i => i.id !== itemId && i.title.toLowerCase() === title.toLowerCase()))
      throw new ApiError("That idea is already on your list.", 409);
    item.title = title;
    return { success: true };
  });
}
