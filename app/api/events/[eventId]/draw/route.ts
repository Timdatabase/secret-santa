import { blobEnabled, draw } from "@/lib/exchanges";
import { api, ApiError, checked, database, participant } from "@/lib/server";

type RouteContext = { params: Promise<{ eventId: string }> };

export async function POST(request: Request, { params }: RouteContext) {
  return api("events.draw", async () => {
    const { eventId } = await params;
    if (blobEnabled()) return draw(request, eventId);
    const me = await participant(request, eventId);
    if (!me.is_organizer) throw new ApiError("Only the event host can start the draw.", 403);

    const result = await database().rpc("draw_secret_santa", {
      p_event_id: eventId,
      p_organizer_id: me.id,
    });
    checked(result, "Couldn't start the draw. Make sure at least three people joined.");
    return { success: true };
  });
}
