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

	// After the extension is reloaded or updated, this script stays in open
	// app tabs, orphaned: chrome.runtime.sendMessage throws "Extension context
	// invalidated" (logged against this file) and the page waited for an
	// answer that never came. Orphaned, it tells a connect or disconnect to
	// reload the page and otherwise stays silent, like a missing extension.
	var orphaned = false;

	function orphan() {
		orphaned = true;
		window.removeEventListener('message', onMessage);
		document.documentElement.removeAttribute('data-envmarker-extension');
	}

	/** Sends to the service worker; false when this script is orphaned. */
	function send(message, callback) {
		if (orphaned) return false;
		try {
			if (!chrome.runtime || !chrome.runtime.id) { orphan(); return false; }
			chrome.runtime.sendMessage(message, callback);
			return true;
		} catch (e) {
			orphan();
			return false;
		}
	}

	var RELOADED = 'extension_reloaded';
	// Shown as is by app versions that do not know the status yet.
	var RELOADED_MESSAGE = 'The extension was updated or reloaded. Reload this page and try again.';

	document.documentElement.setAttribute('data-envmarker-extension', version);
	reply({type: 'ready', version: version, privateWindow: privateWindow});

	function onMessage(event) {
		if (event.source !== window || event.origin !== window.location.origin) return;
		var data = event.data;
		if (!data || data.source !== APP) return;
		if (data.type === 'ping') {
			if (!chrome.runtime || !chrome.runtime.id) { orphan(); return; }
			reply({type: 'ready', version: version, privateWindow: privateWindow});
			return;
		}
		if (data.type === 'status') {
			if (privateWindow) {
				reply({type: 'status', connected: false, uid: null, sessionId: null, email: null,
					privateWindow: true, needsReconnect: false});
				return;
			}
			// Lets the app mark "This browser"; never includes the token.
			send({action: 'connectionStatus'}, function (response) {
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
			if (!send({action: 'disconnectExtension'}, function (response) {
				var failed = chrome.runtime.lastError || !response || !response.ok;
				reply({type: 'disconnect-result', ok: !failed,
					message: failed ? ((response && response.message) || 'The extension did not respond.') : null});
			})) reply({type: 'disconnect-result', ok: false, status: RELOADED, message: RELOADED_MESSAGE});
			return;
		}
		if (data.type !== 'connect') return;
		if (privateWindow) {
			reply({type: 'connect-result', ok: false, status: 'private_window', message: PRIVATE_WINDOW_MESSAGE});
			return;
		}
		if (!send({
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
		})) reply({type: 'connect-result', ok: false, status: RELOADED, message: RELOADED_MESSAGE});
	}

	window.addEventListener('message', onMessage);
})();
