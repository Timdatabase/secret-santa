import { blobEnabled, readExchange } from "@/lib/exchanges";
import { api, ApiError, checked, database, participant } from "@/lib/server";

type RouteContext = { params: Promise<{ eventId: string }> };

export async function GET(request: Request, { params }: RouteContext) {
  return api("events.read", async () => {
    const { eventId } = await params;
    if (blobEnabled()) return readExchange(request, eventId);
    const me = await participant(request, eventId);
    const db = database();
    const eventResult = await db
      .from("santa_events")
      .select("id, name, invite_code, status, budget, exchange_date, created_at")
      .eq("id", eventId)
      .maybeSingle();
    checked(eventResult, "Couldn't load this Secret Santa event.");
    if (!eventResult.data) throw new ApiError("This event could not be found.", 404);

    const memberResult = await db
      .from("santa_participants")
      .select("id, name, is_organizer")
      .eq("event_id", eventId)
      .order("created_at");
    checked(memberResult, "Couldn't load the guest list.");
    const members = memberResult.data ?? [];

    const ownListResult = await db
      .from("santa_wishlist_items")
      .select("id, title")
      .eq("event_id", eventId)
      .eq("participant_id", me.id)
      .order("created_at");
    checked(ownListResult, "Couldn't load your wishlist.");

    let recipients: {
      id: string;
      name: string;
      items: { id: string; title: string; claimed: boolean; claimedByMe: boolean }[];
    }[] = [];

    if (eventResult.data.status === "drawn") {
      const assignmentResult = await db
        .from("santa_assignments")
        .select("recipient_id")
        .eq("event_id", eventId)
        .eq("giver_id", me.id);
      checked(assignmentResult, "Couldn't load your Secret Santa assignments.");
      const recipientIds = (assignmentResult.data ?? []).map(
        (assignment) => assignment.recipient_id,
      );
      const recipientsById = new Map(
        members.map((member) => [member.id, member]),
      );

      const wishlistResult = recipientIds.length
        ? await db
            .from("santa_wishlist_items")
            .select("id, participant_id, title, claimed_by")
            .eq("event_id", eventId)
            .in("participant_id", recipientIds)
            .order("created_at")
        : { data: [], error: null };
      checked(wishlistResult, "Couldn't load your recipients' wishlists.");
      const itemsByRecipient = new Map<
        string,
        { id: string; title: string; claimed: boolean; claimedByMe: boolean }[]
      >();
      for (const item of wishlistResult.data ?? []) {
        const recipientItems = itemsByRecipient.get(item.participant_id) ?? [];
        recipientItems.push({
          id: item.id,
          title: item.title,
          claimed: Boolean(item.claimed_by),
          claimedByMe: item.claimed_by === me.id,
        });
        itemsByRecipient.set(item.participant_id, recipientItems);
      }
      recipients = recipientIds.flatMap((id) => {
        const member = recipientsById.get(id);
        return member
          ? [{ id, name: member.name, items: itemsByRecipient.get(id) ?? [] }]
          : [];
      });
    }

    return {
      event: eventResult.data,
      me: { id: me.id, name: me.name, isOrganizer: me.is_organizer },
      members: members.map((member) => ({
        ...member,
        hasWishlist:
          member.id === me.id
            ? (ownListResult.data?.length ?? 0) > 0
            : undefined,
      })),
      wishlist: ownListResult.data ?? [],
      recipients,
    };
  });
}
