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
	window.removeEventListener('hashchange', _addEnvironmentLabel);
	window.removeEventListener('popstate', _addEnvironmentLabel);
	window.removeEventListener('envmarker:locationchange', _addEnvironmentLabel);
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
		var managed = EnvMatcher.compile(EnvManaged.rulesFrom(managedState, Date.now()), 'managed');
		var local = EnvMatcher.compile(ENV_SETTINGS, 'local');
		var match = EnvMatcher.findMatch(managed, local, window.location.href, window.location.hostname);
		CURRENT_CONFIG = match || undefined;
		_render(match);
	});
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
	(window.requestAnimationFrame || setTimeout)(_checkHover);
}, {passive: true});

function _render(match) {
	var key = match ? [match.uuid, match.name, match.color, match.position, match.fontSize].join('|') : null;
	var existing = document.getElementById(MARKER_ID);
	if (key && key === RENDERED_KEY && existing && existing.isConnected) return;
	if (existing) existing.remove();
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

	(document.body || document.documentElement).appendChild(host);
	if (text && !text.style.fontSize && typeof textFit === 'function') {
		try {
			textFit(text, {minFontSize: 15, maxFontSize: 45, detectMultiLine: true, alignVert: true,
				alignHoriz: true, multiLine: false, reProcess: true});
		} catch (e) { /* keep default size */ }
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
window.addEventListener('hashchange', _addEnvironmentLabel);
window.addEventListener('popstate', _addEnvironmentLabel);
window.addEventListener('envmarker:locationchange', _addEnvironmentLabel);

// Rules edited in the options page or refreshed by a team sync.
if (chrome.storage.onChanged) {
	chrome.storage.onChanged.addListener(function(changes, area) {
		if ((area === 'sync' && changes.current_state) ||
				(area === 'local' && changes[EnvManaged.MANAGED_KEY])) {
			_addEnvironmentLabel();
		}
	});
}
