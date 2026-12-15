import { blobEnabled, editIdea, removeIdea } from "@/lib/exchanges";
import { api, ApiError, body, checked, database, participant, text } from "@/lib/server";

type RouteContext = { params: Promise<{ eventId: string; itemId: string }> };

export async function DELETE(request: Request, { params }: RouteContext) {
  return api("wishlist.remove", async () => {
    const { eventId, itemId } = await params;
    if (blobEnabled()) return removeIdea(request, eventId, itemId);
    const me = await participant(request, eventId);
    const event = await database()
      .from("santa_events")
      .select("status")
      .eq("id", eventId)
      .single();
    checked(event, "Couldn't check this event.");
    if (!event.data) throw new ApiError("This event could not be found.", 404);
    if (event.data.status === "drawn")
      throw new ApiError("Wishlists can't be changed after the draw.", 409);

    const result = await database()
      .from("santa_wishlist_items")
      .delete()
      .eq("id", itemId)
      .eq("event_id", eventId)
      .eq("participant_id", me.id)
      .is("claimed_by", null)
      .select("id")
      .maybeSingle();
    checked(result, "Couldn't remove that gift idea.");
    if (!result.data)
      throw new ApiError("That idea is already claimed or no longer exists.", 409);
    return { success: true };
  });
}

export async function PATCH(request: Request, { params }: RouteContext) {
  return api("wishlist.edit", async () => {
    const { eventId, itemId } = await params;
    const input = (await body(request)) as { title?: unknown };
    const title = text(input.title, "Gift idea", 160);
    if (blobEnabled()) return editIdea(request, eventId, itemId, title);
    const me = await participant(request, eventId);
    const result = await database().rpc("edit_santa_idea", {
      p_event_id: eventId,
      p_owner: me.id,
      p_item: itemId,
      p_title: title,
    });
    checked(result, "Couldn't update this idea.");
    if (!result.data) throw new ApiError("This idea is duplicated or no longer editable.", 409);
    return { success: true };
  });
}
