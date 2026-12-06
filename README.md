![alt text](https://raw.githubusercontent.com/Ashish-Bansal/audio-only-youtube/master/logo.png "Audio Only Youtube")

Audio Only Youtube (Chrome Extension)
=======================================

audio-only-youtube chrome extension hides the video on YouTube and drops the stream to YouTube's lowest quality (144p), to save bandwidth when you just want to listen to audio.

Note: video is still streamed, at the smallest size YouTube offers; this is not a pure audio-only stream.

## How to Use

1. Install the extension from the [Chrome Web Store](https://chrome.google.com/webstore/detail/audio-only-youtube/pkocpiliahoaohbolmkelakpiphnllog).
2. 📌 Pin the extension to your toolbar by opening the Extensions menu (the puzzle piece icon) and clicking the pin next to "Audio Only Youtube".
3. Navigate to any YouTube video. New tabs play video normally unless you turn on "Audio-only in new tabs" on the options page.
4. Toggle audio-only mode for the current tab by clicking the extension icon. Each tab has its own setting, and the icon shows the state of the tab you're looking at:
   - Clicking it while video is playing (**Grayscale** icon) turns the icon chromatic and switches that tab to audio-only, without reloading. Other tabs are not affected.
   - Clicking it again turns the icon grayscale and brings the video back, also without reloading; playback continues where it was. The picture may look blurry for a few seconds while YouTube raises the quality again.
5. Use the **Replay** button the extension adds to the player controls to loop the current track.
6. Choose whether new tabs start in audio-only mode with the "Audio-only in new tabs" switch on the extension's options page. Tabs you have toggled yourself keep their own setting until they are closed.

## Contribute

1. After cloning the repo, run `yarn run dev`.
2. Open Chrome, go to the **Extensions** tab, click **Load unpacked**, and select the `build/chrome-mv3-dev` directory.
3. Play a YouTube video and see the extension in action.

**Thanks to Stefan Ivic for all the icons used in the extension.**

## Extension Internals

When a tab is in audio-only mode, the background script (`background.ts`) runs a small function inside the YouTube page that asks YouTube's own player to stay at its lowest quality (`setPlaybackQualityRange("tiny", "tiny")`), re-applying it every few seconds. It then messages the content script (`contents/youtube.tsx`), which hides the video element and covers the player with the video's thumbnail. Turning a tab off lifts the quality cap and removes the overlay, without reloading.

Whether each tab is in audio-only mode is kept in `chrome.storage.session`, keyed by tab ID; tabs without their own setting follow the default from the options page.

Earlier versions fetched a true audio-only stream by decoding YouTube's stream signatures with code adapted from `@distube/ytdl-core`. That library is no longer maintained and the approach stopped working, so it was removed.

This extension is built using the [Plasmo Framework](https://docs.plasmo.com/framework), a powerful toolkit for building browser extensions.

Good luck!
