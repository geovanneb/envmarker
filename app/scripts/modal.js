// Content script: decides which label this page gets and draws it.
// Depends on scripts/matcher.js and scripts/managed.js (loaded first).

// First run: the published example rule (scripts/defaults.js).
var DEFAULT_STATE = envmarkerDefaultState();
var MARKER_ID = 'chrome-envmarker';

var CURRENT_CONFIG = undefined;
var CURRENT_DOMAIN = window.location.hostname;
var ENV_SETTINGS = [];
var HOSTED_FILE = '';
var AUTO_IMPORT = 0;
// Hiding from the popup lasts for this tab, across SPA navigations.
var MARKER_HIDDEN = false;
var RENDERED_KEY = null;
var HOST_REF = null; // the label drawn on this page, attached or not

chrome.runtime.onMessage.addListener(function(request, sender, sendResponse) {
	var marker = document.getElementById(MARKER_ID);
	switch(request.action) {
		case 'isDisabled':
			sendResponse({isDisabled: marker ? marker.style.display === 'none' : 'notSet'});
			break;
		case 'toggle':
			if (!marker) { sendResponse(false); break; }
			MARKER_HIDDEN = marker.style.display !== 'none';
			marker.style.display = MARKER_HIDDEN ? 'none' : 'block';
			if (!MARKER_HIDDEN) _raise(marker);
			sendResponse(true);
			break;
		case 'getConfig':
			// Team rules are read-only here: the popup gets who manages them
			// instead of an editable copy (EXT-01).
			if (CURRENT_CONFIG && CURRENT_CONFIG.managed) {
				sendResponse({currentConfig: undefined, managed: {
					name: CURRENT_CONFIG.name,
					orgName: CURRENT_CONFIG.managed.orgName,
					projectName: CURRENT_CONFIG.managed.projectName,
				}});
			} else {
				sendResponse({currentConfig: CURRENT_CONFIG});
			}
			break;
		case 'getDomain':
			sendResponse({domain: CURRENT_DOMAIN});
			break;
		case 'setConfig':
			sendResponse({success: _setConfig(request.parameter)});
			break;
	}
});

function _readState(callback) {
	EnvState.read(DEFAULT_STATE, function(syncState) {
		syncState = syncState || DEFAULT_STATE;
		if (!chrome.storage.local) { callback(syncState, null); return; }
		chrome.storage.local.get(EnvManaged.MANAGED_KEY, function(local) {
			callback(syncState, local ? local[EnvManaged.MANAGED_KEY] : null);
		});
	});
}

// After the extension is reloaded or updated, scripts already running in
// open tabs are orphaned: any chrome.* call throws "Extension context
// invalidated" and Chrome logs it against this file (feedback 27/11/2026,
// 5.1). The label stays as drawn; the tab stops listening until reloaded,
// when the new version takes over.
var ORPHANED = false;

function _detach() {
	ORPHANED = true;
	window.removeEventListener('hashchange', _onLocationChange);
	window.removeEventListener('popstate', _onLocationChange);
	window.removeEventListener('envmarker:locationchange', _onLocationChange);
	document.removeEventListener('visibilitychange', _checkLocation);
	document.removeEventListener('visibilitychange', _onReminderVisibility);
	window.removeEventListener('pagehide', _onPageHide);
	window.removeEventListener('pageshow', _onPageShow);
	if (window.navigation && typeof window.navigation.removeEventListener === 'function') {
		window.navigation.removeEventListener('currententrychange', _checkLocation);
	}
	if (URL_POLL) clearInterval(URL_POLL);
	if (WATCHER) WATCHER.disconnect();
	if (DIALOG_WATCHER) DIALOG_WATCHER.disconnect();
}

// Verify settings and add the label if this page matches.
function _addEnvironmentLabel() {
	if (ORPHANED) return;
	try {
		_readLabelState();
	} catch (e) {
		_detach();
	}
}

function _readLabelState() {
	_readState(function(syncState, managedState) {
		ENV_SETTINGS = Array.isArray(syncState.env_settings) ? syncState.env_settings : [];
		HOSTED_FILE = syncState.hosted_file || '';
		AUTO_IMPORT = syncState.auto_import || 0;
		CURRENT_DOMAIN = window.location.hostname;
		// The person's own corner is already applied (EnvManaged.rulesFrom).
		var teamRules = EnvManaged.rulesFrom(managedState, Date.now());
		var managed = EnvMatcher.compile(teamRules, 'managed');
		var local = EnvMatcher.compile(ENV_SETTINGS, 'local');
		var match = EnvMatcher.findMatch(managed, local, window.location.href, window.location.hostname);
		ANY_REMINDER = teamRules.concat(ENV_SETTINGS).some(function(rule) { return !!_reminderOf(rule); });
		CURRENT_CONFIG = match || undefined;
		_render(match);
		_maybeRemind(match);
	});
}

// Environment reminder (REM-01, scripts/reminder.js). Shown when a page of a
// rule with the reminder on loads, when the tab comes back after being hidden
// for at least a second, and when an in-app navigation enters that rule from
// another one. Tab visibility only: coming back from DevTools, another window
// or a system dialog does not count. Nothing is stored or sent.
var REMINDED_RULE = null;   // rule of the last check, to spot a change
var REMINDER_PENDING = false; // matched while the tab was in the background
var HIDDEN_AT = null;

function _reminderOf(match) {
	if (!match || typeof EnvReminder === 'undefined') return null;
	return EnvReminder.normalize(match.reminder);
}

var ACTIVE_REMINDER = null;

function _showReminder(match) {
	var reminder = _reminderOf(match);
	if (!reminder || ORPHANED || !EnvReminder.isEligibleWindow(window)) return;
	if (EnvReminder.isOpen(document)) return;
	var reduced = false;
	try { reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { /* keep motion */ }
	try {
		ACTIVE_REMINDER = EnvReminder.show(document, {
			onClose: function() { ACTIVE_REMINDER = null; },
			name: match.name,
			color: _safeColor(match.color),
			message: reminder.message,
			hostname: window.location.hostname,
			reducedMotion: reduced,
			translate: function(key, subs) {
				try { return chrome.i18n && chrome.i18n.getMessage ? chrome.i18n.getMessage(key, subs) : ''; } catch (e) { return ''; }
			}
		});
	} catch (e) { /* never break the page over the reminder */ }
}

// A reload always reminds; a link or back/forward inside the same
// environment does not (feedback 19/12/2026: one reminder per page was too
// much). The service worker keeps which rule each tab was reminded of.
var FIRST_CHECK = true;
var ANY_REMINDER = false; // some local or team rule has the reminder on

function _isReload() {
	try {
		var nav = window.performance && performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
		return !!nav && nav.type === 'reload';
	} catch (e) {
		return false;
	}
}

/** Asks the service worker; without an answer, reminds (fail safe). */
function _askReminder(key, force, callback) {
	var done = false;
	function answer(show) { if (!done) { done = true; callback(show); } }
	try {
		chrome.runtime.sendMessage({action: 'reminderCheck', rule: key, force: force}, function(response) {
			var error = chrome.runtime.lastError; // read it so Chrome does not log it
			answer(error || !response ? key !== null : response.show === true);
		});
	} catch (e) {
		answer(key !== null);
	}
}

// Back and forward can restore a page from the browser's cache with this
// script still running. That is a navigation, not a return to the tab: the
// service worker decides again, as it does for a page that loads.
var IN_PAGE_CACHE = false;
var RESTORED = false;
var RESTORED_OPEN = false; // left with the reminder still open: show it again
var PRERENDER_WAIT = false;

function _onPageHide(event) {
	if (event.persisted) IN_PAGE_CACHE = true;
}

function _onPageShow(event) {
	if (!event.persisted) return;
	IN_PAGE_CACHE = false;
	HIDDEN_AT = null;
	REMINDER_PENDING = false;
	RESTORED_OPEN = !!ACTIVE_REMINDER;
	if (ACTIVE_REMINDER) ACTIVE_REMINDER.close();
	RESTORED = true;
	FIRST_CHECK = true;
	REMINDED_RULE = null;
	_addEnvironmentLabel();
}

function _maybeRemind(match) {
	// A page Chrome prepares in advance is not open yet, and may never be.
	if (document.prerendering) {
		if (!PRERENDER_WAIT) {
			PRERENDER_WAIT = true;
			document.addEventListener('prerenderingchange', _addEnvironmentLabel, {once: true});
		}
		return;
	}
	var hasReminder = !!_reminderOf(match);
	var key = hasReminder ? String(match.uuid || match.address || '') : null;
	var previous = REMINDED_RULE;
	var first = FIRST_CHECK;
	FIRST_CHECK = false;
	REMINDED_RULE = key;
	// SPA navigation, a disabled rule or a disconnected account must
	// never leave the previous environment blocking the current page.
	if (key !== previous && ACTIVE_REMINDER) ACTIVE_REMINDER.close();
	if (!hasReminder) {
		REMINDER_PENDING = false;
		// Leaving the environment: the next page of it reminds again. Only
		// sent when some rule has the reminder on at all.
		if ((previous !== null || (first && ANY_REMINDER)) && chrome.runtime && chrome.runtime.sendMessage) {
			_askReminder(null, false, function() {});
		}
		return;
	}
	// Same rule as before (a storage change or a navigation inside it).
	if (key === previous) return;
	if (!chrome.runtime || !chrome.runtime.sendMessage) {
		_remindNow(match);
		return;
	}
	_askReminder(key, first && (RESTORED ? RESTORED_OPEN : _isReload()), function(show) {
		if (show && REMINDED_RULE === key) _remindNow(match);
	});
}

function _remindNow(match) {
	if (document.visibilityState === 'hidden') { REMINDER_PENDING = true; return; }
	REMINDER_PENDING = false;
	_showReminder(match);
}

function _onReminderVisibility() {
	if (document.visibilityState === 'hidden') {
		HIDDEN_AT = Date.now();
		return;
	}
	if (IN_PAGE_CACHE) return; // _onPageShow takes it from here
	var away = HIDDEN_AT === null ? 0 : Date.now() - HIDDEN_AT;
	HIDDEN_AT = null;
	if (REMINDER_PENDING || (typeof EnvReminder !== 'undefined' && away >= EnvReminder.MIN_HIDDEN_MS)) {
		REMINDER_PENDING = false;
		// Time away does not count towards the three visible seconds.
		if (ACTIVE_REMINDER) ACTIVE_REMINDER.close();
		_showReminder(CURRENT_CONFIG);
	}
}

var CORNERS = {
	'1': {right: '-72px', top: '45px', transform: 'rotate(45deg)'},
	'2': {left: '-72px', top: '45px', transform: 'rotate(-45deg)'},
	'3': {right: '-72px', bottom: '45px', transform: 'rotate(-45deg)'},
	'4': {left: '-72px', bottom: '45px', transform: 'rotate(45deg)'}
};
// Position 5 draws a frame around the whole page instead of a ribbon (v1.2).
var FRAME_POSITION = '5';

var RIBBON_CSS =
	':host{all:initial}' +
	'.ribbon{box-sizing:border-box;width:100%;height:100%;color:#fff;transition:opacity .15s;' +
	'box-shadow:7px 0 9px #000;overflow:hidden;font:16px/55px Arial,sans-serif;' +
	'text-align:center;text-shadow:-1px -1px 0 #555,1px -1px 0 #555,-1px 1px 0 #555,1px 1px 0 #555}' +
	'.text{margin:0 45px;height:100%;width:calc(100% - 90px);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}' +
	'.frame{box-sizing:border-box;width:100%;height:100%;border:8px solid transparent}';

var HEX_COLOR = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
var RGBA_COLOR = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+|1\.0+)\s*)?\)$/i;
var FONT_SIZE = /^\d{1,3}px$/;

// Rules come from local settings, a hosted file or the team: only a plain
// color reaches the page (hex as before, or rgba() for transparency).
function _safeColor(value) {
	var color = String(value || '').trim();
	if (HEX_COLOR.test(color)) return '#' + color.replace('#', '');
	if (RGBA_COLOR.test(color)) return color;
	return '#000000';
}

// Issue #22: the ribbon can hide part of the page. It never takes clicks
// (pointer-events: none), so CSS :hover cannot fire; instead the pointer
// position is checked at most once per frame and the ribbon turns almost
// transparent while the pointer is over it. The page frame (position 5)
// surrounds the whole page and is left alone.
var HOVER_OPACITY = '0.15';
var HOVER_TARGET = null; // {host, ribbon} of the current ribbon
var HOVER_PENDING = false;
var HOVER_EVENT = null;

function _checkHover() {
	HOVER_PENDING = false;
	var target = HOVER_TARGET;
	if (!target || !HOVER_EVENT || !target.host.isConnected) return;
	var box = target.host.getBoundingClientRect();
	var x = HOVER_EVENT.clientX;
	var y = HOVER_EVENT.clientY;
	var inside = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
	target.ribbon.style.opacity = inside ? HOVER_OPACITY : '';
}

document.addEventListener('mousemove', function(event) {
	if (!HOVER_TARGET) return;
	HOVER_EVENT = event;
	if (HOVER_PENDING) return;
	HOVER_PENDING = true;
	// A method call: Firefox content scripts throw on a detached window function.
	if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(_checkHover);
	else setTimeout(_checkHover, 0);
}, {passive: true});

function _render(match) {
	var key = match ? [match.uuid, match.name, match.color, match.position, match.fontSize].join('|') : null;
	var existing = document.getElementById(MARKER_ID);
	if (key && key === RENDERED_KEY && existing && existing.isConnected) return;
	if (existing) existing.remove();
	if (HOST_REF && HOST_REF !== existing) HOST_REF.remove();
	HOST_REF = null;
	HOVER_TARGET = null;
	RENDERED_KEY = key;
	if (!match) return;

	var color = _safeColor(match.color);
	var position = String(match.position || 1);
	var isFrame = position === FRAME_POSITION;
	var corner = CORNERS[position] || CORNERS['1'];

	// The host is the only node the page can see. Its layout is pinned with
	// inline !important so page CSS cannot move it, and the label lives in
	// a closed shadow root the page cannot restyle or read (S11).
	var host = document.createElement('div');
	host.id = MARKER_ID;
	HOST_REF = host;
	var hostStyle = {
		position: 'fixed', margin: '0', padding: '0',
		'z-index': '2147483647', 'pointer-events': 'none', 'user-select': 'none',
		top: 'auto', right: 'auto', bottom: 'auto', left: 'auto'
	};
	if (isFrame) {
		hostStyle.top = hostStyle.right = hostStyle.bottom = hostStyle.left = '0';
	} else {
		hostStyle.width = '290px';
		hostStyle.height = '55px';
		Object.keys(corner).forEach(function(k) { hostStyle[k] = corner[k]; });
	}
	Object.keys(hostStyle).forEach(function(k) { host.style.setProperty(k, hostStyle[k], 'important'); });
	host.style.display = MARKER_HIDDEN ? 'none' : 'block';

	var root = host.attachShadow({mode: 'closed'});
	var style = document.createElement('style');
	style.textContent = RIBBON_CSS;
	root.appendChild(style);

	var text = null;
	if (isFrame) {
		var frame = document.createElement('div');
		frame.className = 'frame';
		frame.style.borderColor = color;
		root.appendChild(frame);
	} else {
		var ribbon = document.createElement('div');
		ribbon.className = 'ribbon';
		ribbon.style.backgroundColor = color;
		text = document.createElement('div');
		text.className = 'text';
		text.textContent = String(match.name || '');
		var fixedSize = FONT_SIZE.test(String(match.fontSize || '')) ? match.fontSize : null;
		if (fixedSize) text.style.fontSize = fixedSize;
		ribbon.appendChild(text);
		root.appendChild(ribbon);
		HOVER_TARGET = {host: host, ribbon: ribbon};
	}

	_attach(host);
	if (text && !text.style.fontSize && typeof textFit === 'function') {
		try {
			textFit(text, {minFontSize: 15, maxFontSize: 45, detectMultiLine: true, alignVert: true,
				alignHoriz: true, multiLine: false, reProcess: true});
		} catch (e) { /* keep default size */ }
	}
}

// Support reports (Web Store, 2018 to 2026):
// - "The marker disappears once I am logged in": apps that rebuild the page
//   after sign-in (body.innerHTML = ..., document.write, a new <body>)
//   removed the label, and nothing put it back until a reload.
// - A frameset page has no <body>: the label went into <frameset> and was
//   never drawn. It now goes on <html>.
// - A modal <dialog> (or another top-layer element) covered the label
//   whatever its z-index. Where the browser has popovers (Chrome 114+), the
//   label is a manual popover in the top layer, raised again when a modal
//   opens.
// The watch is cheap (direct children only, plus the `open` attribute) and
// gives up for this page after REATTACH_LIMIT re-adds in REATTACH_WINDOW_MS,
// so a page that keeps removing the label never ends in a tug of war.
var REATTACH_LIMIT = 20;
var REATTACH_WINDOW_MS = 10000;
var REATTACHES = [];
var WATCHER = null;
var SUPPORTS_POPOVER = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';

function _container() {
	var body = document.body;
	return body && body.tagName !== 'FRAMESET' ? body : document.documentElement;
}

function _raise(host) {
	if (!SUPPORTS_POPOVER || !host.isConnected || host.style.display === 'none') return;
	try {
		if (host.matches(':popover-open')) host.hidePopover();
		host.showPopover();
	} catch (e) { /* not in the top layer: the z-index still applies */ }
}

function _attach(host) {
	if (SUPPORTS_POPOVER) {
		host.setAttribute('popover', 'manual');
		// The browser's popover style must not frame or move the label.
		['border:0', 'background:transparent', 'overflow:visible', 'color:inherit'].forEach(function(rule) {
			var pair = rule.split(':');
			host.style.setProperty(pair[0], pair[1], 'important');
		});
	}
	_container().appendChild(host);
	_raise(host);
	_watch();
}

function _reattach() {
	var host = HOST_REF;
	if (!host || !RENDERED_KEY || host.isConnected || ORPHANED) return;
	var now = Date.now();
	REATTACHES = REATTACHES.filter(function(t) { return now - t < REATTACH_WINDOW_MS; });
	if (REATTACHES.length >= REATTACH_LIMIT) return;
	REATTACHES.push(now);
	_container().appendChild(host);
	_raise(host);
}

var WATCHED = [];
var DIALOG_WATCHER = null;

// Direct children of the document, <html> and <body> only: a removed label
// or a new <body>. Never the whole subtree.
function _watch() {
	if (typeof MutationObserver !== 'function') return;
	if (!WATCHER) {
		WATCHER = new MutationObserver(function() {
			if (HOST_REF && !HOST_REF.isConnected) _reattach();
			_watch();
		});
	}
	var targets = [document, document.documentElement, document.body].filter(Boolean);
	var same = targets.length === WATCHED.length && targets.every(function(t, i) { return t === WATCHED[i]; });
	if (!same) {
		WATCHER.disconnect();
		WATCHED = targets;
		targets.forEach(function(t) { WATCHER.observe(t, {childList: true}); });
	}
	// Modal dialogs anywhere in the page: only their `open` attribute.
	if (SUPPORTS_POPOVER && !DIALOG_WATCHER && document.documentElement) {
		DIALOG_WATCHER = new MutationObserver(function(mutations) {
			var opened = mutations.some(function(m) { return m.target.tagName === 'DIALOG' && m.target.hasAttribute('open'); });
			if (opened && HOST_REF) _raise(HOST_REF);
		});
		DIALOG_WATCHER.observe(document.documentElement, {subtree: true, attributes: true, attributeFilter: ['open']});
	}
}

function _setConfig(config) {
	var next = EnvMatcher.upsertLocalRule(ENV_SETTINGS, config);
	if (!next) return false;
	ENV_SETTINGS = next;
	EnvState.write({
		last_update: new Date().getTime(),
		env_settings: ENV_SETTINGS,
		hosted_file: HOSTED_FILE,
		auto_import: AUTO_IMPORT
	}, function() {
		_addEnvironmentLabel();
	});
	return true;
}

_addEnvironmentLabel();

// SPA navigation: hash changes, back/forward, and pushState/replaceState
// (reported by scripts/history-hook.js, which runs in the page's world).
var LAST_HREF = window.location.href;
var URL_POLL_MS = 1000;
var URL_POLL = null;

function _onLocationChange() {
	LAST_HREF = window.location.href;
	_addEnvironmentLabel();
}

/** Redraws only when the address really changed since the last redraw. */
function _checkLocation() {
	if (window.location.href !== LAST_HREF) _onLocationChange();
}

window.addEventListener('hashchange', _onLocationChange);
window.addEventListener('popstate', _onLocationChange);
window.addEventListener('envmarker:locationchange', _onLocationChange);

// Safari has no "world": "MAIN" content scripts and the Firefox manifest does
// not load the hook, so pushState there was only seen on reload. The
// Navigation API reports it to this isolated script too; without it, the
// address is compared once a second while the tab is visible (a string
// compare, nothing read from the page).
if (window.navigation && typeof window.navigation.addEventListener === 'function') {
	window.navigation.addEventListener('currententrychange', _checkLocation);
} else {
	URL_POLL = setInterval(function() {
		if (document.visibilityState !== 'hidden') _checkLocation();
	}, URL_POLL_MS);
}
document.addEventListener('visibilitychange', _checkLocation);
document.addEventListener('visibilitychange', _onReminderVisibility);
window.addEventListener('pagehide', _onPageHide);
window.addEventListener('pageshow', _onPageShow);

// Rules edited in the options page or refreshed by a team sync.
if (chrome.storage.onChanged) {
	chrome.storage.onChanged.addListener(function(changes, area) {
		if ((area === 'sync' && changes.current_state) ||
				(area === 'local' && changes[EnvManaged.MANAGED_KEY])) {
			_addEnvironmentLabel();
		}
	});
}
