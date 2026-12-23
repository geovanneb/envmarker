// background.js

// Helper: load a script dynamically; returns a Promise.
function loadScript(src) {
	return new Promise((resolve, reject) => {
	  const s = document.createElement("script");
	  s.src = src;
	  s.onload = resolve;
	  s.onerror = reject;
	  document.head.appendChild(s);
	});
  }
  
// The Firefox manifest loads these scripts in order before this page runs.
if (typeof importScripts === 'function') {
  importScripts("scripts/defaults.js", "scripts/util.js", "scripts/env.js", "scripts/matcher.js", "scripts/managed.js", "scripts/whatsnew.js");
}

  var ENV_SETTINGS = [];
  var HOSTED_FILE = "";
  var AUTO_IMPORT = 0;
  
  // Import file hosted on the Internet
  function _requestFile() {
	if (AUTO_IMPORT && _validateURL(HOSTED_FILE)) {
	  fetch(HOSTED_FILE)
		.then(res => { if (!res.ok) throw new Error('Download failed.'); return res.json(); })
		.then((out) => {
		  _mergeSettings(out, ENV_SETTINGS, HOSTED_FILE, AUTO_IMPORT, function(){});
		})
		.catch(err => {         
		  console.log('Environment Marker: Something went wrong when trying to retrieve the file from the URL.');        
		});
	}
  }
  
  function _importHostedFile() {
	EnvState.read(envmarkerDefaultState(), function(state) {
	  ENV_SETTINGS = state.env_settings;
	  HOSTED_FILE = state.hosted_file;
	  AUTO_IMPORT = state.auto_import;
	  _requestFile();
	});
  }
  

// ---------------------------------------------------------------------------
// Team rules (EXT-01): signed-in sync of the effective configuration.
// ---------------------------------------------------------------------------

var MANAGED_SYNC_ALARM = 'managed_sync';
var MANAGED_SYNC_MINUTES = 5;
var SESSION_KEY = EnvManaged.SESSION_KEY;

function _localGet(key) {
	return new Promise(function(resolve) {
		chrome.storage.local.get(key, function(data) { resolve(data ? data[key] : undefined); });
	});
}

function _localSet(key, value) {
	return new Promise(function(resolve) {
		var item = {};
		item[key] = value;
		EnvStorage.set(chrome.storage.local, item, function() { resolve(); });
	});
}

/**
 * The connected session, or null. Written by connectExtension below with
 * the opaque token the web app created for this browser (EXT-01).
 */
function _getSession(now) {
	return _localGet(SESSION_KEY).then(function(session) {
		if (!session || typeof session.uid !== 'string' || typeof session.token !== 'string') return null;
		if (typeof session.expiresAt === 'number' && session.expiresAt <= now) {
			return {uid: session.uid, expired: true};
		}
		return session;
	});
}

/**
 * Fetches and stores the effective configuration. Dependencies are
 * injectable so the whole state machine is tested without Chrome.
 * Outcomes:
 *  - no session: managed data is wiped (logout clears team rules).
 *  - 401/403 or expired session: wiped and reported, never reused.
 *  - network/server error: the last good config is kept only until its
 *    own expiresAt (at most 15 minutes), then rules stop applying.
 *  - unsupported schema: wiped and reported, asking for an update.
 */
async function syncManagedConfig(deps) {
	deps = deps || {};
	var now = (deps.now || Date.now)();
	var doFetch = deps.fetch || function(url, init) { return fetch(url, init); };
	var getSession = deps.getSession || _getSession;
	var load = deps.load || function() { return _localGet(EnvManaged.MANAGED_KEY); };
	var save = deps.save || function(state) { return _localSet(EnvManaged.MANAGED_KEY, state); };
	// The server renews the session at each check-in (90 days without use,
	// 26/11/2026); keep this browser's copy of the end date in step.
	var renew = deps.renewSession || function(session, expiresAt) {
		return _localSet(SESSION_KEY, {token: session.token, uid: session.uid, expiresAt: expiresAt});
	};
	var apiBase = deps.apiBase || ENVMARKER_ENV.apiBase;

	var session = await getSession(now);
	if (!session) {
		var cleared = {status: 'signed_out', uid: null, config: null, syncedAt: null, lastError: null, reason: null};
		await save(cleared);
		return cleared;
	}
	var previous = await load();
	// Cache is segregated per account: never show one account another's rules.
	if (!previous || previous.uid !== session.uid) previous = null;

	var state;
	if (session.expired) {
		state = {status: 'error', uid: session.uid, config: null, syncedAt: previous && previous.syncedAt,
			lastError: 'Session expired. Reconnect the extension', reason: 'expired'};
		await save(state);
		return state;
	}
	try {
		var response = await doFetch(apiBase + '/extensionApi/config', {
			method: 'POST',
			headers: {'Authorization': 'Bearer ' + session.token},
			cache: 'no-store'
		});
		if (response.status === 401 || response.status === 403) {
			// An answer from the server: the rules go now. The reason says
			// whether signing in to the web app reconnects by itself.
			var refusal = await response.json().catch(function() { return null; });
			var reason = refusal && typeof refusal.reason === 'string' ? refusal.reason : 'not_connected';
			state = {status: 'error', uid: session.uid, config: null, syncedAt: previous && previous.syncedAt,
				lastError: (refusal && typeof refusal.message === 'string' && refusal.message) ||
					'Access was revoked or the session expired. Reconnect the extension',
				reason: reason};
		} else if (!response.ok) {
			throw new Error('Server error (' + response.status + ')');
		} else {
			var body = await response.json();
			var config = EnvManaged.validatePayload(body && body.result, session.uid);
			state = {status: 'ok', uid: session.uid, config: config, syncedAt: now, lastError: null, reason: null};
			var renewed = body && body.session && body.session.expiresAt;
			if (typeof renewed === 'number' && renewed !== session.expiresAt) {
				await renew(session, renewed);
			}
		}
	} catch (error) {
		var code = error && error.code;
		var keep = code !== 'unsupported_schema' && code !== 'wrong_account' && previous;
		state = {
			status: 'error',
			uid: session.uid,
			// Unreachable server: the last rules stay (EnvManaged.isFresh decides for how long).
			config: keep ? previous.config : null,
			syncedAt: keep ? previous.syncedAt : null,
			lastError: (error && error.message) || 'Network error',
			reason: code === 'unsupported_schema' ? 'update_required' : code === 'wrong_account' ? 'not_connected' : 'unreachable'
		};
	}
	await save(state);
	return state;
}

function _scheduleAlarms() {
	// Create alarms after extension installation/upgrade: refresh the hosted
	// config JSON file and the team rules.
	chrome.alarms.create('auto_import', {periodInMinutes: 1});
	chrome.alarms.create('remote_config', {periodInMinutes: 60});
	chrome.alarms.create(MANAGED_SYNC_ALARM, {periodInMinutes: MANAGED_SYNC_MINUTES});
}

chrome.runtime.onInstalled.addListener(function(details) {
	_scheduleAlarms();
	syncManagedConfig();
	markAnnouncementPending(details && details.reason);
});

// The service worker is suspended often; every start revalidates.
chrome.runtime.onStartup.addListener(function() {
	_scheduleAlarms();
	syncManagedConfig();
	applyWhatsNew();
});

/**
 * After an update, the team trial announcement waits for Remote Config to
 * allow it (EnvWhatsNew). A first install already shows the team card.
 */
function markAnnouncementPending(reason) {
	chrome.storage.local.get([EnvWhatsNew.SEEN_KEY], function(data) {
		if (!EnvWhatsNew.pendingAfterInstall(reason, (data || {})[EnvWhatsNew.SEEN_KEY])) return;
		_localSet(EnvWhatsNew.PENDING_KEY, EnvWhatsNew.ANNOUNCEMENT_ID).then(applyWhatsNew);
	});
}

var whatsNewApplying = null;

/** Badge and the one-time "What's new" tab, from the stored flags. */
function applyWhatsNew() {
	if (whatsNewApplying) return whatsNewApplying;
	whatsNewApplying = new Promise(function(resolve) {
		chrome.storage.local.get(EnvWhatsNew.STORAGE_KEYS, function(data) {
			var state = EnvWhatsNew.readState(data || {});
			var action = chrome.action || chrome.browserAction;
			if (action && action.setBadgeText) {
				var text = EnvWhatsNew.badgeText(state);
				action.setBadgeText({text: text});
				if (text && action.setBadgeBackgroundColor) action.setBadgeBackgroundColor({color: '#1f6feb'});
			}
			if (!EnvWhatsNew.shouldOpenTab(state)) return resolve(false);
			// Marked seen before opening: a crash never opens it twice.
			var item = {};
			item[EnvWhatsNew.SEEN_KEY] = EnvWhatsNew.ANNOUNCEMENT_ID;
			item[EnvWhatsNew.PENDING_KEY] = null;
			chrome.storage.local.set(item, function() {
				chrome.tabs.create({url: chrome.runtime.getURL('html/whats-new.html')});
				resolve(true);
			});
		});
	}).finally(function() { whatsNewApplying = null; });
	return whatsNewApplying;
}

chrome.alarms.onAlarm.addListener(function(alarm) {
	if (alarm.name === 'remote_config') {
		if (typeof importScripts !== 'function') refreshRemoteConsent();
		else if (launchRemoteConfig) refreshRemoteConfig();
	}
	if (alarm.name === 'auto_import') _importHostedFile();
	if (alarm.name === MANAGED_SYNC_ALARM) syncManagedConfig();
});

var TOKEN_FORMAT = /^emx_[A-Za-z0-9]{20,40}_[A-Za-z0-9_-]{43}$/;

function _originOf(url) {
	try { return new URL(url).origin; } catch (e) { return null; }
}

/**
 * Stores the session handed over by the web app and syncs at once. Only
 * accepted from this extension's content script running on the app origin
 * of this build (see scripts/connect-bridge.js).
 */
/** True for this extension's own pages (popup, options), tab or not. */
function _fromExtensionPage(sender) {
	var base = chrome.runtime.getURL('');
	return !!(sender && sender.id === chrome.runtime.id && typeof sender.url === 'string' &&
		sender.url.indexOf(base) === 0);
}

/** True for this extension's content script on a tab of the app origin. */
function _fromAppTab(sender, isAppOrigin) {
	var origin = sender && (sender.origin || _originOf(sender.url));
	return !!(sender && sender.id === chrome.runtime.id && sender.tab && isAppOrigin(origin));
}

/**
 * True for a tab in a private window (Chrome/Edge incognito, Firefox and
 * Safari private browsing). The manifest keeps the default "spanning" mode
 * in every browser: private windows share this profile's storage and
 * connection, so team labels show there too, but connecting from one would
 * replace the connection of the whole profile. Browsers that do not report
 * `incognito` are also covered by the check in connect-bridge.js.
 */
function _fromPrivateTab(sender) {
	return !!(sender && sender.tab && sender.tab.incognito === true);
}

var PRIVATE_WINDOW_MESSAGE = 'Connect from a normal window. Team labels also show in private windows when the extension is allowed there.';

/** The non-secret session id inside an `emx_<sessionId>_<secret>` token. */
function _sessionIdOf(token) {
	var match = /^emx_([A-Za-z0-9]{20,40})_/.exec(token || '');
	return match ? match[1] : null;
}

/** Revokes one token on the server. Best effort: offline must not block. */
function _revokeToken(token, deps) {
	// Bounded: a hanging server must not keep the worker from answering.
	return EnvManaged.revokeSession(token, {fetch: deps.fetch, apiBase: deps.apiBase || ENVMARKER_ENV.apiBase});
}

async function connectExtension(request, sender, deps) {
	deps = deps || {};
	var isAppOrigin = deps.isAppOrigin || envmarkerIsAppOrigin;
	var save = deps.saveSession || function(session) { return _localSet(SESSION_KEY, session); };
	var sync = deps.sync || syncManagedConfig;
	if (!_fromAppTab(sender, isAppOrigin)) {
		return {ok: false, message: 'Connection refused: unexpected sender.'};
	}
	if (_fromPrivateTab(sender)) {
		return {ok: false, status: 'private_window', message: PRIVATE_WINDOW_MESSAGE};
	}
	if (!request || typeof request.token !== 'string' || !TOKEN_FORMAT.test(request.token) ||
			typeof request.uid !== 'string' || !request.uid) {
		return {ok: false, message: 'Connection refused: malformed request.'};
	}
	var previous = await (deps.getSession || _getSession)(Date.now());
	await save({
		token: request.token,
		uid: request.uid,
		expiresAt: typeof request.expiresAt === 'number' ? request.expiresAt : null
	});
	// Connecting again replaces this browser's session: the old token must
	// not stay valid on the server as an orphan (one browser, one session).
	if (previous && previous.token && previous.token !== request.token) {
		await _revokeToken(previous.token, deps);
	}
	var state = await sync();
	if (state.status !== 'ok') return {ok: false, status: state.status, message: state.lastError};
	return {ok: true, status: state.status};
}

/**
 * Whether this browser is connected, for the app page only. Returns the
 * account (uid and the e-mail the popup already shows) and the non-secret
 * session id, so the page can mark "This browser" and warn before another
 * account takes over this profile. The token never leaves the extension.
 */
async function connectionStatus(sender, deps) {
	deps = deps || {};
	if (!_fromAppTab(sender, deps.isAppOrigin || envmarkerIsAppOrigin)) {
		return {ok: false, message: 'Refused: unexpected sender.'};
	}
	var privateWindow = _fromPrivateTab(sender);
	// The app in a private tab must not learn the normal profile's identity.
	var session = privateWindow ? null : await (deps.getSession || _getSession)((deps.now || Date.now)());
	if (!session || !session.token) {
		return {ok: true, connected: false, uid: null, sessionId: null, email: null, privateWindow: privateWindow};
	}
	var managed = await (deps.loadManaged || function() { return _localGet(EnvManaged.MANAGED_KEY); })();
	var mine = managed && managed.uid === session.uid ? managed : null;
	var account = mine && mine.config && mine.config.account;
	return {
		ok: true,
		connected: true,
		uid: session.uid,
		sessionId: _sessionIdOf(session.token),
		email: (account && typeof account.email === 'string') ? account.email : null,
		privateWindow: privateWindow,
		// The server refused this session for a reason the web app repairs
		// once this same account is signed in there (26/11/2026).
		needsReconnect: !!(session.expired || EnvManaged.needsReconnect(mine))
	};
}

/** Revokes this browser's session on the server (best effort) and wipes. */
async function disconnectExtension(deps) {
	deps = deps || {};
	var doFetch = deps.fetch || function(url, init) { return fetch(url, init); };
	var apiBase = deps.apiBase || ENVMARKER_ENV.apiBase;
	var session = await (deps.getSession || _getSession)(Date.now());
	if (session && session.token) {
		await _revokeToken(session.token, {fetch: doFetch, apiBase: apiBase});
	}
	await (deps.clearSession || function() { return _localSet(SESSION_KEY, null); })();
	return syncManagedConfig(deps.syncDeps);
}

/**
 * Moves a team ribbon on this person's screen (or puts it back with null).
 * Saved to the account on the server, which checks that the person receives
 * the rule and that it is a ribbon; then a sync brings the new corner to
 * every open page. The token never leaves the service worker.
 */
async function saveTeamCorner(request, deps) {
	deps = deps || {};
	var doFetch = deps.fetch || function(url, init) { return fetch(url, init); };
	var apiBase = deps.apiBase || ENVMARKER_ENV.apiBase;
	var sync = deps.sync || syncManagedConfig;
	var corner = request.corner === null ? null : Number(request.corner);
	if (typeof request.orgId !== 'string' || typeof request.projectId !== 'string' ||
			typeof request.ruleId !== 'string' || (corner !== null && !EnvManaged.isRibbon(corner))) {
		return {ok: false, message: 'Refused: malformed request.'};
	}
	var session = await (deps.getSession || _getSession)((deps.now || Date.now)());
	if (!session || !session.token || session.expired) {
		return {ok: false, message: 'This browser is not connected. Connect the extension again.'};
	}
	var response;
	try {
		response = await doFetch(apiBase + '/extensionApi/corner', {
			method: 'POST',
			headers: {'Authorization': 'Bearer ' + session.token, 'Content-Type': 'application/json'},
			body: JSON.stringify({orgId: request.orgId, projectId: request.projectId, ruleId: request.ruleId, corner: corner}),
			cache: 'no-store'
		});
	} catch (error) {
		return {ok: false, message: 'No connection to the server.'};
	}
	if (!response.ok) {
		var body = await response.json().catch(function() { return null; });
		return {ok: false, message: (body && typeof body.message === 'string' && body.message) ||
			'Server error (' + response.status + ')'};
	}
	return {ok: true, state: await sync()};
}

/**
 * Environment reminder (REM-01): which rule each tab was last reminded of,
 * so clicking links inside the same environment does not show it again on
 * every page. Only the rule id per tab id, in session memory
 * (chrome.storage.session, never synced or written to disk; a plain object
 * where the browser has none). Gone when the tab or the browser closes.
 * Nothing about it ever leaves the browser.
 */
var REMINDED_KEY = 'reminded_tabs';
var REMINDED_MEMORY = {};
var REMINDER_RULE_MAX = 300;

function _remindedArea() {
	return chrome.storage && chrome.storage.session ? chrome.storage.session : null;
}

function _readReminded() {
	var area = _remindedArea();
	if (!area) return Promise.resolve(REMINDED_MEMORY);
	return new Promise(function(resolve) {
		area.get(REMINDED_KEY, function(data) {
			resolve((data && data[REMINDED_KEY]) || {});
		});
	});
}

function _writeReminded(map) {
	var area = _remindedArea();
	if (!area) { REMINDED_MEMORY = map; return Promise.resolve(); }
	var value = {};
	value[REMINDED_KEY] = map;
	return new Promise(function(resolve) { EnvStorage.set(area, value, function() { resolve(); }); });
}

/**
 * `rule`: the matching rule with the reminder on, or null when the page has
 * none (leaving the environment). `force`: a reload, which always reminds.
 * Answers {show}: true when this tab was not already in that rule.
 */
// Serialize read/modify/write of the shared session map across tabs.
var reminderQueue = Promise.resolve();
function queueReminderChange(change) {
	var result = reminderQueue.then(change);
	reminderQueue = result.catch(function() {});
	return result;
}

function reminderCheck(tabId, rule, force) {
	return queueReminderChange(function() { return checkTabReminder(tabId, rule, force); });
}

async function checkTabReminder(tabId, rule, force) {
	var map = Object.assign({}, await _readReminded());
	var key = String(tabId);
	var previous = map[key] || null;
	if (rule === null) {
		if (previous === null) return {show: false};
		delete map[key];
		await _writeReminded(map);
		return {show: false};
	}
	var show = force === true || previous !== rule;
	if (previous !== rule) {
		map[key] = rule;
		await _writeReminded(map);
	}
	return {show: show};
}

function forgetRemindedTab(tabId) {
	return queueReminderChange(function() { return removeTabReminder(tabId); });
}

function removeTabReminder(tabId) {
	return _readReminded().then(function(map) {
		if (!map || !(String(tabId) in map)) return;
		var next = Object.assign({}, map);
		delete next[String(tabId)];
		return _writeReminded(next);
	});
}

if (chrome.tabs && chrome.tabs.onRemoved) {
	chrome.tabs.onRemoved.addListener(function(tabId) { forgetRemindedTab(tabId); });
}

/**
 * Which work a message may start, by sender. Manual "Sync now" and
 * "Disconnect" come from this extension's own pages (the popup, also when
 * opened in a tab); connect, status and "sign out and disconnect" come from
 * the bridge on the app's tab; nothing comes from other websites.
 * Returns null for anything else.
 */
function routeMessage(request, sender, deps) {
	deps = deps || {};
	if (!request || !sender || sender.id !== chrome.runtime.id) return null;
	var isAppOrigin = deps.isAppOrigin || envmarkerIsAppOrigin;
	var disconnect = deps.disconnect || disconnectExtension;
	var fromExtensionPage = _fromExtensionPage(sender);
	if (request.action === 'syncManaged' && fromExtensionPage) {
		return (deps.sync || syncManagedConfig)().then(function(state) { return {state: state}; });
	}
	if (request.action === 'setTeamCorner' && fromExtensionPage) {
		return (deps.saveCorner || saveTeamCorner)(request, deps.cornerDeps);
	}
	if (request.action === 'disconnectExtension' && fromExtensionPage) {
		return disconnect().then(function(state) { return {state: state}; });
	}
	if (request.action === 'disconnectExtension' && _fromAppTab(sender, isAppOrigin)) {
		// Not from a private window: it would end the whole profile's
		// connection, the same reason connecting is refused there.
		if (_fromPrivateTab(sender)) {
			return Promise.resolve({ok: false, status: 'private_window', message: PRIVATE_WINDOW_MESSAGE});
		}
		return disconnect().then(function() { return {ok: true}; });
	}
	// From this extension's own content script in a tab (sender.tab), with
	// only a rule id: the page itself can never send this message.
	if (request.action === 'reminderCheck' && sender.tab && typeof sender.tab.id === 'number' &&
			(request.rule === null || (typeof request.rule === 'string' && request.rule.length <= REMINDER_RULE_MAX))) {
		return (deps.reminderCheck || reminderCheck)(sender.tab.id, request.rule, request.force === true);
	}
	if (request.action === 'connectExtension') return connectExtension(request, sender, deps.connectDeps);
	if (request.action === 'connectionStatus') return connectionStatus(sender, deps.statusDeps);
	return null;
}

chrome.runtime.onMessage.addListener(function(request, sender, sendResponse) {
	var work = routeMessage(request, sender);
	if (!work) return false;
	work.then(sendResponse, function(error) {
		sendResponse({ok: false, message: (error && error.message) || 'Unexpected error'});
	});
	return true;
});

  
var launchRemoteConfig;
var remoteConfigRefresh;

function closeLaunchOffer(error) {
	if (error) console.warn('Environment Marker: Remote Config unavailable.');
	return _localSet(EnvManaged.LAUNCH_KEY, false).then(applyWhatsNew);
}

function refreshRemoteConfig() {
	if (remoteConfigRefresh) return remoteConfigRefresh;
	var config = launchRemoteConfig;
	remoteConfigRefresh = config.fetchAndActivate().then(async function() {
		if (config !== launchRemoteConfig) return;
		await _localSet(EnvManaged.LAUNCH_KEY, config.getString(EnvManaged.LAUNCH_KEY) === 'true');
		if (config !== launchRemoteConfig) return;
		await _localSet(EnvWhatsNew.TAB_FLAG_KEY, config.getString(EnvWhatsNew.TAB_FLAG_KEY) === 'true');
		await _localSet(EnvWhatsNew.BADGE_FLAG_KEY, config.getString(EnvWhatsNew.BADGE_FLAG_KEY) === 'true');
		await applyWhatsNew();
		if (config !== launchRemoteConfig) return;
		// An invalid legacy banner does not override a valid launch decision.
		try {
			var alerts = JSON.parse(config.getString('alert_messages'));
			if (Array.isArray(alerts.messages)) EnvStorage.set(chrome.storage.sync, {alert_messages: alerts.messages});
		} catch (error) {
			console.warn('Environment Marker: invalid remote alert messages.');
		}
	}).catch(function(error) {
		if (config === launchRemoteConfig) return closeLaunchOffer(error);
	}).finally(function() {
		if (config === launchRemoteConfig) remoteConfigRefresh = null;
	});
	return remoteConfigRefresh;
}

function initializeFirebase() {
	const config = %%FIREBASE_CONFIG%%;
	if (!config || !config.apiKey) return closeLaunchOffer();
	firebase.initializeApp(config);
	launchRemoteConfig = firebase.remoteConfig();
	launchRemoteConfig.settings.minimumFetchIntervalMillis = 3600000;
	launchRemoteConfig.defaultConfig = {alert_messages: '{"messages":[]}', [EnvManaged.LAUNCH_KEY]: 'false',
		[EnvWhatsNew.TAB_FLAG_KEY]: 'false', [EnvWhatsNew.BADGE_FLAG_KEY]: 'false'};
	// Keep the consent queue independent of network latency.
	refreshRemoteConfig();
}

var firefoxFirebaseLoad = null;

function _loadFirefoxFirebase() {
	if (!firefoxFirebaseLoad) {
		firefoxFirebaseLoad = loadScript('scripts/libs/firebase/firebase-app-compat.js')
			.then(function() { return loadScript('scripts/libs/firebase/firebase-remote-config-compat.js'); });
		// A failed load may be retried at the next consent.
		firefoxFirebaseLoad.catch(function() { firefoxFirebaseLoad = null; });
	}
	return firefoxFirebaseLoad;
}

var remoteConsentChain = Promise.resolve();

/**
 * Firefox only: reads both switches and applies the result. Serialized, so
 * start-up and a change arriving together never start Firebase twice or
 * leave it on after "off".
 */
function refreshRemoteConsent() {
	remoteConsentChain = remoteConsentChain.then(function() {
		return EnvManaged.readRemoteConsent();
	}).then(function(choice) {
		return applyRemoteConsent(choice.allowed);
	}, function(error) {
		console.warn('Environment Marker: could not read the Firebase choice.', error);
		return stopRemoteConfig(false);
	}).catch(function(error) {
		console.error('Environment Marker: could not apply the Firebase choice.', error);
	});
	return remoteConsentChain;
}

/**
 * Firefox only. true starts Remote Config; false keeps it off: no fetch,
 * the stored notices cleared, and the Firebase app
 * with its local installation data deleted so turning it on starts clean.
 */
function applyRemoteConsent(allowed) {
	if (allowed === true) {
		if (launchRemoteConfig) {
			refreshRemoteConfig();
			return;
		}
		return _loadFirefoxFirebase().then(initializeFirebase).catch(function(err) {
			closeLaunchOffer(err);
			console.error('Error loading Firebase scripts:', err);
		});
	}
	return stopRemoteConfig(true);
}

function stopRemoteConfig(optedOut) {
	launchRemoteConfig = null;  // ignore late responses from the revoked instance
	remoteConfigRefresh = null;
	EnvStorage.set(chrome.storage.sync, {alert_messages: []});
	var app = (typeof firebase !== 'undefined' && firebase.apps && firebase.apps.length) ? firebase.app() : null;
	return Promise.resolve(app && app.delete()).catch(function() {}).then(function() {
		if (typeof indexedDB !== 'undefined') {
			['firebase-installations-database', 'firebase_remote_config', 'firebase-heartbeat-database']
				.forEach(function(name) { indexedDB.deleteDatabase(name); });
		}
		// Without Remote Config, nothing is announced (badge and tab are
		// remote switches).
		return _localSet(EnvWhatsNew.TAB_FLAG_KEY, false)
			.then(function() { return _localSet(EnvWhatsNew.BADGE_FLAG_KEY, false); })
			// Only a confirmed opt-out uses the scheduled launch fallback.
			.then(function() { return _localSet(EnvManaged.LAUNCH_KEY, optedOut && EnvManaged.launchedWithoutRemoteConfig(Date.now())); })
			.then(applyWhatsNew);
	});
}

  // Load Firebase libraries conditionally.
  try {
	self.window = self;
	if (typeof importScripts === 'function') {
	  // In Chrome (service worker), importScripts works.
	  importScripts(
		'scripts/libs/firebase/firebase-app-compat.js',
		'scripts/libs/firebase/firebase-remote-config-compat.js'
	  );
	  initializeFirebase();
	} else {
	  // Firefox (background page): on unless the person turned it off, in the
	  // options or in the browser's data collection dialog (EnvManaged.readRemoteConsent).
	  chrome.storage.onChanged.addListener(function(changes, area) {
		if (area === 'local' && changes[EnvManaged.REMOTE_CONSENT_KEY]) refreshRemoteConsent();
	  });
	  if (chrome.permissions && chrome.permissions.onAdded) chrome.permissions.onAdded.addListener(refreshRemoteConsent);
	  if (chrome.permissions && chrome.permissions.onRemoved) chrome.permissions.onRemoved.addListener(refreshRemoteConsent);
	  refreshRemoteConsent();
	}
  } catch (e) {
	closeLaunchOffer(e);
	console.error('Firebase initialization error:', e);
  }  