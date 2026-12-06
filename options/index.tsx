import { useEffect, useState } from "react"
import './options.css'

const DEFAULT_KEY = 'audio_only_by_default'

function OptionsPage() {
	const [showThumbnail, setShowThumbnail] = useState(false)
	const [defaultAudioOnly, setDefaultAudioOnly] = useState(false)

	useEffect(() => {
		chrome.storage.sync.get(
		  {
			showThumbnail: true,
		  },
		  function(items) {
			setShowThumbnail(items.showThumbnail);
		  }
		);
		chrome.storage.local.get(DEFAULT_KEY, function(items) {
			setDefaultAudioOnly(items[DEFAULT_KEY] === true);
		});
	}, [])


	function saveOptions(showThumbnail: boolean) {
		chrome.storage.sync.set({
			showThumbnail: showThumbnail,
		});
		setShowThumbnail(showThumbnail);
	}

	function saveDefaultAudioOnly(enabled: boolean) {
		chrome.storage.local.set({ [DEFAULT_KEY]: enabled });
		setDefaultAudioOnly(enabled);
	}

	return (
		<div className="options-container">
			<h2 className="options-title">Options</h2>
			<div className="show-thumbnail-switch-container">
				<div>Show thumbnail while video plays:</div>
				<label className="show-thumbnail-switch">
					<input
						type="checkbox"
						id="show-thumbnail"
						checked={showThumbnail}
						onChange={(e) => saveOptions(e.target.checked)}
					/>
					<span className="show-thumbnail-slider show-thumbnail-slider--round"></span>
				</label>
			</div>
			<div className="show-thumbnail-switch-container">
				<div>Audio-only in new tabs:</div>
				<label className="show-thumbnail-switch">
					<input
						type="checkbox"
						id="default-audio-only"
						checked={defaultAudioOnly}
						onChange={(e) => saveDefaultAudioOnly(e.target.checked)}
					/>
					<span className="show-thumbnail-slider show-thumbnail-slider--round"></span>
				</label>
			</div>
			<p className="options-note">
				The default applies to every tab you haven't toggled yourself.
				Clicking the toolbar icon switches audio-only mode for that tab only.
			</p>
		</div>
	)
}


export default OptionsPage
