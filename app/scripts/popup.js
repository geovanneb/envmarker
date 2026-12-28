//Set initial button label
function set_button_label() {
	chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
		if (!tabs[0]) {
			handleInvalidTab();
			return;
		}
		
		chrome.tabs.sendMessage(tabs[0].id, {action: 'isDisabled'}, function(response) {
			// No label to hide (no rule, page still loading, browser page):
			// the row stays hidden, so the first thing in the popup is
			// Quick configuration and not a "you can't" message (01/12/2026).
			var nothingToToggle = chrome.runtime.lastError || !response || response.isDisabled === 'notSet';
			document.getElementById('hide-show').hidden = !!nothingToToggle;
			if (nothingToToggle) {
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
	EnvState.read(envmarkerDefaultState(), function(syncState) {
		syncState = syncState || envmarkerDefaultState();
		chrome.storage.local.get(EnvManaged.MANAGED_KEY, function(local) {
			callback(syncState, local ? local[EnvManaged.MANAGED_KEY] : null);
		});
	});
}

var TEAM_RULE = null;  // the team rule labeling this page, your corner applied

function show_team_corner(rule) {
	var box = document.getElementById('team-corner');
	var teamPosition = rule.teamPosition !== undefined ? rule.teamPosition : rule.position;
	box.hidden = !EnvManaged.isRibbon(teamPosition);
	if (box.hidden) return;
	document.getElementById('team-corner-select').value = String(rule.position);
	document.getElementById('team-corner-reset').hidden = !rule.cornerOverride;
}

function save_team_corner(corner) {
	if (!TEAM_RULE) return;
	var hint = document.getElementById('team-corner-hint');
	var select = document.getElementById('team-corner-select');
	var previous = String(TEAM_RULE.position);
	select.disabled = true;
	hint.className = 'ui-text-meta';
	hint.textContent = _t('__CornerSaving__', 'Saving…');
	// Saved to the account (also in the web app); the sync that follows
	// moves the label on every open page.
	EnvManaged.setCorner(TEAM_RULE, corner).then(function() {
		var base = TEAM_RULE;
		var moved = corner !== null && String(corner) !== String(base.teamPosition);
		TEAM_RULE = Object.assign({}, base, {position: moved ? Number(corner) : base.teamPosition, cornerOverride: moved});
		show_team_corner(TEAM_RULE);
		hint.className = 'ui-text-meta';
		hint.textContent = _t('__CornerForYou__', 'Only for you, in all your browsers. The name and color stay your team’s.');
	}, function(error) {
		select.value = previous;
		hint.className = 'status-danger';
		hint.textContent = _t('__CornerNotSaved__', 'The corner was not saved. Try again.') +
			(error && error.message ? ' ' + error.message : '');
	}).then(function() {
		select.disabled = false;
	});
}

function show_managed_note(rule) {
	TEAM_RULE = rule;
	document.getElementById('managed-card').hidden = false;
	show_team_corner(rule);
	var note = document.getElementById('managed-note');
	note.textContent = _t('__TeamManagedNote__',
		'The "' + rule.name + '" label on this page comes from ' +
		rule.managed.orgName + ' / ' + rule.managed.projectName +
		'. Team rules can only be changed in the web app.',
		[rule.name, rule.managed.orgName, rule.managed.projectName]);
	document.getElementById('quick-configuration').hidden = true;
}

// The "i" next to the reminder box: hover or focus shows the explanation,
// a click keeps it open, Escape or a click elsewhere closes it.
function setup_reminder_info() {
	var button = document.getElementById('reminder-info');
	var tip = document.getElementById('reminder-hint');
	if (!button || !tip) return;
	button.setAttribute('aria-label', _t('__ReminderInfo__', 'About the reminder'));
	function set(open) {
		tip.classList.toggle('is-open', open);
		button.setAttribute('aria-expanded', String(open));
	}
	button.addEventListener('click', function(event) {
		event.stopPropagation();
		set(!tip.classList.contains('is-open'));
	});
	document.addEventListener('click', function(event) {
		if (event.target !== button && !tip.contains(event.target)) set(false);
	});
	document.addEventListener('keydown', function(event) {
		if (event.key === 'Escape' && tip.classList.contains('is-open')) set(false);
	});
}

// The reminder message, written here or on the options page (20/12/2026).
// The speech bubble opens the field; a filled bubble means there is one.
function paint_reminder() {
	var on = document.getElementById('reminder').checked;
	var field = document.getElementById('reminder-message');
	var button = document.getElementById('reminder-message-button');
	var message = field.value.trim();
	button.classList.toggle('has-message', !!message);
	button.classList.toggle('is-off', !on);
	button.title = message || _t('__ReminderMessage__', 'Reminder message (optional)');
	button.setAttribute('aria-label', _t('__ReminderMessage__', 'Reminder message (optional)'));
	document.getElementById('reminder-message-count').textContent = field.value.length + '/140';
	document.getElementById('reminder-off-note').hidden = on || !message;
}

function setup_reminder_message() {
	var button = document.getElementById('reminder-message-button');
	var row = document.getElementById('reminder-message-row');
	var field = document.getElementById('reminder-message');
	if (!button || !row || !field) return;
	field.placeholder = _t('__ReminderPlaceholder__', 'Changes here affect real customers.');
	button.addEventListener('click', function() {
		row.hidden = !row.hidden;
		button.setAttribute('aria-expanded', String(!row.hidden));
		if (!row.hidden) field.focus();
	});
	field.addEventListener('input', paint_reminder);
	document.getElementById('reminder').addEventListener('change', paint_reminder);
	paint_reminder();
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
				var reminder = match.reminder && typeof match.reminder === 'object' ? match.reminder : null;
				document.getElementById('reminder').checked = !!(reminder && reminder.enabled === true);
				document.getElementById('reminder-message').value = reminder && typeof reminder.message === 'string' ? reminder.message : '';
				paint_reminder();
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
	var remind = document.getElementById('reminder').checked;
	var reminder = _normalizeReminder({enabled: remind, message: document.getElementById('reminder-message').value});
	if (reminder) config.reminder = reminder;
	var failed = document.getElementById('save-error');
	failed.hidden = true;
	read_rules(function(syncState) {
		var next = EnvMatcher.upsertLocalRule(syncState.env_settings, config);
		if (!next) return;
		EnvState.write({
			last_update: new Date().getTime(),
			env_settings: next,
			hosted_file: syncState.hosted_file || '',
			auto_import: syncState.auto_import || 0
		}, function(error) {
			// Stay open and say it: a silent refusal looked like a dead button.
			if (error) { failed.hidden = false; return; }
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
var TEAM_LAUNCHED = false;  // EnvManaged.LAUNCH_KEY, set by the service worker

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
	var needsReconnect = connected && state.status === 'error' && !state.config;
	account.hidden = !connected || needsReconnect;
	account.textContent = email ? _t('__AccountConnectedAs__', 'Connected as ' + email, [email]) :
		_t('__AccountConnectedNoEmail__', 'Connected to your team account');
	// The account is optional: without it the popup is the community
	// extension as published, plus a dismissible card (then a footer link).
	var offer = !connected && EnvManaged.teamUiVisible(TEAM_LAUNCHED, connected);
	document.getElementById('team-section').hidden = !connected;
	document.getElementById('team-promo').hidden = !offer || PROMO_DISMISSED;
	document.getElementById('team-cta').hidden = !offer || !PROMO_DISMISSED;
	document.getElementById('help-link').hidden = !EnvManaged.teamUiVisible(TEAM_LAUNCHED, connected);
	// A revoked or expired session needs a new connection, not a retry.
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

function load_team_status() {
	chrome.storage.local.get([EnvManaged.MANAGED_KEY, PROMO_DISMISSED_KEY, EnvManaged.LAUNCH_KEY], function(data) {
		data = data || {};
		PROMO_DISMISSED = !!data[PROMO_DISMISSED_KEY];
		TEAM_LAUNCHED = data[EnvManaged.LAUNCH_KEY] === true;
		render_team_status(data[EnvManaged.MANAGED_KEY] || null);
		clear_new_badge();
	});
}

// Opening the popup is seeing the news: the "NEW" badge goes away for good
// (until the next announcement).
function clear_new_badge() {
	if (typeof EnvWhatsNew === 'undefined') return;
	var item = {};
	item[EnvWhatsNew.BADGE_SEEN_KEY] = EnvWhatsNew.ANNOUNCEMENT_ID;
	chrome.storage.local.set(item);
	var action = chrome.action || chrome.browserAction;
	if (action && action.setBadgeText) action.setBadgeText({text: ''});
}

// Re-read local state if the flag changes while the popup is still open.
if (chrome.storage.onChanged) {
	chrome.storage.onChanged.addListener(function(changes, area) {
		if (area === 'local' && (changes[EnvManaged.LAUNCH_KEY] || changes[EnvManaged.MANAGED_KEY])) {
			load_team_status();
		}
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

// Tagged (utm_*) so the site counts clicks from each spot of the popup;
// the extension itself measures nothing.
function set_marketing_links() {
	document.getElementById('team-learn').href = EnvWhatsNew.siteUrl(ENVMARKER_MARKETING_URL + '/', 'popup_card');
	document.getElementById('team-cta-learn').href = EnvWhatsNew.siteUrl(ENVMARKER_MARKETING_URL + '/', 'popup_footer');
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
// QA 01/12/2026: the popup is at most 440px wide, and the Color field sits
// in its right half, so the picker opening to the right was cut off. In
// the popup it opens below the field, a bit smaller, inside the popup.
jscolor.presets.default.position = 'bottom';
jscolor.presets.default.width = 160;
jscolor.presets.default.height = 110;
document.addEventListener('DOMContentLoaded', set_initial_config);
document.getElementById('popup-button').addEventListener('click', toggle_label);
document.getElementById('quick-configuration').addEventListener('submit', saveData);
document.getElementById('position').addEventListener('change', updatePreview);
setup_reminder_info();
setup_reminder_message();
document.getElementById('color').addEventListener('change', updatePreview);
document.getElementById('sync-now').addEventListener('click', sync_now);
document.getElementById('connect').addEventListener('click', connect_team);
document.getElementById('team-cta-link').addEventListener('click', connect_team);
document.getElementById('team-promo-connect').addEventListener('click', connect_team);
document.getElementById('team-promo-dismiss').addEventListener('click', dismiss_promo);
document.getElementById('open-web-app').addEventListener('click', open_web_app);
document.getElementById('see-team-rules').addEventListener('click', see_team_rules);
document.getElementById('team-corner-select').addEventListener('change', function(event) { save_team_corner(event.target.value); });
document.getElementById('team-corner-reset').addEventListener('click', function() {
	save_team_corner(null);
	document.getElementById('team-corner-select').focus();
});
