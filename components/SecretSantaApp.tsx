"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

type Session = {
  eventId: string;
  participantId: string;
  token: string;
  inviteCode: string;
};

type WishlistItem = { id: string; title: string };
type RecipientItem = WishlistItem & { claimed: boolean; claimedByMe: boolean };
type Room = {
  event: {
    id: string;
    name: string;
    invite_code: string;
    status: "open" | "drawn";
    budget: number | null;
    exchange_date: string | null;
  };
  me: { id: string; name: string; isOrganizer: boolean };
  members: {
    id: string;
    name: string;
    is_organizer: boolean;
    hasWishlist?: boolean;
  }[];
  wishlist: WishlistItem[];
  recipients: { id: string; name: string; items: RecipientItem[] }[];
};

const SESSION_KEY = "little-gift-club-sessions-v1";
const SESSION_EVENT = "little-gift-club-session-change";

function subscribeToSession(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(SESSION_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(SESSION_EVENT, callback);
  };
}

function sessionSnapshot() {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function parseSessions(value: string | null): Session[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is Session =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.eventId === "string" &&
        typeof item.participantId === "string" &&
        typeof item.token === "string" &&
        typeof item.inviteCode === "string",
    );
  } catch {
    return [];
  }
}

function saveSession(session: Session) {
  const sessions = parseSessions(sessionSnapshot()).filter(
    (saved) => saved.inviteCode !== session.inviteCode,
  );
  localStorage.setItem(SESSION_KEY, JSON.stringify([...sessions, session]));
  window.dispatchEvent(new Event(SESSION_EVENT));
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string,
): Promise<T> {
  const response = await fetch(path, {
    ...options,
    cache: "no-store",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const payload = (await response.json()) as T & { error?: string };
  if (response.status === 401 && token) {
    const remaining = parseSessions(sessionSnapshot()).filter(saved => saved.token !== token);
    localStorage.setItem(SESSION_KEY, JSON.stringify(remaining));
    window.dispatchEvent(new Event(SESSION_EVENT));
    throw new Error("You no longer have access to this exchange.");
  }
  if (!response.ok)
    throw new Error(payload.error || "That didn't work. Please try again.");
  return payload;
}

function GiftMark({ small = false }: { small?: boolean }) {
  return (
    <span className={`gift-mark${small ? " gift-mark-small" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 42 42" fill="none">
        <path d="M7 18h28v18H7zM4 13h34v7H4z" />
        <path d="M21 13v23M21 13c-10 0-13-3-10-7 3-3 8 1 10 7Zm0 0c0-7 6-10 9-7 3 4-2 7-9 7Z" />
      </svg>
    </span>
  );
}

function Icon({
  name,
  size = 17,
}: {
  name: "arrow" | "copy" | "upload" | "check" | "lock" | "plus" | "spark";
  size?: number;
}) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };
  switch (name) {
    case "arrow":
      return <svg {...common}><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
    case "copy":
      return <svg {...common}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></svg>;
    case "upload":
      return <svg {...common}><path d="M12 16V4m-5 5 5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>;
    case "check":
      return <svg {...common}><path d="m5 12 4 4L19 6" /></svg>;
    case "lock":
      return <svg {...common}><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 1 1 8 0v3" /></svg>;
    case "plus":
      return <svg {...common}><path d="M12 5v14M5 12h14" /></svg>;
    case "spark":
      return <svg {...common}><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z" /></svg>;
  }
}

export default function SecretSantaApp() {
  const searchParams = useSearchParams();
  const inviteFromLink = searchParams.get("join") ?? "";
  const startingAnother = searchParams.get("new") === "1";
  const savedSession = useSyncExternalStore(
    subscribeToSession,
    sessionSnapshot,
    () => null,
  );
  const session = useMemo(() => {
    const sessions = parseSessions(savedSession);
    if (startingAnother) return null;
    if (inviteFromLink)
      return sessions.find((saved) => saved.inviteCode === inviteFromLink) ?? null;
    return sessions.at(-1) ?? null;
  }, [inviteFromLink, savedSession, startingAnother]);
  const [mode, setMode] = useState<"create" | "join">(
    inviteFromLink ? "join" : "create",
  );
  const [displayName, setDisplayName] = useState("");
  const [eventName, setEventName] = useState("");
  const [inviteCode, setInviteCode] = useState(inviteFromLink);
  const [budget, setBudget] = useState("");
  const [exchangeDate, setExchangeDate] = useState("");
  const [wishlistDraft, setWishlistDraft] = useState("");
  const [room, setRoom] = useState<Room | null>(null);
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    if (!session) return;
    try {
      const data = await request<Room>(
        `/api/events/${session.eventId}`,
        {},
        session.token,
      );
      setRoom(data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't refresh the event.");
    }
  }, [session]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const poll = () => {
      void request<Room>(`/api/events/${session.eventId}`, {}, session.token)
        .then((data) => {
          if (active) setRoom(data);
        })
        .catch((reason: unknown) => {
          if (active)
            setError(
              reason instanceof Error ? reason.message : "Couldn't refresh the event.",
            );
        });
    };
    poll();
    const timer = window.setInterval(poll, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [session]);

  async function enterEvent(payload: {
    action: "create" | "join";
    name: string;
    eventName?: string;
    inviteCode?: string;
    budget?: number | null;
    exchangeDate?: string | null;
  }) {
    setWorking(true);
    setError("");
    try {
      const result = await request<Session>("/api/events", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      saveSession(result);
      setRoom(null);
      window.history.replaceState(null, "", window.location.pathname);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't open the event.");
    } finally {
      setWorking(false);
    }
  }

  async function saveIdeas(ideas: string[]) {
    if (!session || ideas.length === 0) return;
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const result = await request<{ added: number }>(
        `/api/events/${session.eventId}/wishlist`,
        { method: "POST", body: JSON.stringify({ items: ideas }) },
        session.token,
      );
      setWishlistDraft("");
      setNotice(`${result.added} gift idea${result.added === 1 ? "" : "s"} added.`);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't save your wishlist.");
    } finally {
      setWorking(false);
    }
  }

  async function removeIdea(itemId: string) {
    if (!session) return;
    setWorking(true);
    setError("");
    try {
      await request(
        `/api/events/${session.eventId}/wishlist/${itemId}`,
        { method: "DELETE" },
        session.token,
      );
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't remove that idea.");
    } finally {
      setWorking(false);
    }
  }

  async function removeGuest(member: Room["members"][number]) {
    if (!session || !window.confirm(
      `Remove ${member.name} and delete their wishlist? They can rejoin with the invite link before the draw.`
    )) return;
    setWorking(true);
    setError("");
    setNotice("");
    try {
      await request(`/api/events/${session.eventId}/members/${member.id}`,
        { method: "DELETE" }, session.token);
      setNotice(`${member.name} was removed from the exchange.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't remove this guest.");
    } finally {
      await refresh();
      setWorking(false);
    }
  }

  async function saveEdit() {
    if (!session || !editing) return;
    setWorking(true);
    setError("");
    setNotice("");
    try {
      await request(`/api/events/${session.eventId}/wishlist/${editing.id}`,
        { method: "PATCH", body: JSON.stringify({ title: editing.title }) }, session.token);
      setEditing(null);
      setNotice("Gift idea updated.");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't update this idea.");
    } finally {
      setWorking(false);
    }
  }

  async function drawNames() {
    if (!session) return;
    setWorking(true);
    setError("");
    try {
      await request(
        `/api/events/${session.eventId}/draw`,
        { method: "POST" },
        session.token,
      );
      setNotice("The names are drawn. Let the gift-giving begin.");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't start the draw.");
    } finally {
      setWorking(false);
    }
  }

  async function claimIdea(itemId: string, claim: boolean) {
    if (!session) return;
    setWorking(true);
    setError("");
    try {
      await request(
        `/api/events/${session.eventId}/claims`,
        {
          method: "POST",
          body: JSON.stringify({ itemId, claim }),
        },
        session.token,
      );
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't update that claim.");
      await refresh();
    } finally {
      setWorking(false);
    }
  }

  async function copyInvite() {
    if (!room) return;
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("join", room.event.invite_code);
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Couldn't copy automatically. You can copy the invite link above.");
    }
  }

  function importFile(file?: File) {
    if (!file) return;
    setError("");
    if (file.size > 100_000) {
      setError("Keep wishlist files under 100 KB.");
      return;
    }
    void file
      .text()
      .then((contents) => {
        const lines = contents
          .split(/\r?\n/)
          .map((line) => line.split(",")[0] ?? "")
          .map((line) => line.replace(/^[\s\-*\u2022"]+|["\s]+$/g, "").trim())
          .filter(Boolean);
        if (!lines.length) {
          setError("I couldn't find any gift ideas in that file.");
          return;
        }
        if (lines.length > 20) {
          setError("Import up to 20 ideas at a time. Trim the file and try again.");
          return;
        }
        setWishlistDraft(lines.join("\n"));
        setNotice("Your list is ready to review before you add it.");
      })
      .catch(() => setError("Couldn't read that file. Try a .txt or .csv list."));
  }

  if (session) {
    if (!room || room.me.id !== session.participantId) {
      return (
        <main className="loading-room">
          <GiftMark />
          <p>Opening your gift exchange...</p>
          {error && <p className="error-note">{error}</p>}
          <Link className="header-switch" href="/?new=1">Switch to another exchange</Link>
        </main>
      );
    }

    const joinUrl = new URL(window.location.href);
    joinUrl.search = "";
    joinUrl.searchParams.set("join", room.event.invite_code);

    return (
      <main className="app-shell room-shell">
        <header className="site-header">
          <Link className="brand" href="/" aria-label="Little Gift Club home">
            <GiftMark small />
            <span>little gift club</span>
          </Link>
          <div className="header-actions">
            <span className="header-note">made for your favorite people</span>
            <Link className="header-switch" href="/?new=1">Another exchange <Icon name="arrow" size={14} /></Link>
          </div>
        </header>

        <section className="room-heading">
          <div>
            <p className="eyebrow"><span className="eyebrow-dot" /> YOUR GIFT EXCHANGE</p>
            <h1>{room.event.name}</h1>
            <p className="room-subtitle">
              Hosted by {room.members.find((member) => member.is_organizer)?.name ?? "your group"}
              {room.event.exchange_date && (
                <> <span className="dot-separator">/</span> Exchange day{" "}
                  {new Date(`${room.event.exchange_date}T12:00:00`).toLocaleDateString(
                    undefined,
                    { month: "long", day: "numeric" },
                  )}
                </>
              )}
              {room.event.budget && <> <span className="dot-separator">/</span> ${room.event.budget} limit</>}
            </p>
          </div>
          <div className={`status-pill ${room.event.status === "drawn" ? "status-drawn" : ""}`}>
            <span /> {room.event.status === "drawn" ? "Names are drawn" : "Gathering the group"}
          </div>
        </section>

        {error && <div className="message message-error" role="alert">{error}</div>}
        {notice && <div className="message message-success" role="status">{notice}</div>}

        <div className="room-grid">
          <section className="panel invite-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">THE INVITE</p>
                <h2>Bring your people</h2>
              </div>
              <span className="panel-number">01</span>
            </div>
            <p className="panel-copy">Send the link around. Everyone joins with their name and adds a few ideas.</p>
            <div className="invite-link">
              <span>{joinUrl.toString()}</span>
              <button className="icon-button" onClick={copyInvite} aria-label="Copy invite link">
                <Icon name={copied ? "check" : "copy"} />
              </button>
            </div>
            <button className="button button-dark invite-button" onClick={copyInvite}>
              <Icon name={copied ? "check" : "copy"} />
              {copied ? "Link copied" : "Copy invite link"}
            </button>
            <div className="roster">
              <div className="roster-header">
                <span>THE GUEST LIST</span>
                <span>{room.members.length} {room.members.length === 1 ? "person" : "people"}</span>
              </div>
              {room.members.map((member, index) => (
                <div className="person-row" key={member.id}>
                  <span className="person-avatar">{member.name.slice(0, 1).toUpperCase()}</span>
                  <span className="person-name">
                    {member.name}{member.id === room.me.id ? <small>YOU</small> : null}
                  </span>
                  {member.is_organizer && <span className="host-label">HOST</span>}
                  {room.event.status === "open" && room.me.isOrganizer && !member.is_organizer ? (
                    <button className="row-action remove-guest" disabled={working}
                      aria-label={`Remove ${member.name} from exchange`}
                      onClick={() => removeGuest(member)}>Remove</button>
                  ) : (
                    <span className="person-index">{String(index + 1).padStart(2, "0")}</span>
                  )}
                </div>
              ))}
            </div>
            {room.event.status === "open" && room.me.isOrganizer && (
              <div className="draw-box">
                <div className="draw-copy">
                  <strong>Ready to make it official?</strong>
                  <span>Everyone gives to two people and is shopped for by two others.</span>
                </div>
                <button
                  className="button button-berry"
                  disabled={working || room.members.length < 3}
                  onClick={drawNames}
                >
                  {working ? "Drawing..." : "Draw names"}
                  <Icon name="arrow" />
                </button>
                {room.members.length < 3 && (
                  <p className="draw-hint">Invite at least {3 - room.members.length} more to make a fair draw.</p>
                )}
              </div>
            )}
            {room.event.status === "drawn" && (
              <div className="drawn-note">
                <Icon name="spark" />
                <span>Two people are secretly shopping for each person in the group.</span>
              </div>
            )}
          </section>

          <section className="panel wishlist-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">{room.event.status === "drawn" ? "YOUR GIFT IDEAS" : "A LITTLE INSPIRATION"}</p>
                <h2>{room.event.status === "drawn" ? "Your wishlist" : "What would you love?"}</h2>
              </div>
              <span className="panel-number">02</span>
            </div>
            <p className="panel-copy">
              {room.event.status === "drawn"
                ? "You can still add ideas. Existing items stay fixed now that names are drawn."
                : "Add a few things you'd genuinely love. Only the people shopping for you will see this list."}
            </p>
            <div className="idea-list">
              {room.wishlist.length ? room.wishlist.map((item, index) => (
                <div className="idea-row" key={item.id}>
                  <span className="idea-index">{String(index + 1).padStart(2, "0")}</span>
                  {room.event.status === "open" && editing?.id === item.id ? (
                    <form className="edit-idea" onSubmit={event => {
                      event.preventDefault();
                      void saveEdit();
                    }}>
                      <input autoFocus aria-label="Edit gift idea" maxLength={160}
                        value={editing.title} disabled={working}
                        onChange={event => setEditing({ id: item.id, title: event.target.value })}
                        onKeyDown={event => { if (event.key === "Escape") setEditing(null); }} />
                      <button className="row-action" disabled={working || !editing.title.trim()}>Save</button>
                      <button className="row-action" type="button" disabled={working}
                        onClick={() => setEditing(null)}>Cancel</button>
                    </form>
                  ) : (
                    <>
                      <span className="idea-title">{item.title}</span>
                      {room.event.status === "open" && (
                        <>
                          <button className="row-action" disabled={working || editing !== null}
                            aria-label={`Edit ${item.title}`}
                            onClick={() => setEditing({ id: item.id, title: item.title })}>Edit</button>
                          <button className="remove-idea" onClick={() => removeIdea(item.id)}
                            disabled={working} aria-label={`Remove ${item.title}`}>×</button>
                        </>
                      )}
                    </>
                  )}
                </div>
              )) : (
                <div className="empty-ideas">
                  <span><Icon name="spark" size={20} /></span>
                  <p>Your wishlist is a blank canvas.</p>
                  <small>Add a few hints to make someone&apos;s shopping easier.</small>
                </div>
              )}
            </div>
            <form
              className="idea-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveIdeas(wishlistDraft.split(/\r?\n/).map((idea) => idea.trim()).filter(Boolean));
              }}
            >
              <label htmlFor="wishlist-draft">ADD YOUR IDEAS</label>
              <textarea
                id="wishlist-draft"
                value={wishlistDraft}
                onChange={(event) => setWishlistDraft(event.target.value)}
                placeholder={"A book you've been eyeing\nA cozy new mug"}
                rows={3}
                maxLength={3200}
              />
              <div className="idea-form-actions">
                <button
                  type="button"
                  className="button button-light"
                  onClick={() => uploadRef.current?.click()}
                >
                  <Icon name="upload" /> Upload a list
                </button>
                <input
                  ref={uploadRef}
                  className="visually-hidden"
                  type="file"
                  accept=".txt,.csv,text/plain,text/csv"
                  onChange={(event) => {
                    importFile(event.target.files?.[0]);
                    event.currentTarget.value = "";
                  }}
                  aria-label="Upload a wishlist text or CSV file"
                />
                <button
                  type="submit"
                  className="button button-green"
                  disabled={working || !wishlistDraft.trim()}
                >
                  <Icon name="plus" /> Add to wishlist
                </button>
              </div>
              <p className="field-note">One idea per line. Text and CSV files are welcome, up to 20 ideas.</p>
            </form>

            {room.event.status === "drawn" && (
              <div className="recipient-section">
                <div className="section-rule"><span>YOUR TWO PEOPLE</span></div>
                {room.recipients.map((recipient, index) => (
                  <article className="recipient-card" key={recipient.id}>
                    <div className="recipient-heading">
                      <div className="recipient-avatar">{recipient.name.slice(0, 1).toUpperCase()}</div>
                      <div>
                        <span className="recipient-label">YOU&apos;RE SHOPPING FOR</span>
                        <h3>{recipient.name}</h3>
                      </div>
                      <span className="recipient-index">0{index + 1}</span>
                    </div>
                    {recipient.items.length ? (
                      <div className="recipient-ideas">
                        {recipient.items.map((item) => (
                          <div className="recipient-idea" key={item.id}>
                            <span>{item.title}</span>
                            <button
                              className={`claim-button${item.claimed ? " claim-taken" : ""}`}
                              onClick={() => void claimIdea(item.id, !item.claimedByMe)}
                              disabled={working || (item.claimed && !item.claimedByMe)}
                              title={item.claimedByMe ? "Remove your claim" : item.claimed ? "Another Santa has claimed this" : "Claim this gift idea"}
                            >
                              {item.claimedByMe ? (
                                <><Icon name="check" size={14} /> Your pick <span className="claim-unclaim">undo</span></>
                              ) : item.claimed ? (
                                <><Icon name="lock" size={13} /> Claimed</>
                              ) : (
                                <><Icon name="plus" size={14} /> I&apos;ll get this</>
                              )}
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="no-ideas">No wishlist ideas yet. Trust your instincts.</p>
                    )}
                    <p className="claim-footnote">Gift claims are shared with the other Santa shopping for {recipient.name} - names stay secret.</p>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
        <footer className="site-footer">
          <span>little gift club</span>
          <span><Icon name="lock" size={13} /> Your assignments are private</span>
        </footer>
      </main>
    );
  }

  return (
    <main className="app-shell welcome-shell">
      <header className="site-header">
        <Link className="brand" href="/" aria-label="Little Gift Club home">
          <GiftMark small />
          <span>little gift club</span>
        </Link>
        <span className="header-note">a more thoughtful kind of holiday</span>
      </header>

      <div className="welcome-grid">
        <section className="welcome-copy">
          <p className="eyebrow"><span className="eyebrow-dot" /> SECRET SANTA, WITH A LITTLE MORE HEART</p>
          <h1>Good gifts.<br /><em>Zero guesswork.</em></h1>
          <p className="welcome-description">
            Bring your people together, share the things you&apos;d love, and make sure no one ends up with three of the same candle.
          </p>
          <div className="welcome-benefits">
            <div className="benefit-item"><span><Icon name="check" size={15} /></span><p><strong>A fair draw</strong><small>Everyone gives to two people and receives from two.</small></p></div>
            <div className="benefit-item"><span><Icon name="check" size={15} /></span><p><strong>Wishlists that help</strong><small>Share links or upload a list in a few taps.</small></p></div>
            <div className="benefit-item"><span><Icon name="check" size={15} /></span><p><strong>No duplicate gifts</strong><small>Claim an idea so the other Santa knows.</small></p></div>
          </div>
          <div className="handwritten-note">
            <span className="note-line" />
            <p>thoughtful, not complicated</p>
            <span className="note-spark"><Icon name="spark" size={18} /></span>
          </div>
          <div className="welcome-art" aria-hidden="true">
            <div className="art-sun" />
            <div className="gift-box gift-box-one"><span /><i /></div>
            <div className="gift-box gift-box-two"><span /><i /></div>
            <div className="art-leaf leaf-one" />
            <div className="art-leaf leaf-two" />
            <div className="art-base" />
          </div>
        </section>

        <section className="entry-card">
          <div className="entry-card-top">
            <span className="card-kicker">YOUR LITTLE GIFT EXCHANGE</span>
            <span className="card-stamp"><Icon name="spark" size={15} /></span>
          </div>
          <h2>Make some<br />holiday magic.</h2>
          <p className="entry-intro">Start a new gathering or join one your friend started.</p>
          <div className="mode-tabs" role="tablist" aria-label="Start or join a gift exchange">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "create"}
              className={mode === "create" ? "selected" : ""}
              onClick={() => { setMode("create"); setError(""); }}
            >Start an exchange</button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "join"}
              className={mode === "join" ? "selected" : ""}
              onClick={() => { setMode("join"); setError(""); }}
            >Join with a code</button>
          </div>

          <form
            className="entry-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!displayName.trim()) return;
              if (mode === "create") {
                void enterEvent({
                  action: "create",
                  name: displayName,
                  eventName,
                  budget: budget ? Number(budget) : null,
                  exchangeDate: exchangeDate || null,
                });
              } else {
                void enterEvent({ action: "join", name: displayName, inviteCode });
              }
            }}
          >
            <label htmlFor="display-name">YOUR NAME</label>
            <input
              id="display-name"
              required
              maxLength={48}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="The name your friends know"
              autoComplete="name"
            />
            {mode === "create" ? (
              <>
                <label htmlFor="event-name">GIVE YOUR EXCHANGE A NAME</label>
                <input
                  id="event-name"
                  required
                  maxLength={72}
                  value={eventName}
                  onChange={(event) => setEventName(event.target.value)}
                  placeholder="The Parkers' Holiday Swap"
                />
                <div className="optional-fields">
                  <div>
                    <label htmlFor="budget">SPENDING LIMIT <small>OPTIONAL</small></label>
                    <div className="money-input"><span>$</span><input id="budget" type="number" min="1" max="10000" step="1" value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="50" /></div>
                  </div>
                  <div>
                    <label htmlFor="exchange-date">EXCHANGE DAY <small>OPTIONAL</small></label>
                    <input id="exchange-date" type="date" value={exchangeDate} onChange={(event) => setExchangeDate(event.target.value)} />
                  </div>
                </div>
              </>
            ) : (
              <>
                <label htmlFor="invite-code">INVITE CODE</label>
                <input
                  id="invite-code"
                  required
                  maxLength={32}
                  value={inviteCode}
                  onChange={(event) => setInviteCode(event.target.value.toUpperCase())}
                  placeholder="Paste your friend's code"
                  autoCapitalize="characters"
                />
              </>
            )}
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="button button-green submit-button" type="submit" disabled={working}>
              {working ? "One moment..." : mode === "create" ? "Create your exchange" : "Join the exchange"}
              <Icon name="arrow" />
            </button>
          </form>
          <div className="privacy-note"><Icon name="lock" size={14} /> Your draw stays private. No account needed.</div>
        </section>
      </div>
      <footer className="welcome-footer">
        <span>MADE FOR PEOPLE WHO LOVE GIVING</span>
        <span>ONE GOOD IDEA CAN MAKE SOMEONE&apos;S DAY</span>
      </footer>
    </main>
  );
}
