const SONG_TYPES = new Set(["MUSIC_VIDEO_TYPE_ATV", "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK"]);
const SONG_SEARCH_PARAMS = "EgWKAQIIAWoKEAkQBRAKEAMQBA==";

let preferSongPlayback = true;
let observer: MutationObserver | null = null;
let switching = false;
let timer: number | null = null;
const keptVideoIds = new Set<string>();

type VideoDetails = {
  videoId?: string;
  title?: string;
  author?: string;
  musicVideoType?: string;
};

type PlayerApi = {
  getPlayerResponse?: () => { videoDetails?: VideoDetails; playabilityStatus?: { status?: string } } | null;
  getPlayerState?: () => number;
  getCurrentTime?: () => number;
  playVideo?: () => void;
  seekTo?: (seconds: number, allowSeekAhead: boolean) => void;
};

function player(): PlayerApi | null {
  return document.querySelector("#movie_player") as PlayerApi | null;
}

function currentDetails(): VideoDetails | null {
  return player()?.getPlayerResponse?.()?.videoDetails ?? null;
}

function songToggle() {
  return document.querySelector("ytmusic-av-toggle");
}

function normalize(value: string) {
  return value
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/official\s+(music\s+)?video|official\s+audio|lyrics?/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function musicVideoType(renderer: { navigationEndpoint?: { watchEndpoint?: { watchEndpointMusicSupportedConfigs?: { watchEndpointMusicConfig?: { musicVideoType?: string } } } } } | null | undefined) {
  return renderer?.navigationEndpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType ?? "";
}

function queueSongId(videoId: string): string | null {
  const hook = (window as Window & { __YTMD_HOOK__?: { ytmStateStore?: { getState?: () => QueueState; store?: { getState?: () => QueueState } } } }).__YTMD_HOOK__;
  const store = hook?.ytmStateStore;
  const state = store?.getState?.() ?? store?.store?.getState?.();
  const items = state?.queue?.items ?? [];

  for (const item of items) {
    const wrapper = item.playlistPanelVideoWrapperRenderer;
    if (!wrapper) continue;

    const primary = wrapper.primaryRenderer?.playlistPanelVideoRenderer;
    const counterpart = wrapper.counterpart?.[0]?.counterpartRenderer;
    const candidates = [primary, counterpart];
    if (!candidates.some(candidate => candidate?.videoId === videoId)) continue;

    for (const candidate of candidates) {
      if (candidate?.videoId && candidate.videoId !== videoId && SONG_TYPES.has(musicVideoType(candidate))) {
        return candidate.videoId;
      }
    }
  }

  return null;
}

type QueueRenderer = {
  videoId?: string;
  navigationEndpoint?: { watchEndpoint?: { watchEndpointMusicSupportedConfigs?: { watchEndpointMusicConfig?: { musicVideoType?: string } } } };
};

type QueueState = {
  queue?: {
    items?: Array<{
      playlistPanelVideoWrapperRenderer?: {
        primaryRenderer?: { playlistPanelVideoRenderer?: QueueRenderer };
        counterpart?: Array<{ counterpartRenderer?: QueueRenderer }>;
      };
    }>;
  };
};

function columnText(column: unknown) {
  const runs = (column as { musicResponsiveListItemFlexColumnRenderer?: { text?: { runs?: Array<{ text?: string }> } } })?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
  return runs?.map(run => run.text ?? "").join("") ?? "";
}

function searchVideoId(renderer: Record<string, unknown>) {
  const playlistItemData = renderer.playlistItemData as { videoId?: string } | undefined;
  if (playlistItemData?.videoId) return playlistItemData.videoId;

  const overlay = renderer.overlay as
    | {
        musicItemThumbnailOverlayRenderer?: {
          content?: { musicPlayButtonRenderer?: { playNavigationEndpoint?: { watchEndpoint?: { videoId?: string } } } };
        };
      }
    | undefined;
  return overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ?? null;
}

function collectSongRenderers(value: unknown, found: Record<string, unknown>[]) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const child of value) collectSongRenderers(child, found);
    return;
  }

  const record = value as Record<string, unknown>;
  const renderer = record.musicResponsiveListItemRenderer;
  if (renderer && typeof renderer === "object") found.push(renderer as Record<string, unknown>);
  for (const child of Object.values(record)) collectSongRenderers(child, found);
}

async function searchSongId(title: string, artist: string): Promise<string | null> {
  const wantedTitle = normalize(title);
  const wantedArtist = normalize(artist);
  if (!wantedTitle || !wantedArtist) return null;

  const response = await fetch("https://music.youtube.com/youtubei/v1/search?prettyPrint=false", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: "WEB_REMIX",
          clientVersion: "1.20241218.01.00",
          hl: "en",
          gl: "US"
        }
      },
      query: `${title} ${artist}`,
      params: SONG_SEARCH_PARAMS
    })
  });
  if (!response.ok) return null;

  const renderers: Record<string, unknown>[] = [];
  collectSongRenderers(await response.json(), renderers);
  for (const renderer of renderers) {
    const videoId = searchVideoId(renderer);
    const columns = renderer.flexColumns as unknown[] | undefined;
    const resultTitle = normalize(columnText(columns?.[0]));
    const resultArtist = normalize(columnText(columns?.[1]));
    if (!videoId || resultTitle !== wantedTitle) continue;
    if (!resultArtist.includes(wantedArtist)) continue;
    return videoId;
  }

  return null;
}

function navigateTo(videoId: string) {
  document.dispatchEvent(
    new CustomEvent("yt-navigate", {
      detail: {
        endpoint: {
          watchEndpoint: { videoId }
        }
      }
    })
  );
}

function selectSongToggle() {
  const toggle = songToggle();
  if (!toggle || toggle.hasAttribute("toggle-disabled")) return;
  if (!toggle.hasAttribute("audio-only-playback-available")) return;

  const videoSelected = toggle.getAttribute("playback-mode") === "OMV_PREFERRED" || toggle.getAttribute("is-video-playback-mode-selected") === "true";
  if (!videoSelected) return;

  const songButton = toggle.querySelector<HTMLButtonElement>(".song-button");
  if (!songButton || songButton.disabled) return;
  songButton.click();
}

async function waitForTrack(videoId: string) {
  const started = Date.now();
  let failureSince: number | null = null;
  while (Date.now() - started < 12000) {
    if (document.querySelector(".ad-showing, .ad-interrupting")) {
      await new Promise(resolve => window.setTimeout(resolve, 250));
      continue;
    }

    const details = currentDetails();
    const status = player()?.getPlayerResponse?.()?.playabilityStatus?.status;
    if (details?.videoId === videoId && status === "OK") return details;
    if (status && status !== "OK" && (!details?.videoId || details.videoId === videoId)) {
      failureSince ??= Date.now();
      if (Date.now() - failureSince > 2500) return null;
    } else {
      failureSince = null;
    }
    await new Promise(resolve => window.setTimeout(resolve, 250));
  }
  return null;
}

async function switchToSongIfNeeded() {
  if (!preferSongPlayback || switching) return;
  if (document.querySelector(".ad-showing, .ad-interrupting")) return;

  const details = currentDetails();
  const videoId = details?.videoId;
  if (!details || !videoId) return;

  if (SONG_TYPES.has(details.musicVideoType ?? "")) {
    selectSongToggle();
    return;
  }

  if (details.musicVideoType !== "MUSIC_VIDEO_TYPE_OMV" || keptVideoIds.has(videoId)) return;

  switching = true;
  const resumeAt = player()?.getCurrentTime?.() ?? 0;
  const wasPlaying = player()?.getPlayerState?.() === 1;

  try {
    const songId = queueSongId(videoId) ?? (await searchSongId(details.title ?? "", details.author ?? ""));
    if (!preferSongPlayback || !songId || songId === videoId) {
      keptVideoIds.add(videoId);
      return;
    }

    navigateTo(songId);
    const loaded = await waitForTrack(songId);
    if (!loaded || !SONG_TYPES.has(loaded.musicVideoType ?? "")) {
      keptVideoIds.add(videoId);
      navigateTo(videoId);
      await waitForTrack(videoId);
      if (wasPlaying) player()?.playVideo?.();
      return;
    }

    if (resumeAt > 1) player()?.seekTo?.(resumeAt, true);
    if (wasPlaying || player()?.getPlayerState?.() !== 1) player()?.playVideo?.();
    selectSongToggle();
  } catch {
    keptVideoIds.add(videoId);
  } finally {
    switching = false;
  }
}

function scheduleSwitch() {
  if (timer !== null) return;
  timer = window.setTimeout(() => {
    timer = null;
    void switchToSongIfNeeded();
  }, 300);
}

function startObserver() {
  if (observer) return;
  observer = new MutationObserver(() => {
    scheduleSwitch();
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["playback-mode", "audio-only-playback-available", "is-video-playback-mode-selected", "video-mode"]
  });
  window.setInterval(() => {
    scheduleSwitch();
  }, 1500);
}

export function setPreferSongPlayback(enabled: boolean) {
  preferSongPlayback = enabled;
  if (enabled) {
    keptVideoIds.clear();
    scheduleSwitch();
  }
}

export function startPreferSongPlayback() {
  startObserver();
  scheduleSwitch();
  (window as Window & { __YTMD_SET_PREFER_SONG__?: (enabled: boolean) => void }).__YTMD_SET_PREFER_SONG__ = setPreferSongPlayback;
}
