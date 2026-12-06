import type { PlasmoCSConfig } from "plasmo"
import './youtube.css'
import { useEffect } from "react";

export const config: PlasmoCSConfig = {
  matches: ["*://www.youtube.com/*", "*://music.youtube.com/*"],
  run_at: "document_start",
  all_frames: true
}

/*
 * The background script tells this script whether the tab is in audio-only
 * mode ({ audioOnly: true | false }). In audio-only mode the video element is
 * made invisible and an overlay with the video's thumbnail is placed over
 * the player. (The background separately caps the stream at 144p.)
 *
 * This script also adds a "Replay" (loop) button to the player controls.
 */

const OVERLAY_ID = 'audio_only_overlay';
const LOOP_BUTTON_ID = 'aoy_loop_button';

let audioOnly = false;
let overlayVideoId: string | null = null;
let showRetryTimer: ReturnType<typeof setInterval> | null = null;
let loopEnabled = false;

const currentVideoId = () => new URLSearchParams(window.location.search).get('v');

// Prefer the main player's video; fall back to the first <video> on the page.
const findPlayerVideo = (): HTMLVideoElement | null =>
  document.querySelector<HTMLVideoElement>('#movie_player video') ||
  document.querySelector<HTMLVideoElement>('.html5-video-player video') ||
  document.querySelector<HTMLVideoElement>('video');

// ---- overlay --------------------------------------------------------------

const setThumbnail = (overlay: HTMLElement, videoId: string) => {
  chrome.storage.sync.get({ showThumbnail: true }, (items) => {
    if (!items.showThumbnail) {
      overlay.style.backgroundImage = 'none';
      return;
    }
    // hqdefault always exists; upgrade to maxresdefault if it loads.
    overlay.style.backgroundImage = `url("https://i.ytimg.com/vi/${videoId}/hqdefault.jpg")`;
    const maxRes = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
    const probe = new Image();
    probe.onload = () => {
      // YouTube serves a 120px placeholder when maxres doesn't exist.
      if (probe.naturalWidth > 120 && overlayVideoId === videoId) {
        overlay.style.backgroundImage = `url("${maxRes}")`;
      }
    };
    probe.src = maxRes;
  });
};

// Returns true once the overlay is in place.
const showOverlay = (): boolean => {
  const video = findPlayerVideo();
  if (!video) return false;
  const rect = video.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;

  video.style.setProperty('opacity', '0', 'important');

  const container = (video.closest('.html5-video-player') as HTMLElement) || video.parentElement;
  if (!container) return false;

  let overlay = document.getElementById(OVERLAY_ID);
  if (!overlay || overlay.parentElement !== container) {
    overlay?.remove();
    overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.className = 'audio_only_overlay';
    const text = document.createElement('div');
    text.className = 'alert_text';
    text.textContent ='Audio Only. To watch video, click the extension icon.';
    overlay.appendChild(text);
    container.appendChild(overlay);
    overlayVideoId = null;
  }

  const videoId = currentVideoId();
  if (videoId && videoId !== overlayVideoId) {
    overlayVideoId = videoId;
    setThumbnail(overlay, videoId);
  }
  return true;
};

// The player may not be on the page yet; keep trying for ~10 s.
const showOverlayWhenReady = () => {
  if (showRetryTimer) clearInterval(showRetryTimer);
  if (showOverlay()) return;
  let tries = 0;
  showRetryTimer = setInterval(() => {
    if (!audioOnly || showOverlay() || ++tries > 20) {
      clearInterval(showRetryTimer!);
      showRetryTimer = null;
    }
  }, 500);
};

const removeOverlay = () => {
  if (showRetryTimer) {
    clearInterval(showRetryTimer);
    showRetryTimer = null;
  }
  document.querySelectorAll('video').forEach((v) => v.style.removeProperty('opacity'));
  document.getElementById(OVERLAY_ID)?.remove();
  overlayVideoId = null;
};

// ---- loop ("Replay") button -------------------------------------------------

const restart = (video: HTMLVideoElement) => {
  video.currentTime = 0;
  video.play().catch(() => {});
};

const onTimeUpdate = (e: Event) => {
  if (!loopEnabled) return;
  const video = e.target as HTMLVideoElement;
  // Restart just before the end, before YouTube's autoplay can move on.
  if (video.duration && video.currentTime >= video.duration - 0.5) restart(video);
};

const onEnded = (e: Event) => {
  if (loopEnabled) restart(e.target as HTMLVideoElement);
};

const bindLoopHandlers = () => {
  document.querySelectorAll('video').forEach((video) => {
    if (video.dataset.aoyLoopBound) return;
    video.dataset.aoyLoopBound = '1';
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('ended', onEnded);
  });
};

const renderLoopButton = (button: HTMLElement) => {
  button.classList.toggle('aoy_loop_button--active', loopEnabled);
  button.setAttribute('aria-pressed', String(loopEnabled));
  button.title = loopEnabled ? 'Replay on: looping this track' : 'Replay this track on loop';
};

const ensureLoopButton = () => {
  bindLoopHandlers();
  if (document.getElementById(LOOP_BUTTON_ID)) return;
  const controls = document.querySelector('.ytp-left-controls');
  if (!controls) return;

  const button = document.createElement('button');
  button.id = LOOP_BUTTON_ID;
  button.className = 'ytp-button aoy_loop_button';
  button.innerHTML =
    '<svg height="100%" viewBox="0 0 36 36" width="100%"><path transform="translate(3,3) scale(1.25)" d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/></svg>' +
    '<span class="aoy_loop_label">Replay</span>';
  renderLoopButton(button);
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    loopEnabled = !loopEnabled;
    renderLoopButton(button);
  });
  controls.appendChild(button);
};

// ---- wiring -------------------------------------------------------------------

export default function Youtube() {
  useEffect(() => {
    chrome.runtime.onMessage.addListener((message) => {
      if (typeof message?.audioOnly !== 'boolean') return;
      audioOnly = message.audioOnly;
      if (audioOnly) {
        showOverlayWhenReady();
      } else {
        removeOverlay();
      }
    });

    // YouTube navigates between videos without reloading the page.
    document.addEventListener('yt-navigate-finish', () => {
      if (audioOnly && currentVideoId()) showOverlayWhenReady();
    });

    // YouTube rebuilds parts of the player; periodically re-add our button and
    // make sure the video stays hidden in audio-only mode.
    ensureLoopButton();
    const maintenance = setInterval(() => {
      ensureLoopButton();
      if (audioOnly && currentVideoId()) showOverlay();
    }, 2000);
    return () => clearInterval(maintenance);
  }, []);

  return null;
}
