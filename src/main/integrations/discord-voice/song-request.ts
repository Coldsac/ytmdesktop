const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const SNOWFLAKE = /^\d{15,25}$/;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube.com",
  "www.music.youtube.com",
]);

export const SONG_REQUEST_RATE_LIMIT_MS = 5_000;

export const SONG_REQUEST_COMMANDS = [
  {
    name: "play",
    description: "Play a YouTube or YouTube Music song in this app",
    options: [
      {
        type: 3,
        name: "song",
        description: "YouTube or YouTube Music URL, or video ID",
        required: true,
      },
    ],
  },
  {
    name: "queue",
    description: "Add a YouTube or YouTube Music song to the queue",
    options: [
      {
        type: 3,
        name: "song",
        description: "YouTube or YouTube Music URL, or video ID",
        required: true,
      },
    ],
  },
  {
    name: "skip",
    description: "Skip to the next song in this app",
  },
  {
    name: "stop",
    description: "Pause playback in this app",
  },
] as const;

export type SongRequestCommandName =
  (typeof SONG_REQUEST_COMMANDS)[number]["name"];

export function isSnowflake(value: string) {
  return SNOWFLAKE.test(value);
}

export function isSongRequestCommand(
  name: string,
): name is SongRequestCommandName {
  return (
    name === "play" || name === "queue" || name === "skip" || name === "stop"
  );
}

export function parseYouTubeVideoId(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  if (VIDEO_ID.test(raw)) return raw;

  let url: URL;
  try {
    url = new URL(
      /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(raw) ? raw : `https://${raw}`,
    );
  } catch {
    return null;
  }

  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    return VIDEO_ID.test(id) ? id : null;
  }

  if (
    !YOUTUBE_HOSTS.has(url.hostname.toLowerCase()) &&
    !YOUTUBE_HOSTS.has(host)
  )
    return null;

  const watchId = url.searchParams.get("v");
  if (watchId && VIDEO_ID.test(watchId)) return watchId;

  const parts = url.pathname.split("/").filter(Boolean);
  if (
    parts.length >= 2 &&
    (parts[0] === "embed" ||
      parts[0] === "shorts" ||
      parts[0] === "v" ||
      parts[0] === "live" ||
      parts[0] === "watch")
  ) {
    return VIDEO_ID.test(parts[1]) ? parts[1] : null;
  }

  return null;
}

export function parseAllowlist(raw: string): string[] {
  const ids = new Set<string>();
  for (const part of raw.split(/[\s,]+/)) {
    const id = part.trim();
    if (isSnowflake(id)) ids.add(id);
  }
  return [...ids];
}

export function isSongRequestAllowed(
  userId: string,
  hostId: string,
  extraIds: string[],
) {
  if (!isSnowflake(userId)) return false;
  if (hostId && userId === hostId) return true;
  return extraIds.includes(userId);
}

export class SongRequestRateLimiter {
  private readonly last = new Map<string, number>();
  private readonly windowMs: number;

  public constructor(windowMs = SONG_REQUEST_RATE_LIMIT_MS) {
    this.windowMs = windowMs;
  }

  public allow(userId: string, now = Date.now()) {
    const previous = this.last.get(userId);
    if (previous !== undefined && now - previous < this.windowMs) return false;
    this.last.set(userId, now);
    return true;
  }

  public clear() {
    this.last.clear();
  }
}
