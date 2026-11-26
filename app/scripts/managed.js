// Managed (team) configuration delivered by the server (EXT-01). Shared by
// the service worker (sync) and the content script (render). Classic script.
//
// Stored in chrome.storage.local under MANAGED_KEY, never in storage.sync:
// it is per signed-in account, can exceed sync quotas, and must not follow
// the user to other browsers. Local rules stay in storage.sync untouched.
var EnvManaged = (function () {
	var MANAGED_KEY = 'managed_state';
	var SUPPORTED_SCHEMA = 1;
	/**
	 * How long the last team rules keep showing when the server cannot be
	 * reached (offline, outage, a sleeping laptop whose alarms did not run).
	 * Decided 26/11/2026: a label that vanishes during an outage is exactly
	 * the production mistake this product prevents. Revocation still applies
	 * at the first answer from the server: a 200 replaces the rules, a 401
	 * or 403 removes them.
	 */
	var OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
	/** Refusals the web app repairs by itself once the person signs in. */
	var HEALABLE = ['expired', 'account_changed'];
	var EMAIL = /^[^\s@\u0000-\u001f\u007f]+@[^\s@\u0000-\u001f\u007f]+$/;
	// Same marker contract as the web app (functions/src/domain/markerStyle):
	// "rrggbb" or "rrggbbaa", corners 1-4 or 5 for a frame, font size in
	// px from the options page's list, or null to fit the ribbon.
	var MARKER_COLOR = /^[0-9a-f]{6}([0-9a-f]{2})?$/i;
	var POSITIONS = [1, 2, 3, 4, 5];
	function fontSizeOf(value) {
		return typeof value === 'number' && value >= 5 && value <= 60 && value % 5 === 0 ? value : null;
	}

	function fail(code, message) {
		var error = new Error(message);
		error.code = code;
		return error;
	}

	function isString(v, max) { return typeof v === 'string' && v.length > 0 && v.length <= max; }

	/**
	 * Validates a getEffectiveConfig response before anything is stored.
	 * Unknown schema versions are reported, not guessed (EXT-01).
	 */
	function validatePayload(payload, expectedUid) {
		if (!payload || typeof payload !== 'object') throw fail('invalid_payload', 'Empty configuration.');
		if (payload.schemaVersion !== SUPPORTED_SCHEMA) {
			throw fail('unsupported_schema', 'This version of the extension cannot read the team configuration. Update the extension.');
		}
		if (expectedUid && payload.uid !== expectedUid) throw fail('wrong_account', 'Configuration belongs to another account.');
		if (!isString(payload.configVersion, 64) || typeof payload.generatedAt !== 'number' ||
				typeof payload.expiresAt !== 'number' || payload.expiresAt <= payload.generatedAt ||
				!Array.isArray(payload.organizations)) {
			throw fail('invalid_payload', 'Malformed configuration.');
		}
		var organizations = payload.organizations.map(function (org) {
			if (!org || !isString(org.orgId, 200) || !Array.isArray(org.projects)) throw fail('invalid_payload', 'Malformed organization.');
			return {
				orgId: org.orgId,
				name: isString(org.name, 200) ? org.name : org.orgId,
				projects: org.projects.map(function (project) {
					if (!project || !isString(project.projectId, 200) || !Array.isArray(project.rules)) throw fail('invalid_payload', 'Malformed project.');
					return {
						projectId: project.projectId,
						name: isString(project.name, 200) ? project.name : project.projectId,
						// Invalid rules are dropped, not fatal: one bad rule must
						// not remove every other marker.
						rules: project.rules.filter(function (rule) {
							return rule && isString(rule.ruleId, 200) && isString(rule.name, 50) &&
								isString(rule.address, 500) && typeof rule.color === 'string' &&
								MARKER_COLOR.test(rule.color) && POSITIONS.indexOf(rule.position) > -1;
						}).map(function (rule) {
							// An unknown size fits the ribbon; it never drops the rule.
							return {ruleId: rule.ruleId, name: rule.name, address: rule.address,
								color: rule.color.toLowerCase(), position: rule.position,
								fontSize: fontSizeOf(rule.fontSize)};
						}),
					};
				}),
			};
		});
		// Display only: which account this browser is connected to. Optional
		// (older servers omit it) and never trusted for anything else.
		var email = payload.account && payload.account.email;
		return {
			schemaVersion: payload.schemaVersion,
			configVersion: payload.configVersion,
			generatedAt: payload.generatedAt,
			expiresAt: payload.expiresAt,
			uid: payload.uid,
			account: {email: isString(email, 254) && EMAIL.test(email) ? email : null},
			organizations: organizations,
		};
	}

	/**
	 * True while the cached configuration may still be applied: until the
	 * server's own expiry, or for OFFLINE_GRACE_MS after the last successful
	 * sync (local clock, so server clock skew does not matter).
	 */
	function isFresh(state, now) {
		if (!state || !state.config || typeof state.config.expiresAt !== 'number') return false;
		var lastGood = typeof state.syncedAt === 'number' ? state.syncedAt + OFFLINE_GRACE_MS : 0;
		return now < Math.max(state.config.expiresAt, lastGood);
	}

	/** The server refused this browser for a reason signing in again repairs. */
	function needsReconnect(state) {
		return !!(state && state.status === 'error' && HEALABLE.indexOf(state.reason) > -1);
	}

	/**
	 * Rules ready for EnvMatcher.compile, in server order. Missing or
	 * expired configuration yields none: a revoked member loses the rules at
	 * the first server answer, and nobody keeps them for more than
	 * OFFLINE_GRACE_MS without one (EXT-01).
	 */
	function rulesFrom(state, now) {
		if (!isFresh(state, now)) return [];
		var out = [];
		state.config.organizations.forEach(function (org) {
			org.projects.forEach(function (project) {
				project.rules.forEach(function (rule) {
					out.push({
						uuid: 'managed:' + org.orgId + '/' + project.projectId + '/' + rule.ruleId,
						name: rule.name,
						address: rule.address,
						color: rule.color,
						position: rule.position,
						// The renderer's format: "25px", or "auto" to fit.
						fontSize: rule.fontSize ? rule.fontSize + 'px' : 'auto',
						managed: {orgName: org.name, projectName: project.name},
					});
				});
			});
		});
		return out;
	}

	/** One-line status for the popup/options (EXT-01: explicit UX). */
	var DEFAULT_TEXT = {
		__TeamStatusNotConnected__: 'Not connected to a team.',
		__TeamStatusUnavailable__: 'Team rules are unavailable: $1.',
		__TeamStatusExpired__: 'Team rules expired. Waiting for the next sync.',
		__TeamStatusActiveOne__: '1 team rule active.',
		__TeamStatusActiveMany__: '$1 team rules active.',
		__TeamStatusLastSyncFailed__: 'Last sync failed: $1.'
	};

	function englishText(key, subs) {
		return (DEFAULT_TEXT[key] || '').replace('$1', subs && subs[0] !== undefined ? subs[0] : '');
	}

	/**
	 * Human status of the team connection. `translate(key, subs)` is
	 * chrome.i18n.getMessage on extension pages; English is the fallback.
	 */
	function describe(state, now, translate) {
		var t = function(key, subs) {
			return (translate && translate(key, subs)) || englishText(key, subs);
		};
		if (!state || state.status === 'signed_out') return {tone: 'muted', text: t('__TeamStatusNotConnected__')};
		if (state.status === 'error' && !isFresh(state, now)) {
			return {tone: 'danger', text: t('__TeamStatusUnavailable__', [state.lastError || 'sync failed'])};
		}
		if (!isFresh(state, now)) return {tone: 'warning', text: t('__TeamStatusExpired__')};
		var count = rulesFrom(state, now).length;
		var text = count === 1 ? t('__TeamStatusActiveOne__') : t('__TeamStatusActiveMany__', [String(count)]);
		if (state.status === 'error') text += ' ' + t('__TeamStatusLastSyncFailed__', [state.lastError || 'unknown error']);
		return {tone: state.status === 'error' ? 'warning' : 'ok', text: text};
	}

	var SESSION_KEY = 'connection';
	var REVOKE_TIMEOUT_MS = 5000;

	function signedOut() {
		return {status: 'signed_out', uid: null, config: null, syncedAt: null, lastError: null};
	}

	/**
	 * Revokes one session token on the server. Best effort and bounded: a
	 * slow or unreachable server never keeps anyone connected, the server
	 * session then expires on its own.
	 */
	function revokeSession(token, deps) {
		deps = deps || {};
		var doFetch = deps.fetch || function(url, init) { return fetch(url, init); };
		var controller = typeof AbortController === 'function' ? new AbortController() : null;
		var timer = setTimeout(function() { if (controller) controller.abort(); }, deps.timeoutMs || REVOKE_TIMEOUT_MS);
		var request = Promise.resolve().then(function() {
			return doFetch(deps.apiBase + '/extensionApi/disconnect', {
				method: 'POST', headers: {'Authorization': 'Bearer ' + token},
				signal: controller ? controller.signal : undefined
			});
		});
		var timeout = new Promise(function(resolve) { setTimeout(resolve, (deps.timeoutMs || REVOKE_TIMEOUT_MS) + 50); });
		return Promise.race([request, timeout]).then(function() {}, function() {})
			.then(function() { clearTimeout(timer); });
	}

	/**
	 * Disconnects this browser without the service worker: used by the
	 * extension's own pages when the worker does not answer, so unlinking
	 * never depends on it. Same effect as the worker's disconnect.
	 */
	function disconnectHere(deps) {
		deps = deps || {};
		var storage = deps.storage || chrome.storage.local;
		var apiBase = deps.apiBase || (typeof ENVMARKER_ENV !== 'undefined' && ENVMARKER_ENV.apiBase);
		return new Promise(function(resolve) {
			storage.get(SESSION_KEY, function(data) { resolve(data && data[SESSION_KEY]); });
		}).then(function(session) {
			if (session && typeof session.token === 'string' && apiBase) {
				return revokeSession(session.token, {fetch: deps.fetch, apiBase: apiBase, timeoutMs: deps.timeoutMs});
			}
		}).then(function() {
			var state = signedOut();
			var item = {};
			item[SESSION_KEY] = null;
			item[MANAGED_KEY] = state;
			return new Promise(function(resolve, reject) {
				storage.set(item, function() {
					var error = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError;
					if (error) reject(new Error(error.message)); else resolve(state);
				});
			});
		});
	}

	return {
		SESSION_KEY: SESSION_KEY,
		signedOut: signedOut,
		revokeSession: revokeSession,
		disconnectHere: disconnectHere,
		MANAGED_KEY: MANAGED_KEY,
		SUPPORTED_SCHEMA: SUPPORTED_SCHEMA,
		OFFLINE_GRACE_MS: OFFLINE_GRACE_MS,
		needsReconnect: needsReconnect,
		validatePayload: validatePayload,
		isFresh: isFresh,
		rulesFrom: rulesFrom,
		describe: describe,
	};
})();
