# Little Gift Club

A custom Secret Santa site for small groups. Create an exchange, share a private invite link, add wishlists (including `.txt` and `.csv` uploads), then draw names. Every participant shops for two people and is shopped for by two others. Gift ideas can be claimed, so the other Santa shopping for that person knows to choose something else.

## Vercel deployment

Connect a **private** Vercel Blob store to the Next.js project before deploying. With `BLOB_READ_WRITE_TOKEN` set and `SUPABASE_URL` unset, the server saves each exchange as one private JSON file. Conditional writes prevent conflicting claims. Keep the token server-only. Use a separate store for development to isolate test data.

The Supabase configuration below takes precedence if configured. Switching backends does not migrate exchanges.

## Start locally with Supabase

1. Create a [Supabase](https://supabase.com) project.
2. In its SQL editor, run [`database/schema.sql`](./database/schema.sql).
3. Copy `.env.example` to `.env.local` and add the project URL and **service role** key from Supabase project settings.
4. Run:

   ```bash
   npm install
   npm run dev
   ```

5. Open [http://localhost:3000](http://localhost:3000).

The Supabase service role key is server-only. Never prefix it with `NEXT_PUBLIC_` or put it in browser code. The tables have row-level security enabled and no client-access policies; all database operations go through the app's API handlers.

## How it works

- The host creates an event with an optional spending limit and exchange date, then shares the invite link.
- Guests join with a name and add gift ideas. Lists can be pasted or uploaded as one idea per line; CSV imports use the first column.
- Before names are drawn, guests can edit or remove their own ideas. The host can remove a guest and their wishlist. Removed guests can rejoin using the invite link. After the draw, everyone can still add ideas.
- Once at least three people have joined, the host can draw. Each participant is assigned two distinct recipients, and each participant has exactly two different people shopping for them. Nobody draws themselves.
- A participant only sees the two wishlists they are shopping for. Items claimed by another Santa are marked as taken; claims don't reveal who made them. Claim changes are atomic, so two people cannot claim the same idea at the same time.
- The guest list and claims refresh every 15 seconds. Each participant's access token is stored in that browser so they can return to the event without creating an account.
- API request counts and durations are emitted as Vercel Custom Metrics: `secret_santa.api.requests` is tagged by bounded operation and outcome; `secret_santa.api.duration_ms` is tagged by operation.

Invite links are bearer links: anyone with the link can join while the draw is open. Keep them within your group. Participant access tokens are stored as SHA-256 hashes in the database, and the raw tokens stay in the participant's browser.

## Environment

| Variable | Description |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase service role key |

## Checks

```bash
npm run lint
npx tsc --noEmit
npm run build
```
