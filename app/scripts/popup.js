//Set initial button label
function set_button_label() {
	chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
		if (!tabs[0]) {
			handleInvalidTab();
			return;
		}
		
		chrome.tabs.sendMessage(tabs[0].id, {action: 'isDisabled'}, function(response) {
			if (chrome.runtime.lastError) {
				// The page script is not there yet (page still loading) or
				// cannot run (browser pages). Only hiding the label needs it.
				document.getElementById('popup-text').innerText = chrome.i18n.getMessage('__ToggleNotPossible__');
				document.getElementById('popup-button').style.display = 'none';
				return;
			}
			if(!response || response.isDisabled === 'notSet') {
				document.getElementById('popup-text').innerText = chrome.i18n.getMessage('__ToggleNotPossible__');
				document.getElementById('popup-button').style.display = 'none';
			} else {
				document.getElementById('popup-text').innerText = _t('__ToggleHint__', chrome.i18n.getMessage('__TemporarilyToggle__'));
				document.getElementById('popup-button').style.display = 'block';
				document.getElementById('popup-button').innerText = chrome.i18n.getMessage(response.isDisabled ? '__ShowLabel__' : '__HideLabel__');
			}
		});
	});
} 

//Set initial quick config values. Reads the rules and the tab address
// directly: the page script is injected only when the page finishes loading,
// so asking it made the Quick Setup vanish on the first open (27/11/2026).
function isConfigurablePage(url) {
	return /^https?:\/\//.test(String(url || ''));
}

function current_tab(callback) {
	chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
		var tab = tabs && tabs[0];
		if (!tab || !isConfigurablePage(tab.url)) {
			handleInvalidTab();
			return;
		}
		callback(tab, new URL(tab.url));
	});
}

function read_rules(callback) {
	chrome.storage.sync.get({current_state: envmarkerDefaultState()}, function(data) {
		var syncState = (data && data.current_state) || envmarkerDefaultState();
		chrome.storage.local.get(EnvManaged.MANAGED_KEY, function(local) {
			callback(syncState, local ? local[EnvManaged.MANAGED_KEY] : null);
		});
	});
}

function show_managed_note(rule) {
	var note = document.getElementById('managed-note');
	note.textContent = _t('__TeamManagedNote__',
		'The "' + rule.name + '" label on this page comes from ' +
		rule.managed.orgName + ' / ' + rule.managed.projectName +
		'. Team rules can only be changed in the web app.',
		[rule.name, rule.managed.orgName, rule.managed.projectName]);
	note.hidden = false;
	document.getElementById('quick-configuration').hidden = true;
}

function set_default_values() {
	current_tab(function(tab, url) {
		read_rules(function(syncState, managedState) {
			var managed = EnvMatcher.compile(EnvManaged.rulesFrom(managedState, Date.now()), 'managed');
			var local = EnvMatcher.compile(Array.isArray(syncState.env_settings) ? syncState.env_settings : [], 'local');
			var match = EnvMatcher.findMatch(managed, local, url.href, url.hostname);
			if (match && match.origin === 'managed') {
				// Team rules are edited in the web app, never copied into local rules.
				show_managed_note(match);
				return;
			}
			if (match) {
				document.getElementById('uuid').value = match.uuid || uuidv4();
				document.getElementById('name').value = match.name;
				document.getElementById('address').value = match.address;
				document.getElementById('color').value = String(match.color);
				document.getElementById('fontSize').value = match.fontSize || 'auto';
				document.getElementById('position').value = match.position;
				document.getElementById('add').value = chrome.i18n.getMessage('__Save__');
			} else {
				document.getElementById('uuid').value = uuidv4();
				document.getElementById('address').value = url.hostname;
				document.getElementById('name').value = url.hostname.replace(/\./g, '').toUpperCase();
				document.getElementById('color').value = randomRuleColor();
				document.getElementById('position').value = '1';
				document.getElementById('fontSize').value = 'auto';
			}
			document.getElementById('position').dispatchEvent(new Event('change'));
			document.getElementById('color').dispatchEvent(new Event('change'));
			add_colorpicker(document.getElementById('color'));
		});
	});
}

// Saves straight to storage; open pages redraw through storage.onChanged,
// and a page still loading picks the rule up when its script starts.
function saveData(event) {
	if (event) event.preventDefault();
	var config = {
		uuid: document.getElementById('uuid').value,
		name: document.getElementById('name').value,
		address: document.getElementById('address').value,
		color: document.getElementById('color').value,
		fontSize: document.getElementById('fontSize').value,
		position: document.getElementById('position').value
	};
	read_rules(function(syncState) {
		var next = EnvMatcher.upsertLocalRule(syncState.env_settings, config);
		if (!next) return;
		chrome.storage.sync.set({current_state: {
			last_update: new Date().getTime(),
			env_settings: next,
			hosted_file: syncState.hosted_file || '',
			auto_import: syncState.auto_import || 0
		}}, function() {
			if (chrome.runtime.lastError) return;
			window.close();
		});
	});
}

//Toggle button label
function toggle_label() {
	chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
		if (!tabs[0]) {
			handleInvalidTab();
			return;
		}

		chrome.tabs.sendMessage(tabs[0].id, {action: 'toggle'}, function(response) {
			if (chrome.runtime.lastError) {
				handleInvalidTab();
				return;
			}
			set_button_label();
		});
	});
}

//Open configuration screen
function open_configuration() {
	if (chrome.runtime.openOptionsPage) {
		chrome.runtime.openOptionsPage();
	} else {
		window.open(chrome.runtime.getURL('options.html'));
	}
}

// Update the updatePreview function and add event listeners
function updatePreview() {
	const colorInput = document.getElementById('color');
	const positionSelect = document.getElementById('position');
	const preview = document.querySelector('.preview-box');
	
	if (preview && colorInput) {
		let color = colorInput.value;
		// Ensure color has a proper format
		preview.style.setProperty('--preview-color', color);
		preview.setAttribute('data-position', positionSelect.value);
	}
}

function updateAlertMessages() {
	chrome.storage.sync.get('alert_messages', function(result) {
		var messages = result.alert_messages;
		var message_container = document.getElementById('notifications-container');
		message_container.innerHTML = '';
		message_container.appendChild(_updateAlertMessages(messages));
	});
}

var PROMO_DISMISSED_KEY = 'team_promo_dismissed';
var PROMO_DISMISSED = false;

function render_team_status(state) {
	var status = EnvManaged.describe(state, Date.now(), function(key, subs) {
		return chrome.i18n.getMessage(key, subs);
	});
	var el = document.getElementById('team-status');
	el.textContent = status.text;
	el.className = 'status-' + status.tone;
	var connected = !!(state && state.uid);
	var email = connected && state.config && state.config.account && state.config.account.email;
	var account = document.getElementById('account-email');
	account.hidden = !connected;
	account.textContent = email ? _t('__AccountConnectedAs__', 'Connected as ' + email, [email]) :
		_t('__AccountConnectedNoEmail__', 'Connected to your team account');
	// The account is optional: without it the popup is the community
	// extension as published, plus a dismissible card (then a footer link).
	document.getElementById('team-section').hidden = !connected;
	document.getElementById('team-promo').hidden = connected || PROMO_DISMISSED;
	document.getElementById('team-cta').hidden = connected || !PROMO_DISMISSED;
	// A revoked or expired session needs a new connection, not a retry.
	var needsReconnect = connected && state.status === 'error' && !state.config;
	document.getElementById('connect').hidden = !needsReconnect;
	document.getElementById('sync-now').hidden = !connected || needsReconnect;
}

function show_team_error() {
	var el = document.getElementById('team-status');
	el.textContent = _t('__TeamActionFailed__', 'The extension did not respond. Try again.');
	el.className = 'status-danger';
}

function open_app(path) {
	chrome.tabs.create({url: ENVMARKER_ENV.appOrigin + path});
	window.close();
}

function connect_team(event) {
	if (event) event.preventDefault();
	open_app('/extension/connect');
}

function open_web_app(event) {
	if (event) event.preventDefault();
	open_app('/dashboard');
}

function see_team_rules(event) {
	if (event) event.preventDefault();
	chrome.tabs.create({url: chrome.runtime.getURL('html/options.html#team')});
	window.close();
}

function dismiss_promo() {
	PROMO_DISMISSED = true;
	var item = {};
	item[PROMO_DISMISSED_KEY] = true;
	chrome.storage.local.set(item);
	document.getElementById('team-promo').hidden = true;
	document.getElementById('team-cta').hidden = false;
	document.getElementById('team-cta-learn').focus();
}

function disconnect_team() {
	var button = document.getElementById('disconnect');
	button.disabled = true;
	chrome.runtime.sendMessage({action: 'disconnectExtension'}, function(response) {
		var error = chrome.runtime.lastError;
		if (!error && response && response.state) {
			button.disabled = false;
			return render_team_status(response.state);
		}
		// The service worker did not answer: unlink from here instead, so
		// disconnecting never depends on it (found 25/11/2026).
		EnvManaged.disconnectHere().then(function(state) {
			button.disabled = false;
			render_team_status(state);
		}, function() {
			button.disabled = false;
			show_team_error();
		});
	});
}

function load_team_status() {
	chrome.storage.local.get([EnvManaged.MANAGED_KEY, PROMO_DISMISSED_KEY], function(data) {
		data = data || {};
		PROMO_DISMISSED = !!data[PROMO_DISMISSED_KEY];
		render_team_status(data[EnvManaged.MANAGED_KEY] || null);
	});
}

function sync_now() {
	var button = document.getElementById('sync-now');
	button.disabled = true;
	button.textContent = _t('__TeamSyncing__', 'Syncing…');
	chrome.runtime.sendMessage({action: 'syncManaged'}, function(response) {
		button.disabled = false;
		button.textContent = _t('__TeamSyncNow__', 'Sync now');
		if (chrome.runtime.lastError || !response || !response.state) return show_team_error();
		render_team_status(response.state);
	});
}

function set_marketing_links() {
	['team-learn', 'team-cta-learn'].forEach(function(id) {
		document.getElementById(id).href = ENVMARKER_MARKETING_URL;
	});
}

function set_initial_config() {
	set_marketing_links();
	var dismiss = document.getElementById('team-promo-dismiss');
	dismiss.setAttribute('aria-label', _t('__TeamNotNow__', 'Not now'));
	dismiss.title = _t('__TeamNotNow__', 'Not now');
	load_team_status();
	set_button_label();
	set_default_values();
	updatePreview();
	updateAlertMessages();
	_i18n();
	document.getElementById('go-to-options').addEventListener('click', open_configuration);
}

function handleInvalidTab() {
	document.getElementById('error-message').innerText = chrome.i18n.getMessage('__EnvMarkerNotAvailableError__');
	document.getElementById('popup-button').style.display = 'none';
	document.getElementById('hide-show').style.display = 'none';
	document.getElementById('quick-configuration').style.display = 'none';
}

initialize_colorpicker();
document.addEventListener('DOMContentLoaded', set_initial_config);
document.getElementById('popup-button').addEventListener('click', toggle_label);
document.getElementById('quick-configuration').addEventListener('submit', saveData);
document.getElementById('position').addEventListener('change', updatePreview);
document.getElementById('color').addEventListener('change', updatePreview);
document.getElementById('sync-now').addEventListener('click', sync_now);
document.getElementById('connect').addEventListener('click', connect_team);
document.getElementById('disconnect').addEventListener('click', disconnect_team);
document.getElementById('team-cta-link').addEventListener('click', connect_team);
document.getElementById('team-promo-connect').addEventListener('click', connect_team);
document.getElementById('team-promo-dismiss').addEventListener('click', dismiss_promo);
document.getElementById('open-web-app').addEventListener('click', open_web_app);
document.getElementById('see-team-rules').addEventListener('click', see_team_rules);
