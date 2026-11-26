// Connection bridge (EXT-01). Runs as a content script everywhere but does
// nothing outside the Environment Marker web app of this build's
// environment. On the app it:
//  - announces the installed extension (so the page can say "detected");
//  - forwards a connect request from the page to the service worker;
//  - answers whether this browser is connected (account and session id);
//  - refuses to connect from a private window (see background.js);
//  - disconnects this browser when the person signs out with that option.
// Only messages from this same window and origin are accepted; the token
// is handed to the service worker and never stored in the page.
(function () {
	if (typeof envmarkerIsAppOrigin !== 'function' || !envmarkerIsAppOrigin(window.location.origin)) return;

	var APP = 'environment-marker-app';
	var EXT = 'environment-marker-extension';
	var version = chrome.runtime.getManifest ? chrome.runtime.getManifest().version : '';
	// Chrome, Edge, Firefox and Safari expose this to content scripts. The
	// service worker checks the sender tab too, so either one is enough.
	var privateWindow = !!(chrome.extension && chrome.extension.inIncognitoContext);
	var PRIVATE_WINDOW_MESSAGE = 'Connect from a normal window. Team labels also show in private windows when the extension is allowed there.';

	function reply(message) {
		message.source = EXT;
		window.postMessage(message, window.location.origin);
	}

	document.documentElement.setAttribute('data-envmarker-extension', version);
	reply({type: 'ready', version: version, privateWindow: privateWindow});

	window.addEventListener('message', function (event) {
		if (event.source !== window || event.origin !== window.location.origin) return;
		var data = event.data;
		if (!data || data.source !== APP) return;
		if (data.type === 'ping') { reply({type: 'ready', version: version, privateWindow: privateWindow}); return; }
		if (data.type === 'status') {
			// Lets the app mark "This browser"; never includes the token.
			chrome.runtime.sendMessage({action: 'connectionStatus'}, function (response) {
				var ok = !chrome.runtime.lastError && response && response.ok;
				reply({
					type: 'status',
					connected: !!(ok && response.connected),
					uid: ok ? response.uid : null,
					sessionId: ok ? response.sessionId : null,
					email: ok && typeof response.email === 'string' ? response.email : null,
					privateWindow: privateWindow || !!(ok && response.privateWindow),
					needsReconnect: !!(ok && response.connected && response.needsReconnect)
				});
			});
			return;
		}
		if (data.type === 'disconnect') {
			if (privateWindow) {
				reply({type: 'disconnect-result', ok: false, status: 'private_window', message: PRIVATE_WINDOW_MESSAGE});
				return;
			}
			chrome.runtime.sendMessage({action: 'disconnectExtension'}, function (response) {
				var failed = chrome.runtime.lastError || !response || !response.ok;
				reply({type: 'disconnect-result', ok: !failed,
					message: failed ? ((response && response.message) || 'The extension did not respond.') : null});
			});
			return;
		}
		if (data.type !== 'connect') return;
		if (privateWindow) {
			reply({type: 'connect-result', ok: false, status: 'private_window', message: PRIVATE_WINDOW_MESSAGE});
			return;
		}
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
