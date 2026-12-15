import { blobEnabled, addIdeas } from "@/lib/exchanges";
import { api, ApiError, body, checked, database, participant } from "@/lib/server";

type RouteContext = { params: Promise<{ eventId: string }> };

export async function POST(request: Request, { params }: RouteContext) {
  return api("wishlist.add", async () => {
    const { eventId } = await params;
    const input = (await body(request)) as { items?: unknown };
    if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 20)
      throw new ApiError("Add between 1 and 20 gift ideas at a time.");
    const titles = input.items.map((item) => {
      if (typeof item !== "string") throw new ApiError("Each gift idea must be text.");
      const title = item.trim();
      if (!title || title.length > 160)
        throw new ApiError("Gift ideas must be between 1 and 160 characters.");
      return title;
    });

    if (blobEnabled()) return addIdeas(request, eventId, titles);
    const me = await participant(request, eventId);
    const db = database();
    const event = await db
      .from("santa_events")
      .select("status")
      .eq("id", eventId)
      .single();
    checked(event, "Couldn't check this event.");
    if (!event.data) throw new ApiError("This event could not be found.", 404);
    const current = await db
      .from("santa_wishlist_items")
      .select("title")
      .eq("event_id", eventId)
      .eq("participant_id", me.id);
    checked(current, "Couldn't check your existing gift ideas.");
    const existing = new Set((current.data ?? []).map((item) => item.title.toLowerCase()));
    const additions = [...new Set(titles)].filter(
      (title) => !existing.has(title.toLowerCase()),
    );
    if (additions.length === 0) throw new ApiError("Those ideas are already on your list.", 409);
    if ((current.data?.length ?? 0) + additions.length > 20)
      throw new ApiError("Keep your wishlist to 20 ideas or fewer.");

    const saved = await db.from("santa_wishlist_items").insert(
      additions.map((title) => ({
        event_id: eventId,
        participant_id: me.id,
        title,
      })),
    );
    checked(saved, "Couldn't save your wishlist. Please try again.");
    return { added: additions.length, eventStatus: event.data.status };
  });
}
