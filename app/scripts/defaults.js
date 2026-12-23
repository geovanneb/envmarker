// First-run settings shared by every part of the extension (background,
// content script, popup and options). Classic script: one global function.

/**
 * A fresh copy of the default local state (the published example rule).
 * The example points at example.com (13/12/2026): with environmentmarker.io
 * it matched, as plain text, our own site, web app, help and status page,
 * so every new install saw an EXAMPLE ribbon over them until the person
 * deleted it.
 */
function envmarkerDefaultState() {
	return {
		last_update: new Date().getTime(),
		env_settings: [{
			uuid: '0ac126c8-9aff-452b-b76c-941104854128',
			name: 'EXAMPLE',
			address: 'example.com',
			color: 'rgba(0, 85, 188, 1)',
			position: 1
		}],
		hosted_file: '',
		auto_import: 0
	};
}

/**
 * chrome.storage writes that also work around a Safari bug (24/12/2026).
 * Before a write, WebKit counts the stored data in characters but takes the
 * old value away in bytes. When the old value has an accent, an emoji or any
 * other non-ASCII character and the new one is shorter, the result goes below
 * zero and Safari refuses with "Exceeded storage quota". Deleting the message
 * "Atenção, produção!" or the rule "PRODUÇÃO" failed, every time.
 *
 * After such a refusal, plain-text ballast keys make the count large enough,
 * the same write runs again, and the ballast goes away. The stored value is
 * never emptied or replaced by something partial. Other browsers never get
 * here: they report the error as before.
 */
var EnvStorage = (function () {
	var BALLAST_PREFIX = 'envmarker_ballast_';
	var BALLAST_CHUNK = 4000; // each key stays under the 8 KB limit of a sync item
	var ballastRuns = 0;

	function lastError() {
		var error = chrome.runtime && chrome.runtime.lastError;
		return error ? new Error(error.message || String(error)) : null;
	}

	function isSafari() {
		try {
			return /^(safari-web|webkit)-extension:/.test(chrome.runtime.getURL(''));
		} catch (e) {
			return false;
		}
	}

	/** Keys with ASCII text at least as long as the stored value, or null when the bug does not apply. */
	function ballastFor(stored) {
		var text = JSON.stringify(stored || {});
		// eslint-disable-next-line no-control-regex
		if (!/[^\u0000-\u007f]/.test(text)) return null;
		var ballast = {};
		var run = Date.now() + '_' + (++ballastRuns) + '_';
		for (var left = text.length, i = 0; left > 0; left -= BALLAST_CHUNK, i++) {
			ballast[BALLAST_PREFIX + run + i] = 'x'.repeat(Math.min(left, BALLAST_CHUNK));
		}
		return ballast;
	}

	/** area.set(item) that calls back with an Error when the browser refused it. */
	function set(area, item, callback) {
		var done = function (error) { if (callback) callback(error || undefined); };
		area.set(item, function () {
			var refused = lastError();
			if (!refused || !/quota/i.test(refused.message) || !isSafari()) { done(refused); return; }
			area.get(Object.keys(item), function (stored) {
				var ballast = lastError() ? null : ballastFor(stored);
				if (!ballast) { done(refused); return; }
				area.set(ballast, function () {
					if (lastError()) { done(refused); return; }
					area.set(item, function () {
						var error = lastError();
						area.remove(Object.keys(ballast), function () {
							lastError(); // a leftover ballast key is harmless
							done(error);
						});
					});
				});
			});
		});
	}

	return {set: set};
})();

/**
 * Where the local rules live (issues #32 and #15). chrome.storage.sync keeps
 * them in sync across the person's browsers, but Chrome caps each sync item
 * at 8 KB (QUOTA_BYTES_PER_ITEM), so a long list (a few hundred rules)
 * failed to save with "kQuotaBytesPerItem quota exceeded". A list that does
 * not fit is kept in chrome.storage.local instead, and sync keeps a small
 * marker ({stored_locally: true}) so every reader looks there. When the list
 * fits again it goes back to sync. Reads and writes always go through here.
 */
var EnvState = (function () {
	var KEY = 'current_state';
	// Chrome counts the key plus the JSON value; leave room for rounding.
	var SYNC_ITEM_LIMIT = 8192 - 256;

	function utf8Length(text) {
		if (typeof TextEncoder === 'function') return new TextEncoder().encode(text).length;
		return encodeURIComponent(text).replace(/%[0-9A-F]{2}/gi, '_').length;
	}

	function fitsInSync(state) {
		return utf8Length(KEY + JSON.stringify(state)) <= SYNC_ITEM_LIMIT;
	}

	/** Calls back with the stored state, or `fallback` when there is none. */
	function read(fallback, callback) {
		var get = {};
		get[KEY] = fallback;
		chrome.storage.sync.get(get, function (data) {
			var state = (data && data[KEY]) || fallback;
			if (!state || !state.stored_locally || !chrome.storage.local) {
				callback(state);
				return;
			}
			chrome.storage.local.get(get, function (local) {
				callback((local && local[KEY]) || fallback);
			});
		});
	}

	/** Saves the state; calls back with an Error when Chrome refused it. */
	function write(state, callback) {
		var done = function (error) { if (callback) callback(error || undefined); };
		var item = {};
		if (fitsInSync(state) || !chrome.storage.local) {
			item[KEY] = state;
			EnvStorage.set(chrome.storage.sync, item, function (error) {
				if (error || !chrome.storage.local || !chrome.storage.local.remove) { done(error); return; }
				chrome.storage.local.remove(KEY, function () { done(null); });
			});
			return;
		}
		item[KEY] = state;
		EnvStorage.set(chrome.storage.local, item, function (error) {
			if (error) { done(error); return; }
			// The marker changes on every save, so listeners on sync still fire.
			var marker = {};
			marker[KEY] = {
				stored_locally: true,
				last_update: state.last_update || new Date().getTime(),
				hosted_file: state.hosted_file || '',
				auto_import: state.auto_import || 0,
			};
			EnvStorage.set(chrome.storage.sync, marker, done);
		});
	}

	return {read: read, write: write, fitsInSync: fitsInSync, SYNC_ITEM_LIMIT: SYNC_ITEM_LIMIT};
})();
