import ytdl from './ytdl'

import activeIcon19 from "data-base64:./assets/active-19.png"
import activeIcon38 from "data-base64:./assets/active-38.png"
import inactiveIcon19 from "data-base64:./assets/inactive-19.png"
import inactiveIcon38 from "data-base64:./assets/inactive-38.png"

/*
 * Per-tab audio-only state.
 *
 * - The default for tabs the user hasn't toggled comes from
 *   `audio_only_youtube_disabled` in chrome.storage.local (the same key
 *   older versions used as a global switch, so existing preferences carry
 *   over). It can be changed on the options page.
 * - Clicking the toolbar icon stores an override for that tab only, in
 *   chrome.storage.session (one key per tab). Session storage outlives the
 *   MV3 service worker being stopped while idle and is cleared when the
 *   browser closes, which matches the lifetime of tab IDs.
 * - The toolbar icon is set per tab, so each tab shows its own state.
 */

const DEFAULT_DISABLED_KEY = 'audio_only_youtube_disabled';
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

class Background {
  constructor() {
    // MV3: listeners must be registered synchronously at startup so that
    // events which wake the service worker are not missed. Each handler
    // checks the tab's state itself instead of listeners being added/removed.
    chrome.tabs.onUpdated.addListener(this.onTabUpdated);
    chrome.tabs.onRemoved.addListener(this.onTabRemoved);
    chrome.tabs.onReplaced.addListener(this.onTabReplaced);
    chrome.action.onClicked.addListener(this.onActionClicked);
    chrome.storage.onChanged.addListener(this.onStorageChanged);

    this.getDefaultEnabled().then((enabled) => this.refreshAllIcons(enabled));
  }

  // ---- state -------------------------------------------------------------

  getDefaultEnabled = async (): Promise<boolean> => {
    const values = await chrome.storage.local.get(DEFAULT_DISABLED_KEY);
    const disabled = values[DEFAULT_DISABLED_KEY];
    if (typeof disabled === 'undefined') {
      await chrome.storage.local.set({ [DEFAULT_DISABLED_KEY]: false });
      return true;
    }
    return !disabled;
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
      this.applyAudioOnly(tabId, tab.url!);
    } else {
      // Getting the video stream back needs a fresh page load.
      chrome.tabs.reload(tabId);
    }
  };

  onTabUpdated = async (tabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
    // Tab-specific icons can be reset when a tab navigates; re-apply.
    if (changeInfo.status === 'loading') {
      this.setIcon(await this.isEnabledForTab(tabId), tabId);
    }

    if (!changeInfo.url || !isYouTubeUrl(changeInfo.url)) return;
    if (!(await this.isEnabledForTab(tabId))) return;

    this.applyAudioOnly(tabId, changeInfo.url);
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
    if (areaName === 'local' && DEFAULT_DISABLED_KEY in changes) {
      this.refreshAllIcons(!changes[DEFAULT_DISABLED_KEY].newValue);
    }
  };

  // ---- audio-only --------------------------------------------------------

  applyAudioOnly = async (tabId: number, url: string) => {
    const videoId = new URL(url).searchParams.get('v');
    if (!videoId) return;
    console.info('Fetching audio only for video ID', videoId);

    try {
      const info = await ytdl.getInfo(videoId, {});
      const typedInfo = info as {videoDetails: {isLive: boolean}, formats: [{url: string; container: string; hasAudio: boolean; hasVideo: boolean; isLive: boolean}]}
      if (!typedInfo) {
        console.error('No video info found');
        return;
      }
      if (typedInfo.videoDetails.isLive) {
        console.info('Video is live, skipping');
        return;
      }
      console.info('Video Info for', videoId, info);

      for (const item of typedInfo.formats) {
        if (item.hasAudio && !item.hasVideo) {
          try {
            const response = await fetch(item.url, {method: 'HEAD'});
            if (response.ok) {
              // The user may have switched this tab off while we were fetching.
              if (!(await this.isEnabledForTab(tabId))) return;
              console.info('Audio only format found for video', videoId, item.url);
              chrome.tabs.sendMessage(tabId, {
                url: item.url,
              }).catch(() => {
                // No content script in this tab (yet).
              });
              return;
            }
          } catch (err) {
            continue;
          }
        }
      }

      console.error('No audio only format found');
    } catch (err) {
      console.error('Error getting video info:', err);
    }
  };
}

const background = new Background();
