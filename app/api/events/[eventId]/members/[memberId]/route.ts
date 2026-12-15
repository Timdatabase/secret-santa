import { blobEnabled, removeGuest } from "@/lib/exchanges";
import { api, ApiError, checked, database, participant } from "@/lib/server";

type RouteContext = { params: Promise<{ eventId: string; memberId: string }> };

export async function DELETE(request: Request, { params }: RouteContext) {
  return api("members.remove", async () => {
    const { eventId, memberId } = await params;
    if (blobEnabled()) return removeGuest(request, eventId, memberId);
    const me = await participant(request, eventId);
    if (!me.is_organizer || me.id === memberId)
      throw new ApiError("Only the host can remove other guests.", 403);
    const result = await database().rpc("remove_santa_guest", {
      p_event_id: eventId,
      p_host: me.id,
      p_guest: memberId,
    });
    checked(result, "Couldn't remove this guest.");
    if (!result.data) throw new ApiError("The draw has started or the guest has left.", 409);
    return { success: true };
  });
}
