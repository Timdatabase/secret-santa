import { blobEnabled, claimIdea } from "@/lib/exchanges";
import { api, ApiError, body, checked, database, participant } from "@/lib/server";

type RouteContext = { params: Promise<{ eventId: string }> };

export async function POST(request: Request, { params }: RouteContext) {
  return api("claims.update", async () => {
    const { eventId } = await params;
    const input = (await body(request)) as { itemId?: unknown; claim?: unknown };
    if (typeof input.itemId !== "string" || typeof input.claim !== "boolean")
      throw new ApiError("Choose a gift idea and whether to claim it.");

    if (blobEnabled()) return claimIdea(request, eventId, input.itemId, input.claim);
    const me = await participant(request, eventId);
    const result = await database().rpc("set_santa_claim", {
      p_event_id: eventId,
      p_participant_id: me.id,
      p_item_id: input.itemId,
      p_claim: input.claim,
    });
    checked(result, "Couldn't update that gift claim.");
    if (result.data !== true)
      throw new ApiError(
        input.claim
          ? "Someone else just claimed that idea. The list has been refreshed."
          : "You can only unclaim an idea you claimed.",
        409,
      );
    return { success: true };
  });
}
