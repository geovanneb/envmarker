// Connection bridge (EXT-01). Runs as a content script everywhere but does
// nothing outside the Environment Marker web app of this build's
// environment. On the app it:
//  - announces the installed extension (so the page can say "detected");
//  - forwards a connect request from the page to the service worker;
//  - answers whether this browser is connected (account and session id).
// Only messages from this same window and origin are accepted; the token
// is handed to the service worker and never stored in the page.
(function () {
	if (typeof envmarkerIsAppOrigin !== 'function' || !envmarkerIsAppOrigin(window.location.origin)) return;

	var APP = 'environment-marker-app';
	var EXT = 'environment-marker-extension';
	var version = chrome.runtime.getManifest ? chrome.runtime.getManifest().version : '';

	function reply(message) {
		message.source = EXT;
		window.postMessage(message, window.location.origin);
	}

	document.documentElement.setAttribute('data-envmarker-extension', version);
	reply({type: 'ready', version: version});

	window.addEventListener('message', function (event) {
		if (event.source !== window || event.origin !== window.location.origin) return;
		var data = event.data;
		if (!data || data.source !== APP) return;
		if (data.type === 'ping') { reply({type: 'ready', version: version}); return; }
		if (data.type === 'status') {
			// Lets the app mark "This browser"; never includes the token.
			chrome.runtime.sendMessage({action: 'connectionStatus'}, function (response) {
				var ok = !chrome.runtime.lastError && response && response.ok;
				reply({
					type: 'status',
					connected: !!(ok && response.connected),
					uid: ok ? response.uid : null,
					sessionId: ok ? response.sessionId : null
				});
			});
			return;
		}
		if (data.type !== 'connect') return;
		chrome.runtime.sendMessage({
			action: 'connectExtension',
			token: data.token,
			uid: data.uid,
			expiresAt: data.expiresAt
		}, function (response) {
			var failed = chrome.runtime.lastError || !response || !response.ok;
			reply({
				type: 'connect-result',
				ok: !failed,
				status: response && response.status,
				message: failed ? ((response && response.message) || 'The extension did not respond.') : null
			});
		});
	});
})();
