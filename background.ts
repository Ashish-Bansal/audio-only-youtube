import activeIcon19 from "data-base64:./assets/active-19.png"
import activeIcon38 from "data-base64:./assets/active-38.png"
import inactiveIcon19 from "data-base64:./assets/inactive-19.png"
import inactiveIcon38 from "data-base64:./assets/inactive-38.png"

/*
 * How audio-only works
 * --------------------
 * YouTube no longer lets us reliably pull an audio-only stream (the old
 * signature-decoding approach broke). Instead, for each tab in audio-only
 * mode we:
 *   1. ask YouTube's own player to stay at its lowest quality ("tiny",
 *      i.e. 144p), by running a small function in the page's main world;
 *   2. tell the content script to hide the video and show the thumbnail.
 * Video is still streamed, but at the smallest size YouTube offers.
 *
 * Per-tab state
 * -------------
 * - Tabs the user hasn't toggled follow a default stored under
 *   `audio_only_by_default` in chrome.storage.local. It is off unless the
 *   user turns it on in the options page, so new tabs play video normally.
 *   (Older versions' global switch, `audio_only_youtube_disabled`, is no
 *   longer read.)
 * - Clicking the toolbar icon stores an override for that tab only, in
 *   chrome.storage.session (one key per tab). Session storage survives the
 *   MV3 service worker being stopped and is cleared when the browser closes.
 * - The toolbar icon is set per tab, so each tab shows its own state.
 */

const DEFAULT_KEY = 'audio_only_by_default';
const TAB_KEY_PREFIX = 'audio_only_tab_';

const tabKey = (tabId: number) => `${TAB_KEY_PREFIX}${tabId}`;

const isYouTubeUrl = (url?: string) => {
  if (!url) return false;
  try {
    const { hostname } = new URL(url);
    return hostname === 'www.youtube.com' || hostname === 'music.youtube.com';
  } catch {
    return false;
  }
};

const getVideoId = (url?: string) => {
  if (!isYouTubeUrl(url)) return null;
  try {
    return new URL(url!).searchParams.get('v');
  } catch {
    return null;
  }
};

// ---- functions injected into the YouTube page (main world) ---------------
// These run inside the page, not here, so they must be self-contained.

function capQualityInPage() {
  const LOWEST = 'tiny';
  const w = window as any;
  const apply = () => {
    const player = document.getElementById('movie_player') as any;
    if (!player || typeof player.setPlaybackQualityRange !== 'function') {
      return false;
    }
    try {
      if (
        typeof player.getPlaybackQuality !== 'function' ||
        player.getPlaybackQuality() !== LOWEST
      ) {
        player.setPlaybackQualityRange(LOWEST, LOWEST);
      }
    } catch (e) {}
    return true;
  };

  // The player may not exist yet; retry for up to ~10 s.
  if (!apply()) {
    let tries = 0;
    const retry = setInterval(() => {
      if (apply() || ++tries > 40) clearInterval(retry);
    }, 250);
  }
  // YouTube can raise quality again later (e.g. on the next video); re-assert.
  if (!w.__aoyQualityTimer) {
    w.__aoyQualityTimer = setInterval(apply, 5000);
  }
}

function restoreQualityInPage() {
  const w = window as any;
  if (w.__aoyQualityTimer) {
    clearInterval(w.__aoyQualityTimer);
    w.__aoyQualityTimer = null;
  }
  // YouTube remembers the last chosen quality here; drop our forced value.
  try {
    localStorage.removeItem('yt-player-quality');
  } catch (e) {}
  const player = document.getElementById('movie_player') as any;
  if (player && typeof player.setPlaybackQualityRange === 'function') {
    try {
      player.setPlaybackQualityRange('tiny', 'highres');
    } catch (e) {}
  }
}

class Background {
  constructor() {
    // MV3: listeners must be registered synchronously at startup so that
    // events which wake the service worker are not missed. Each handler
    // checks the tab's state itself.
    chrome.tabs.onUpdated.addListener(this.onTabUpdated);
    chrome.tabs.onRemoved.addListener(this.onTabRemoved);
    chrome.tabs.onReplaced.addListener(this.onTabReplaced);
    chrome.action.onClicked.addListener(this.onActionClicked);
    chrome.storage.onChanged.addListener(this.onStorageChanged);

    this.getDefaultEnabled().then((enabled) => this.refreshAllIcons(enabled));
  }

  // ---- state -------------------------------------------------------------

  getDefaultEnabled = async (): Promise<boolean> => {
    const values = await chrome.storage.local.get(DEFAULT_KEY);
    return values[DEFAULT_KEY] === true;
  };

  getTabOverride = async (tabId: number): Promise<boolean | undefined> => {
    const key = tabKey(tabId);
    const values = await chrome.storage.session.get(key);
    return values[key];
  };

  isEnabledForTab = async (tabId: number): Promise<boolean> => {
    const override = await this.getTabOverride(tabId);
    if (typeof override === 'boolean') return override;
    return this.getDefaultEnabled();
  };

  setTabEnabled = async (tabId: number, enabled: boolean) => {
    await chrome.storage.session.set({ [tabKey(tabId)]: enabled });
  };

  // ---- icons -------------------------------------------------------------

  setIcon = (enabled: boolean, tabId?: number) => {
    const path = enabled
      ? { "19": activeIcon19, "38": activeIcon38 }
      : { "19": inactiveIcon19, "38": inactiveIcon38 };
    const details: chrome.action.TabIconDetails = { path };
    if (typeof tabId === 'number') details.tabId = tabId;
    chrome.action.setIcon(details).catch(() => {
      // The tab may have closed in the meantime.
    });
  };

  // Set the global icon to the default, and give every open tab an explicit
  // icon matching its own effective state.
  refreshAllIcons = async (defaultEnabled: boolean) => {
    this.setIcon(defaultEnabled);
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue;
      const override = await this.getTabOverride(tab.id);
      this.setIcon(typeof override === 'boolean' ? override : defaultEnabled, tab.id);
    }
  };

  // ---- applying audio-only to a tab --------------------------------------

  applyAudioOnly = (tabId: number, videoId: string) => {
    console.info('Audio Only Youtube: audio-only for video', videoId, 'in tab', tabId);
    chrome.scripting
      .executeScript({ target: { tabId }, world: 'MAIN', func: capQualityInPage })
      .catch((err) => console.error('Failed to cap quality:', err));
    this.notifyContentScript(tabId, true);
  };

  // The content script may not have loaded yet on a fresh page; retry briefly.
  notifyContentScript = (tabId: number, audioOnly: boolean, attempt = 0) => {
    chrome.tabs.sendMessage(tabId, { audioOnly }).catch(() => {
      if (attempt < 6) {
        setTimeout(() => this.notifyContentScript(tabId, audioOnly, attempt + 1), 500);
      }
    });
  };

  // ---- event handlers ----------------------------------------------------

  onActionClicked = async (tab: chrome.tabs.Tab) => {
    if (typeof tab.id !== 'number') return;
    const tabId = tab.id;

    const enabled = !(await this.isEnabledForTab(tabId));
    await this.setTabEnabled(tabId, enabled);
    this.setIcon(enabled, tabId);

    if (!isYouTubeUrl(tab.url)) return;

    if (enabled) {
      // Switch the current video to audio-only without reloading the page.
      const videoId = getVideoId(tab.url);
      if (videoId) this.applyAudioOnly(tabId, videoId);
    } else {
      // Lift the quality cap and remove the overlay in place, so playback
      // continues from the same position. YouTube's player raises quality
      // again on its own, which may take a few seconds.
      chrome.scripting
        .executeScript({ target: { tabId }, world: 'MAIN', func: restoreQualityInPage })
        .catch((err) => console.error('Failed to restore quality:', err));
      this.notifyContentScript(tabId, false);
    }
  };

  onTabUpdated = async (
    tabId: number,
    changeInfo: chrome.tabs.TabChangeInfo,
    tab?: chrome.tabs.Tab
  ) => {
    // Tab-specific icons can be reset when a tab navigates; re-apply.
    if (changeInfo.status === 'loading') {
      this.setIcon(await this.isEnabledForTab(tabId), tabId);
    }

    // Act when the URL changes (including YouTube's in-page navigation) and
    // again when a page finishes loading, by which time the player exists.
    const url = changeInfo.url ?? (changeInfo.status === 'complete' ? tab?.url : undefined);
    const videoId = getVideoId(url);
    if (!videoId) return;
    if (!(await this.isEnabledForTab(tabId))) return;

    this.applyAudioOnly(tabId, videoId);
  };

  onTabRemoved = (tabId: number) => {
    chrome.storage.session.remove(tabKey(tabId));
  };

  // Prerendering/instant navigation can swap a tab's ID; carry the state over.
  onTabReplaced = async (addedTabId: number, removedTabId: number) => {
    const override = await this.getTabOverride(removedTabId);
    await chrome.storage.session.remove(tabKey(removedTabId));
    if (typeof override === 'boolean') {
      await this.setTabEnabled(addedTabId, override);
    }
    this.setIcon(await this.isEnabledForTab(addedTabId), addedTabId);
  };

  onStorageChanged = (
    changes: { [key: string]: chrome.storage.StorageChange },
    areaName: string
  ) => {
    if (areaName === 'local' && DEFAULT_KEY in changes) {
      this.refreshAllIcons(changes[DEFAULT_KEY].newValue === true);
    }
  };
}

const background = new Background();
