// Managed (team) configuration delivered by the server (EXT-01). Shared by
// the service worker (sync) and the content script (render). Classic script.
//
// Stored in chrome.storage.local under MANAGED_KEY, never in storage.sync:
// it is per signed-in account, can exceed sync quotas, and must not follow
// the user to other browsers. Local rules stay in storage.sync untouched.
var EnvManaged = (function () {
	var MANAGED_KEY = 'managed_state';
	/**
	 * Launch flag (go-live 13/12/2026): stored by the service worker from the
	 * Remote Config key of the same name. Until it is true, people without a
	 * connection see the community extension only: no team card, no
	 * "Connect", no help link (the site and the app behind them open at
	 * launch). A connected browser always sees its team UI.
	 */
	var LAUNCH_KEY = 'team_launch_enabled';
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
	// eslint-disable-next-line no-control-regex
	var REMINDER_CONTROL = /[\u0000-\u001f\u007f]/;
	function reminderOf(value) {
		if (!value || typeof value !== 'object' || value.enabled !== true) return null;
		var message = typeof value.message === 'string' && value.message.length <= 140 &&
			!REMINDER_CONTROL.test(value.message) ? value.message.trim() : '';
		return {enabled: true, message: message};
	}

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
							var out = {ruleId: rule.ruleId, name: rule.name, address: rule.address,
								color: rule.color.toLowerCase(), position: rule.position,
								fontSize: fontSizeOf(rule.fontSize)};
							// The person's own corner for a team ribbon (optional; an
							// invalid one is ignored, never fatal).
							if (isRibbon(rule.position) && isRibbon(rule.myPosition) &&
									rule.myPosition !== rule.position && typeof rule.myPosition === 'number') {
								out.myPosition = rule.myPosition;
							}
							// Environment reminder (REM-01, 1.4.0; optional). Only
							// {enabled: true} turns it on; a bad message is dropped,
							// never the rule.
							var reminder = reminderOf(rule.reminder);
							if (reminder) out.reminder = reminder;
							return out;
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
					var moved = isRibbon(rule.position) && isRibbon(rule.myPosition) && rule.myPosition !== rule.position;
					out.push({
						uuid: 'managed:' + org.orgId + '/' + project.projectId + '/' + rule.ruleId,
						name: rule.name,
						address: rule.address,
						color: rule.color,
						// The person's corner when they moved this ribbon.
						position: moved ? rule.myPosition : rule.position,
						teamPosition: rule.position,
						cornerOverride: moved,
						// The renderer's format: "25px", or "auto" to fit.
						fontSize: rule.fontSize ? rule.fontSize + 'px' : 'auto',
						reminder: rule.reminder || null,
						managed: {orgName: org.name, projectName: project.name,
							orgId: org.orgId, projectId: project.projectId, ruleId: rule.ruleId},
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
		__TeamStatusLastSyncFailed__: 'Last sync failed: $1.',
		__TeamReasonUpdateRequired__: 'This version of the extension can’t read your team’s rules. Update the extension',
		__TeamReasonExpired__: 'the connection ended after 90 days without use. Choose Reconnect',
		__TeamReasonAccountChanged__: 'your password or e-mail changed. Open the web app in this browser to reconnect',
		__TeamReasonNotConnected__: 'this browser was disconnected. Choose Reconnect',
		__TeamReasonUnreachable__: 'Environment Marker could not be reached. Check your internet connection'
	};

	/**
	 * Why sync failed, in the browser's language (02/12/2026): the stored
	 * lastError is English (server or network text), so the status line
	 * names the reason instead. Unknown reasons keep the raw error.
	 */
	var REASON_KEYS = {
		update_required: '__TeamReasonUpdateRequired__',
		expired: '__TeamReasonExpired__',
		account_changed: '__TeamReasonAccountChanged__',
		not_connected: '__TeamReasonNotConnected__',
		unreachable: '__TeamReasonUnreachable__'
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
		var reason = state.status === 'error' && REASON_KEYS[state.reason] ?
			t(REASON_KEYS[state.reason]) : (state.lastError || 'sync failed');
		if (state.status === 'error' && !isFresh(state, now)) {
			return {tone: 'danger', text: t('__TeamStatusUnavailable__', [reason])};
		}
		if (!isFresh(state, now)) return {tone: 'warning', text: t('__TeamStatusExpired__')};
		var count = rulesFrom(state, now).length;
		var text = count === 1 ? t('__TeamStatusActiveOne__') : t('__TeamStatusActiveMany__', [String(count)]);
		if (state.status === 'error') text += ' ' + t('__TeamStatusLastSyncFailed__', [reason]);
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

	/**
	 * Corner on my screen (decisions of 01/12/2026). The team decides what a
	 * label means: name, color, addresses, size, and ribbon or frame. Each
	 * person may move a team ribbon to another corner, because what it
	 * covers depends on their screen (Web Store support since 2017: "it
	 * blocks a drop-down"). The choice belongs to the account: the server
	 * keeps it (the web app can change it too) and sends it back as
	 * `myPosition`, so every browser of the person shows the same corner. A
	 * frame stays a frame.
	 */
	function isRibbon(position) {
		return ['1', '2', '3', '4'].indexOf(String(position)) > -1;
	}

	/**
	 * Saves the corner of one team ribbon for this account (null, or the
	 * team's own corner, puts it back). The service worker calls the server
	 * and syncs, so every open page moves the label. Resolves with the new
	 * sync state; rejects with a message to show.
	 */
	function setCorner(rule, corner, deps) {
		deps = deps || {};
		var send = deps.sendMessage || function (message) {
			return new Promise(function (resolve) {
				chrome.runtime.sendMessage(message, function (reply) {
					var error = chrome.runtime.lastError;
					resolve(error ? {ok: false, message: error.message} : reply);
				});
			});
		};
		var team = rule && rule.managed;
		var teamPosition = rule && rule.teamPosition !== undefined ? rule.teamPosition : rule && rule.position;
		if (!team || !team.ruleId || !isRibbon(teamPosition) || (corner !== null && !isRibbon(corner))) {
			return Promise.reject(new Error('Only a ribbon can move to another corner.'));
		}
		var value = corner === null || String(corner) === String(teamPosition) ? null : Number(corner);
		return Promise.resolve(send({action: 'setTeamCorner', orgId: team.orgId, projectId: team.projectId,
			ruleId: team.ruleId, corner: value})).then(function (reply) {
			if (!reply || reply.ok !== true) throw new Error((reply && reply.message) || 'Could not save.');
			return reply.state;
		});
	}

	/** Team offer and help links show once launched, or for a connected browser. */
	function teamUiVisible(launched, connected) {
		return launched === true || !!connected;
	}

	/**
	 * Firefox choice for Remote Config (07/12/2026). Firebase receives
	 * technical data only (an installation id and request details), which
	 * Mozilla's add-on policy allows as opt-out: on by default, with a clear
	 * way to turn it off. Two switches turn it off: false stored under this
	 * key (the Options page), or, on Firefox 140+, "technical and interaction
	 * data" unchecked in the browser's own dialog (data_collection_permissions
	 * in manifest_firefox.json). Chromium and Safari builds do not ask.
	 */
	var REMOTE_CONSENT_KEY = 'remote_config_consent';
	var DATA_COLLECTION = 'technicalAndInteraction';

	/** True for the Firefox build (its manifest carries gecko settings). */
	function needsRemoteConsent(manifest) {
		var settings = manifest && manifest.browser_specific_settings;
		return !!(settings && settings.gecko);
	}

	/**
	 * Whether the browser handles data collection consent itself (Firefox
	 * 140+ lists `data_collection` in permissions.getAll).
	 */
	function hasBuiltInConsent(all) {
		return !!(all && Array.isArray(all.data_collection));
	}

	/**
	 * Go-live (13/12/2026 09:00 JST). A Firefox browser whose person turned
	 * Firebase off cannot read the launch flag, so it opens the team offer
	 * from this moment: the account connection must stay reachable without
	 * Remote Config. Outages and builds without Firebase still keep the
	 * offer closed. If the launch moves, this date moves with it.
	 */
	var LAUNCH_FALLBACK_AT = Date.UTC(2026, 11, 13, 0, 0, 0);

	function launchedWithoutRemoteConfig(now) {
		return now >= LAUNCH_FALLBACK_AT;
	}

	/** Remote Config may run: not turned off here, nor in the browser's dialog. */
	function remoteAllowed(stored, all) {
		if (stored === false) return false;
		return !hasBuiltInConsent(all) || all.data_collection.indexOf(DATA_COLLECTION) > -1;
	}

	// A successful read with no preference uses the product default. An API
	// failure gives no evidence of consent, even if it supplies an empty object.
	function readRemoteConsent() {
		var local = new Promise(function(resolve, reject) {
			chrome.storage.local.get(REMOTE_CONSENT_KEY, function(data) {
				if (chrome.runtime.lastError || !data) return reject(new Error('Cannot read the local Firebase preference.'));
				resolve(data[REMOTE_CONSENT_KEY]);
			});
		});
		var permissions = new Promise(function(resolve, reject) {
			var api = chrome.permissions;
			if (!api || !api.getAll) return resolve({}); // no browser switch on older builds
			api.getAll(function(all) {
				if (chrome.runtime.lastError || !all) return reject(new Error('Cannot read the browser permissions.'));
				resolve(all);
			});
		});
		return Promise.all([local, permissions]).then(function(values) {
			return {allowed: remoteAllowed(values[0], values[1]), builtIn: hasBuiltInConsent(values[1])};
		});
	}

	return {
		LAUNCH_KEY: LAUNCH_KEY,
		REMOTE_CONSENT_KEY: REMOTE_CONSENT_KEY,
		DATA_COLLECTION: DATA_COLLECTION,
		LAUNCH_FALLBACK_AT: LAUNCH_FALLBACK_AT,
		launchedWithoutRemoteConfig: launchedWithoutRemoteConfig,
		needsRemoteConsent: needsRemoteConsent,
		readRemoteConsent: readRemoteConsent,
		teamUiVisible: teamUiVisible,
		isRibbon: isRibbon,
		setCorner: setCorner,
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
