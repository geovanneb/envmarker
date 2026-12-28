var pendingOptionsSave = null;

// saves options to chrome.storage
function save_options() {
	// Include hidden rows and keep the snapshot taken before the async write.
	var rules = _allRules();
	var snapshot = EnvRuleList.snapshot(rules);
	var configs_array = rules.filter(function(rule) {
		return rule.uuid && rule.name && rule.address && rule.color && rule.position;
	}).map(function(rule) {
		if (!rule.reminder) delete rule.reminder;
		return rule;
	});

	var hosted_file = document.getElementById("hosted-file") && document.getElementById("hosted-file").value;
	var auto_import = document.getElementById("auto-import") && document.getElementById("auto-import").checked ? 1 : 0;

	var stamp = Date.now();
	// Keep edits made after Save. The sync notification may arrive before
	// or after the callback. Only skip an exact echo of a complete list.
	pendingOptionsSave = configs_array.length === rules.length ?
		{stamp: stamp, snapshot: snapshot, hosted: hosted_file, auto: auto_import} : null;
	EnvState.write({
		last_update: stamp,
		env_settings: configs_array,
		hosted_file: hosted_file,
		auto_import: auto_import
	}, function(error) {
		if (error && pendingOptionsSave && pendingOptionsSave.stamp === stamp) pendingOptionsSave = null;
		if (!error) {
			LIST.baseline = snapshot;
			refresh_list();
		}
		var status = document.getElementById('status');
		var result = error ? 'error' : 'success';
		status.classList.remove('error', 'success');
		status.classList.add(result);
		setTimeout(function() { status.classList.remove(result); }, 1200);
	});
}

// restore settings stored in chrome.storage.
function restore_options(fromSync) {
	updateAlertMessages();

	_i18n();

	EnvState.read(
	  envmarkerDefaultState(),
	  function (state) {
		var items = state;
		if (fromSync === true && pendingOptionsSave) {
			var saved = pendingOptionsSave;
			pendingOptionsSave = null;
			if (state.last_update === saved.stamp && state.hosted_file === saved.hosted &&
				state.auto_import === saved.auto && EnvRuleList.snapshot(state.env_settings) === saved.snapshot) return;
		}
  
		_renderRows(items.env_settings);
		apply_filter(true);
  
		document.getElementById('hosted-file').value =
		  state && state.hosted_file
			? state.hosted_file
			: "";
		document.getElementById('auto-import').checked =
		  state && state.auto_import
			? state.auto_import
			: 0;
		document.getElementById('hosted-migration').hidden = !(state.auto_import && state.hosted_file && !_validateURL(state.hosted_file));
	  }
	);
} 

function updateAlertMessages() {
	chrome.storage.sync.get('alert_messages', function(result) {
		var messages = result.alert_messages;
		var message_container = document.getElementById('notifications-container');
		message_container.innerHTML = '';
		message_container.appendChild(_updateAlertMessages(messages));
	});
}
  
// Multiple Firefox options tabs can share one extension process. Refresh
// a hidden table once on return, reading the latest state at that point.
var optionsRefreshPending = false;
document.addEventListener('visibilitychange', function() {
	if (optionsRefreshPending && document.visibilityState === 'visible') {
		optionsRefreshPending = false;
		restore_options(true);
	}
});

chrome.storage.onChanged.addListener(function(changes, namespace) {
	if (namespace === 'sync' && changes.current_state) {
		optionsRefreshPending = document.visibilityState === 'hidden';
		if (!optionsRefreshPending) restore_options(true);
	}
	if (namespace === 'local' && changes[EnvManaged.LAUNCH_KEY]) {
		TEAM_LAUNCHED = changes[EnvManaged.LAUNCH_KEY].newValue === true;
		if (!changes[EnvManaged.MANAGED_KEY]) render_team_section(TEAM_STATE);
	}
	if (namespace === 'local' && changes[EnvManaged.MANAGED_KEY]) {
		render_team_section(changes[EnvManaged.MANAGED_KEY].newValue);
	}
	if (namespace === 'local' && changes[EnvManaged.REMOTE_CONSENT_KEY]) load_remote_consent();
});

// Firefox only: Remote Config is on unless turned off here or in the
// browser's data collection dialog (see EnvManaged.readRemoteConsent).
var BUILT_IN_CONSENT = false;  // Firefox 140+: the browser keeps its own switch

function load_remote_consent() {
	var section = document.getElementById('remote-consent-section');
	if (!EnvManaged.needsRemoteConsent(chrome.runtime.getManifest && chrome.runtime.getManifest())) {
		section.hidden = true;
		return Promise.resolve();
	}
	section.hidden = false;
	var box = document.getElementById('remote-consent');
	return EnvManaged.readRemoteConsent().then(function(choice) {
		BUILT_IN_CONSENT = choice.builtIn;
		box.checked = choice.allowed;
		box.disabled = false;
	}, function(error) {
		box.checked = false;
		box.disabled = true;
		console.warn('Environment Marker: could not read the Firebase choice.', error);
	});
}

function save_remote_consent(event) {
	var box = event.target;
	var on = box.checked === true;
	var store = function() {
		var item = {};
		item[EnvManaged.REMOTE_CONSENT_KEY] = on;
		chrome.storage.local.set(item);
	};
	if (!BUILT_IN_CONSENT) return store();
	// Firefox 140+: keep the browser's switch in step. Turning it on asks
	// the browser (inside this click); a refusal leaves the box unchecked.
	// Runs in a click handler: Firefox only shows its prompt for user input.
	var request = {data_collection: [EnvManaged.DATA_COLLECTION]};
	var refused = function(error) {
		if (error) console.warn('Environment Marker: data collection request failed:', error.message || error);
		box.checked = false;
	};
	if (on) {
		try {
			chrome.permissions.request(request, function(granted) {
				var error = chrome.runtime.lastError;
				if (error || !granted) return refused(error);
				store();
			});
		} catch (e) {
			refused(e);
		}
	} else {
		try {
			chrome.permissions.remove(request, function() {
				var error = chrome.runtime.lastError;
				if (error) console.warn('Environment Marker: data collection removal failed:', error.message || error);
				store();
			});
		} catch (e) {
			store();
		}
	}
}

// Add more button action. The new row must be visible: search and filter
// are cleared, and the row gets the focus.
function add_more() {
	var row = createRuleRow({
		color: randomRuleColor(),
		fontSize: 'auto',
		position: 1
	});
	_appendRuleRow(document.getElementById('tbody'), row);
	add_colorpicker(row);
	updatePreview(row);
	setupPreviewListeners(row);
	_clearSearchAndFilter();
	if (row.scrollIntoView) row.scrollIntoView({block: 'center'});
	row.querySelector('.name').focus();
}

// Builds one rule row for restored and new rules. Rule values (which may come
// from an imported or hosted file) are assigned as DOM properties, never
// parsed as HTML.
function createRuleRow(rule, deferPicker) {
	var row = document.createElement('tr');
	function cell() {
		var td = document.createElement('td');
		row.appendChild(td);
		return td;
	}
	function input(className, value) {
		var el = document.createElement('input');
		el.className = className;
		el.value = value || '';
		return el;
	}
	var color = String(rule.color || '');
	if (/^[0-9a-f]{6}$/i.test(color)) color = hexToRgba(color);

	function named(el, key, fallback) {
		el.setAttribute('aria-label', _t(key, fallback));
		return el;
	}
	var uuid = rule.uuid || uuidv4();
	row.dataset.uuid = uuid;
	var select = document.createElement('input');
	select.type = 'checkbox';
	select.className = 'rule-select';
	var selectCell = cell();
	selectCell.className = 'col-select';
	selectCell.appendChild(select);

	var nameCell = cell();
	var id = input('uuid', uuid);
	id.type = 'hidden';
	nameCell.appendChild(id);
	nameCell.appendChild(named(input('name', rule.name), '__Name__', 'Name'));
	cell().appendChild(named(input('address', rule.address), '__URL__', 'URL'));
	var colorInput = named(input('color', color), '__Color__', 'Color');
	// Large lists only need a full picker for the field being edited.
	if (deferPicker) {
		colorInput.style.borderLeft = '12px solid ' + color;
		function installPicker() {
			colorInput.removeEventListener('pointerdown', installPicker);
			colorInput.removeEventListener('focus', installPicker);
			colorInput.style.borderLeft = '';
			colorInput.setAttribute('data-jscolor', '');
			add_colorpicker(row);
		}
		colorInput.addEventListener('pointerdown', installPicker);
		colorInput.addEventListener('focus', installPicker);
	} else {
		colorInput.setAttribute('data-jscolor', '');
	}
	cell().appendChild(colorInput);

	var fontSelect = document.createElement('select');
	fontSelect.className = 'font-size';
	['auto'].concat(Array.from({length: 12}, function(_, i) { return (i + 1) * 5 + 'px'; }))
		.forEach(function(size) {
			var option = document.createElement('option');
			option.value = size;
			option.textContent = size === 'auto' ? 'Auto' : size;
			fontSelect.appendChild(option);
		});
	named(fontSelect, '__FontSize__', 'Font size');
	fontSelect.value = rule.fontSize || 'auto';
	if (!fontSelect.value) fontSelect.value = 'auto';
	cell().appendChild(fontSelect);

	var positionCell = cell();
	select = document.createElement('select');
	select.className = 'position';
	['__TopRight__', '__TopLeft__', '__BottomRight__', '__BottomLeft__', '__Moldure__']
		.forEach(function(key, index) {
			var option = document.createElement('option');
			option.value = String(index + 1);
			option.textContent = chrome.i18n.getMessage(key);
			select.appendChild(option);
		});
	named(select, '__Position__', 'Position');
	select.value = String(rule.position || 1);
	if (!select.value) select.value = '1';
	// Select and its preview side by side, in one container.
	var container = document.createElement('div');
	container.className = 'position-container';
	container.appendChild(select);
	var preview = document.createElement('div');
	preview.className = 'position-preview';
	preview.setAttribute('data-position', select.value);
	preview.setAttribute('aria-hidden', 'true');
	var box = document.createElement('div');
	box.className = 'preview-box';
	['preview-ribbon', 'preview-moldure'].forEach(function(className) {
		var div = document.createElement('div');
		div.className = className;
		box.appendChild(div);
	});
	preview.appendChild(box);
	container.appendChild(preview);
	positionCell.appendChild(container);

	var reminderCell = cell();
	reminderCell.className = 'col-reminder';
	_reminderCell(row, rule, reminderCell);

	var button = document.createElement('button');
	button.type = 'button';
	button.className = 'delete rule-remove';
	var mark = document.createElement('span');
	mark.setAttribute('aria-hidden', 'true');
	mark.textContent = '×';
	button.appendChild(mark);
	var removeCell = cell();
	removeCell.className = 'col-remove';
	removeCell.appendChild(button);
	_labelRow(row);
	return row;
}

function _appendRuleRow(body, row) {
	body.appendChild(row);
}

function _readReminder(row) {
	var toggle = row.querySelector('.reminder-enabled');
	var message = row.querySelector('.reminder-message');
	return _normalizeReminder({
		enabled: !!(toggle && toggle.checked),
		message: message ? message.value : ''
	});
}

// Environment reminder cell (REM-01, compact since 20/12/2026): the switch
// and a speech bubble in the rule's own row. The bubble opens the optional
// message; a filled bubble means the rule has one. The explanation is said
// once, behind the "i" in the column title.
function _reminderCell(row, rule, cell) {
	var stored = _normalizeReminder(rule.reminder);
	var wrapper = document.createElement('div');
	wrapper.className = 'reminder-cell';
	var wrap = document.createElement('label');
	wrap.className = 'reminder-switch';
	var toggle = document.createElement('input');
	toggle.type = 'checkbox';
	toggle.className = 'reminder-enabled';
	toggle.setAttribute('role', 'switch');
	toggle.checked = !!(stored && stored.enabled);
	var track = document.createElement('span');
	track.className = 'reminder-track';
	track.setAttribute('aria-hidden', 'true');
	wrap.appendChild(toggle);
	wrap.appendChild(track);
	wrapper.appendChild(wrap);

	// Kept while the reminder is off, so turning it on brings it back.
	var message = document.createElement('input');
	message.type = 'hidden';
	message.className = 'reminder-message';
	message.value = stored ? stored.message : '';
	wrapper.appendChild(message);

	var bubble = document.createElement('button');
	bubble.type = 'button';
	bubble.className = 'reminder-bubble-button';
	bubble.setAttribute('aria-haspopup', 'dialog');
	bubble.setAttribute('aria-expanded', 'false');
	bubble.setAttribute('aria-controls', 'reminder-bubble');
	bubble.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">' +
		'<path class="bubble-line" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M4 5h16v11H9l-5 4z"/>' +
		'<path class="bubble-fill" fill="currentColor" d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9.4L4.6 20.8A1 1 0 0 1 3 20V5a1 1 0 0 1 1-1zm4 5v2h8V9zm0 3v2h5v-2z"/></svg>';
	wrapper.appendChild(bubble);
	cell.appendChild(wrapper);
}

// Names in the labels of a row's controls, so a screen reader in a long
// list hears which rule a switch or a checkbox belongs to.
function _labelRow(row) {
	var name = row.querySelector('.name').value || _t('__Name__', 'Name');
	row.querySelector('.rule-select').setAttribute('aria-label', _t('__SelectRule__', 'Select ' + name, [name]));
	row.querySelector('.reminder-enabled').setAttribute('aria-label', _t('__ReminderOfRule__', 'Reminder for ' + name, [name]));
	row.querySelector('.rule-remove').setAttribute('aria-label', _t('__RemoveRuleNamed__', 'Remove ' + name, [name]));
	row.querySelector('.rule-remove').title = _t('__RemoveRule__', 'Remove rule');
	_paintReminder(row);
}

function _paintReminder(row) {
	var on = row.querySelector('.reminder-enabled').checked;
	var message = row.querySelector('.reminder-message').value.trim();
	var bubble = row.querySelector('.reminder-bubble-button');
	var name = row.querySelector('.name').value || _t('__Name__', 'Name');
	bubble.classList.toggle('has-message', !!message);
	bubble.classList.toggle('is-off', !on);
	bubble.title = message || _t('__ReminderWriteMessage__', 'Write a reminder message for ' + name, [name]);
	bubble.setAttribute('aria-label', message ?
		_t('__ReminderMessageIs__', 'Reminder message for ' + name + ': ' + message, [name, message]) :
		_t('__ReminderWriteMessage__', 'Write a reminder message for ' + name, [name]));
}

function _previewReminder(row) {
	if (typeof EnvReminder === 'undefined') return;
	var name = row.querySelector('.name');
	var color = row.querySelector('.color');
	var message = row.querySelector('.reminder-message');
	var value = color ? color.value : '';
	if (/^[0-9a-f]{6}$/i.test(value)) value = hexToRgba(value);
	var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
	EnvReminder.show(document, {
		name: name && name.value ? name.value : _t('__Name__', 'Name'),
		color: value,
		message: message ? message.value : '',
		hostname: '',
		reducedMotion: reduced,
		translate: _translate
	});
}

// download the current settings as json
function exportSettings() {
	EnvState.read({env_settings: []}, function(state) {
		var items = state;
		var a = document.createElement('a');
		a.setAttribute('href', 'data:text/plain;charset=utf-8,'+encodeURIComponent(JSON.stringify(items.env_settings)));
		a.setAttribute('download', 'envmarker.json');
		a.click();
	});
}

// import settings from a file
function importSettings(e) {
	var f = e.target.files[0];
	if (f) {
		var r = new FileReader();
		r.onload = function(e) { 
			var newconfig = e.target.result;
			var status = document.getElementById('local-import-status');
			
			try {
				// Try to parse the JSON first to validate it
				const parsedConfig = JSON.parse(newconfig);
				
				EnvState.read(envmarkerDefaultState(), function(state) {
					var ENV_SETTINGS = state.env_settings;
					var HOSTED_FILE = document.getElementById('hosted-file').value;
					// Stored as 1/0 like everywhere else (the checkbox gives a boolean).
					var AUTO_IMPORT = document.getElementById('auto-import').checked ? 1 : 0;

					try {
						_mergeSettings(parsedConfig, ENV_SETTINGS, HOSTED_FILE, AUTO_IMPORT, onImported);
					} catch (invalid) {
						onImported(invalid);
					}
					function onImported(error) {
						if (error) {
							status.classList.add('error-parsing-json');
							setTimeout(function() { status.classList.remove('error-parsing-json'); }, 1500);
							return;
						}
						status.classList.add('success');
						setTimeout(function() {
							status.classList.remove('success');
							location.reload();
						}, 1500);
					}
				});
			} catch(e) {
				status.classList.add('error-parsing-json');
				setTimeout(function() {
					status.classList.remove('error-parsing-json');
				}, 1500);
			}
		}
		r.readAsText(f);
	} else { 
		var status = document.getElementById('local-import-status');
		status.classList.add('error');
		setTimeout(function() {
			status.classList.remove('error');
		}, 1500);
	}
}

// import file hosted on the Internet
function importHostedFile() {
	var url = document.getElementById('hosted-file').value;
	document.getElementById('hosted-file').disabled = true;
	document.getElementById('btn-import').disabled = true;
	document.getElementById('auto-import').disabled = true;
	var status = document.getElementById('import-status');
	status.classList.add('loading');

	if (_validateURL(url)) {
		fetch(url)
		.then(res => { if (!res.ok) throw new Error('Download failed.'); return res.json(); })
		.then((out) => {
		  	EnvState.read(envmarkerDefaultState(), function(state) {
				var ENV_SETTINGS = state.env_settings;
				var HOSTED_FILE = document.getElementById('hosted-file').value;
				var AUTO_IMPORT = document.getElementById("auto-import") && document.getElementById("auto-import").checked ? 1 : 0;

				var done = function(error){
					// Update status to let user know options were saved.
					var status = document.getElementById('import-status');
					status.classList.remove('loading');
					if (error) {
						status.classList.add('error');
						setTimeout(function() { status.classList.remove('error'); }, 1500);
						document.getElementById('hosted-file').disabled = false;
						document.getElementById('btn-import').disabled = false;
						document.getElementById('auto-import').disabled = false;
						return;
					}
					status.classList.add('success');
					setTimeout(function() {
						status.classList.remove('success');
						location.reload();
					}, 1500);
				};
				try {
					_mergeSettings(out, ENV_SETTINGS, HOSTED_FILE, AUTO_IMPORT, done);
				} catch (invalid) {
					done(invalid);
				}
			});
		})
		.catch(err => { 		
			// Update status to let user know options were saved.
			var status = document.getElementById('import-status');
			status.classList.remove('loading');
			status.classList.add('error');
			setTimeout(function() {
				status.classList.remove('error');
			}, 1500);
			document.getElementById('hosted-file').disabled = false;
			document.getElementById('btn-import').disabled = false;
			document.getElementById('auto-import').disabled = false;		
		});
	} else {
		var status = document.getElementById('import-status');
		status.classList.remove('loading');
		status.classList.add('error-url');
		setTimeout(function() {
			status.classList.remove('error-url');
		}, 1500);
		document.getElementById('hosted-file').disabled = false;
		document.getElementById('btn-import').disabled = false;
		document.getElementById('auto-import').disabled = false;
	}
}

// Update the updatePreview function and add event listeners
function updatePreview(row) {
	const colorInput = row.querySelector('.color');
	const positionSelect = row.querySelector('.position');
	const preview = row.querySelector('.position-preview');
	
	if (preview && colorInput) {
		var color = colorInput.value;
		if (color.length === 6) {
			color = hexToRgba(color);
		}
		
		preview.style.setProperty('--preview-color', color);
		preview.setAttribute('data-position', positionSelect.value);
	}
}

// Add function to set up preview listeners for a row
function setupPreviewListeners(row) {
	const colorInput = row.querySelector('.color');
	const positionSelect = row.querySelector('.position');

	if (colorInput) {
		colorInput.addEventListener('change', () => updatePreview(row));
	}
	if (positionSelect) {
		positionSelect.addEventListener('change', () => updatePreview(row));
	}
}

// Team account and the two rule tabs (EXT-01). Without an account nothing
// changes: no tabs, the community page plus the optional team section.
var TEAM_STATE = null;
var TEAM_LAUNCHED = false;  // EnvManaged.LAUNCH_KEY, set by the service worker
var CORNER_KEYS = {
	1: ['__TopRight__', 'Top right'], 2: ['__TopLeft__', 'Top left'],
	3: ['__BottomRight__', 'Bottom right'], 4: ['__BottomLeft__', 'Bottom left'],
	5: ['__Moldure__', 'Frame']
};

function open_app(path, event) {
	if (event) event.preventDefault();
	window.open(ENVMARKER_ENV.appOrigin + path, '_blank', 'noopener');
}

function _translate(key, subs) { return chrome.i18n.getMessage(key, subs); }

function _el(tag, className, text) {
	var el = document.createElement(tag);
	if (className) el.className = className;
	if (text !== undefined) el.textContent = text;
	return el;
}

/**
 * Corner column of a team rule. A ribbon gets a picker: each person may
 * move it to another corner of their screen (saved to their account, so
 * the web app and their other browsers follow). The rest of the label is
 * the team's; a frame cannot move.
 */
// The last corner message, kept across the redraw the sync triggers.
var CORNER_NOTE = null;

function _teamCornerCell(org, project, rule) {
	var key = org.orgId + '/' + project.projectId + '/' + rule.ruleId;
	var cell = _el('td');
	var team = CORNER_KEYS[rule.position] || CORNER_KEYS[1];
	var teamText = _t(team[0], team[1]);
	var size = rule.fontSize && rule.position !== 5 ? ' · ' + rule.fontSize + 'px' : '';
	if (!EnvManaged.isRibbon(rule.position)) {
		cell.textContent = teamText + size;
		return cell;
	}
	var select = _el('select', 'team-corner-picker');
	select.setAttribute('aria-label', _t('__CornerOf__', 'Corner of ' + rule.name + ' on my screen', [rule.name]));
	var teamOption = _el('option', null, _t('__CornerTeamOption__', 'Team’s corner (' + teamText + ')', [teamText]));
	teamOption.value = '';
	select.appendChild(teamOption);
	[2, 1, 4, 3].forEach(function(corner) {
		if (corner === rule.position) return;
		var option = _el('option', null, _t(CORNER_KEYS[corner][0], CORNER_KEYS[corner][1]));
		option.value = String(corner);
		select.appendChild(option);
	});
	select.value = rule.myPosition ? String(rule.myPosition) : '';
	cell.appendChild(select);
	if (size) cell.appendChild(_el('span', 'ui-text-meta', size));
	var status = _el('p', 'ui-text-meta team-corner-status');
	status.setAttribute('role', 'status');
	if (CORNER_NOTE && CORNER_NOTE.key === key) {
		status.className = CORNER_NOTE.className;
		status.textContent = CORNER_NOTE.text;
	}
	cell.appendChild(status);
	// Writes to this rule's status, also after the table was redrawn.
	var note = function(className, text) {
		CORNER_NOTE = {key: key, className: className, text: text};
		[].forEach.call(document.querySelectorAll('.team-corner-status'), function(el) {
			if (el.getAttribute('data-rule') === key) { el.className = className; el.textContent = text; }
		});
	};
	status.setAttribute('data-rule', key);
	select.addEventListener('change', function() {
		var previous = rule.myPosition ? String(rule.myPosition) : '';
		var corner = select.value ? Number(select.value) : null;
		select.disabled = true;
		note('ui-text-meta team-corner-status', _t('__CornerSaving__', 'Saving…'));
		EnvManaged.setCorner({
			position: rule.position,
			teamPosition: rule.position,
			managed: {orgId: org.orgId, projectId: project.projectId, ruleId: rule.ruleId}
		}, corner).then(function() {
			// The sync that follows re-renders this table with the new corner.
			note('ui-text-meta team-corner-status', _t('__CornerForYou__', 'Only for you, in all your browsers. The name and color stay your team’s.'));
		}, function(error) {
			select.value = previous;
			note('status-danger team-corner-status', _t('__CornerNotSaved__', 'The corner was not saved. Try again.') +
				(error && error.message ? ' ' + error.message : ''));
		}).then(function() {
			select.disabled = false;
		});
	});
	return cell;
}

function _teamRuleCount(state) {
	var orgs = state && state.config && state.config.organizations || [];
	return orgs.reduce(function(sum, org) {
		return sum + org.projects.reduce(function(n, p) { return n + p.rules.length; }, 0);
	}, 0);
}

function _formatTime(ms) {
	try { return new Date(ms).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}); }
	catch (e) { return new Date(ms).toISOString(); }
}

/** Read-only list of the team's rules, grouped by team and project. */
function render_team_rules(state) {
	var list = document.getElementById('team-rules-list');
	list.replaceChildren();
	var orgs = state && state.config && state.config.organizations || [];
	var fresh = state && EnvManaged.isFresh(state, Date.now());
	var status = document.getElementById('team-rules-status');
	// Rules that are listed but not applied must say so (expired or revoked).
	status.textContent = fresh || !state || !state.uid ? '' :
		EnvManaged.describe(state, Date.now(), _translate).text;
	status.className = fresh ? 'ui-text-meta' : 'status-warning';
	orgs.forEach(function(org) {
		org.projects.forEach(function(project) {
			if (!project.rules.length) return;
			var group = _el('section', 'team-rules-group');
			var header = _el('div', 'team-rules-group-header');
			header.appendChild(_el('h3', null, org.name + ' · ' + project.name));
			// Straight to the project where these rules are edited.
			var edit = _el('a', 'text-link', _t('__EditProjectInApp__', 'Edit in the web app'));
			edit.href = ENVMARKER_ENV.appOrigin + '/orgs/' + encodeURIComponent(org.orgId) +
				'/projects/' + encodeURIComponent(project.projectId);
			edit.target = '_blank';
			edit.rel = 'noopener noreferrer';
			edit.setAttribute('aria-label', _t('__EditProjectInApp__', 'Edit in the web app') + ': ' + org.name + ' · ' + project.name);
			header.appendChild(edit);
			group.appendChild(header);
			var table = _el('table', 'team-rules-table');
			var head = _el('tr');
			[['__ColumnLabel__', 'Label'], ['__ColumnMatches__', 'Matches'], ['__Position__', 'Corner']].forEach(function(col) {
				var th = _el('th', null, _t(col[0], col[1]));
				th.scope = 'col';
				head.appendChild(th);
			});
			var thead = _el('thead');
			thead.appendChild(head);
			table.appendChild(thead);
			var body = _el('tbody');
			project.rules.forEach(function(rule) {
				var row = _el('tr');
				var label = _el('td');
				var chip = _el('span', 'rule-chip');
				chip.style.backgroundColor = '#' + rule.color;
				chip.setAttribute('aria-hidden', 'true');
				label.appendChild(chip);
				label.appendChild(_el('span', 'rule-name', rule.name));
				if (rule.reminder && rule.reminder.enabled === true) {
					label.appendChild(_el('span', 'rule-reminder', _t('__ReminderOn__', 'Reminder on')));
				}
				row.appendChild(label);
				var regex = rule.address.indexOf('regex:') === 0;
				var target = regex ? rule.address.slice(6) : rule.address;
				row.appendChild(_el('td', null, regex ?
					_t('__MatchHostRegex__', 'Hostname or URL matches ' + target, [target]) :
					_t('__MatchUrlContains__', 'URL contains ' + target, [target])));
				row.appendChild(_teamCornerCell(org, project, rule));
				body.appendChild(row);
			});
			table.appendChild(body);
			group.appendChild(table);
			list.appendChild(group);
		});
	});
	document.getElementById('team-rules-empty').hidden = _teamRuleCount(state) > 0;
}

function _setTabsEnabled(enabled) {
	var local = document.getElementById('panel-local');
	var team = document.getElementById('panel-team');
	document.getElementById('rule-tabs').hidden = !enabled;
	document.getElementById('local-hint').hidden = !enabled;
	if (enabled) {
		local.setAttribute('role', 'tabpanel');
		local.setAttribute('aria-labelledby', 'tab-local');
		team.setAttribute('role', 'tabpanel');
		team.setAttribute('aria-labelledby', 'tab-team');
	} else {
		// No account: one page, as in the community version.
		local.removeAttribute('role');
		local.removeAttribute('aria-labelledby');
		local.hidden = false;
		team.hidden = true;
	}
}

/** Shows one tab panel. ARIA tabs pattern: roving tabindex, arrow keys. */
function select_tab(which, focus) {
	['local', 'team'].forEach(function(name) {
		var on = name === which;
		var tab = document.getElementById('tab-' + name);
		tab.setAttribute('aria-selected', String(on));
		tab.tabIndex = on ? 0 : -1;
		document.getElementById('panel-' + name).hidden = !on;
		if (on && focus) tab.focus();
	});
}

function _onTabKey(event) {
	var order = ['local', 'team'];
	var current = order.indexOf(event.currentTarget.id.replace('tab-', ''));
	var next = {ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: order.length - 1}[event.key];
	if (next === undefined) return;
	event.preventDefault();
	select_tab(order[(next + order.length) % order.length], true);
}

function update_local_count() {
	if (!document.getElementById('count-local')) return;
	document.getElementById('count-local').textContent =
		'(' + document.querySelectorAll('#tbody tr').length + ')';
}

// Import/Export is where people share rules with colleagues by hand: the
// moment a team account saves them work. Shown after the launch, never to a
// connected browser. The link is tagged so the app counts the clicks.
function render_share_offer(connected) {
	var offer = document.getElementById('team-share-offer');
	if (!offer) return;
	offer.hidden = !(TEAM_LAUNCHED === true && !connected);
	document.getElementById('team-share-trial').href = EnvWhatsNew.trialUrl(ENVMARKER_ENV.appOrigin, 'export');
}

function render_team_section(state) {
	TEAM_STATE = state || null;
	var connected = !!(state && state.uid);
	document.getElementById('account-card').hidden = !connected;
	document.getElementById('team-section').hidden = !EnvManaged.teamUiVisible(TEAM_LAUNCHED, connected) || connected;
	document.getElementById('help-link').hidden = !EnvManaged.teamUiVisible(TEAM_LAUNCHED, connected);
	render_share_offer(connected);
	_setTabsEnabled(connected);
	if (!connected) {
		var status = EnvManaged.describe(state, Date.now(), _translate);
		document.getElementById('team-status').textContent = status.text;
		return;
	}
	var needsReconnect = state.status === 'error' && !state.config;
	document.getElementById('account-email').hidden = needsReconnect;
	document.getElementById('account-sync').hidden = needsReconnect;
	document.getElementById('account-reconnect').hidden = !needsReconnect;
	var email = state.config && state.config.account && state.config.account.email;
	document.getElementById('account-email').textContent = email ?
		_t('__AccountConnectedAs__', 'Connected as ' + email, [email]) :
		_t('__AccountConnectedNoEmail__', 'Connected to your team account');
	var described = EnvManaged.describe(state, Date.now(), _translate);
	var accountStatus = document.getElementById('account-status');
	accountStatus.textContent = described.text + (state.syncedAt ?
		' ' + _t('__LastSynced__', 'Last synced ' + _formatTime(state.syncedAt) + '.', [_formatTime(state.syncedAt)]) : '');
	accountStatus.className = 'status-' + described.tone;
	var orgs = state.config && state.config.organizations || [];
	document.getElementById('count-team').textContent =
		(orgs.length === 1 ? '· ' + orgs[0].name + ' ' : '') + '(' + _teamRuleCount(state) + ')';
	update_local_count();
	render_team_rules(state);
	if (!document.querySelector('#rule-tabs [aria-selected="true"]')) select_tab('local');
	var active = document.querySelector('#rule-tabs [aria-selected="true"]').id.replace('tab-', '');
	select_tab(active);
}

function load_team_section() {
	document.getElementById('team-learn').href = EnvWhatsNew.siteUrl(ENVMARKER_MARKETING_URL + '/', 'options_card');
	if (!chrome.storage.local) return;
	chrome.storage.local.get([EnvManaged.MANAGED_KEY, EnvManaged.LAUNCH_KEY], function(data) {
		TEAM_LAUNCHED = !!data && data[EnvManaged.LAUNCH_KEY] === true;
		render_team_section(data ? data[EnvManaged.MANAGED_KEY] : null);
		// Links such as the popup's "See team rules" open this tab directly.
		if (location.hash === '#team' && TEAM_STATE && TEAM_STATE.uid) select_tab('team');
	});
}

function _teamActionFailed(reason) {
	var el = document.getElementById('account-status');
	el.textContent = _t('__TeamActionFailed__', 'The extension did not respond. Try again.') +
		(reason ? ' (' + reason + ')' : '');
	el.className = 'status-danger';
}

/** Why a message to the service worker got no usable answer, or null. */
function _noAnswer(response) {
	var error = chrome.runtime.lastError;
	if (error) return error.message || 'no answer';
	return response && response.state ? null : 'no answer';
}

function sync_team() {
	var button = document.getElementById('account-sync');
	button.disabled = true;
	button.textContent = _t('__TeamSyncing__', 'Syncing…');
	chrome.runtime.sendMessage({action: 'syncManaged'}, function(response) {
		button.disabled = false;
		button.textContent = _t('__TeamSyncNow__', 'Sync now');
		var problem = _noAnswer(response);
		if (problem) return _teamActionFailed(problem);
		render_team_section(response.state);
	});
}

function ask_disconnect() {
	document.getElementById('account-disconnect').hidden = true;
	document.getElementById('account-confirm').hidden = false;
	document.getElementById('account-confirm-no').focus();
}

function cancel_disconnect() {
	document.getElementById('account-confirm').hidden = true;
	document.getElementById('account-disconnect').hidden = false;
	document.getElementById('account-disconnect').focus();
}

function confirm_disconnect() {
	var yes = document.getElementById('account-confirm-yes');
	yes.disabled = true;
	function done(state) {
		yes.disabled = false;
		document.getElementById('account-confirm').hidden = true;
		document.getElementById('account-disconnect').hidden = false;
		render_team_section(state);
	}
	chrome.runtime.sendMessage({action: 'disconnectExtension'}, function(response) {
		var problem = _noAnswer(response);
		if (!problem) return done(response.state);
		// Found 25/11/2026: when the service worker does not answer, people
		// must still be able to unlink. Disconnect from this page instead.
		console.warn('Environment Marker: the service worker did not answer (' + problem + '); disconnecting from this page.');
		EnvManaged.disconnectHere().then(done, function(error) {
			yes.disabled = false;
			document.getElementById('account-confirm').hidden = true;
			document.getElementById('account-disconnect').hidden = false;
			_teamActionFailed(error && error.message || problem);
		});
	});
}

// --- Long lists (20/12/2026): search, reminder filter, bulk actions -----------
// The rows in #tbody stay the single source of truth: hidden rows are still
// saved. The list only re-sorts what it shows when the search or the filter
// changes, so a row you just switched does not jump out of view.
var LIST = {query: '', filter: 'all', selected: new Set(), last: null, baseline: null, bubbleRow: null, undo: null, toastTimer: null};

function _byId(id) { return document.getElementById(id); }
function _rows() { return Array.prototype.slice.call(document.querySelectorAll('#tbody tr')); }
function _rowByUuid(uuid) {
	for (var rows = _rows(), i = 0; i < rows.length; i++) if (rows[i].dataset.uuid === uuid) return rows[i];
	return null;
}

/** A row as a plain rule: what saving it would store (before the required-field check). */
function _ruleOfRow(row) {
	var value = function(selector) { var el = row.querySelector(selector); return el ? el.value : ''; };
	return {
		uuid: row.dataset.uuid,
		name: value('.name'),
		address: value('.address'),
		color: value('.color'),
		fontSize: value('.font-size') || 'auto',
		position: value('.position'),
		reminder: _readReminder(row)
	};
}
function _allRules() { return _rows().map(_ruleOfRow); }

function _isDirty(rules) {
	return LIST.baseline !== null && EnvRuleList.snapshot(rules || _allRules()) !== LIST.baseline;
}

/** Shows the rows that match the search and the filter. */
function apply_filter(resetBaseline) {
	var rows = _rows();
	var rules = rows.map(_ruleOfRow);
	if (resetBaseline === true) LIST.baseline = EnvRuleList.snapshot(rules);
	var shown = new Set(EnvRuleList.visible(rules, LIST.query, LIST.filter));
	rows.forEach(function(row) {
		var hide = !shown.has(row.dataset.uuid);
		if (row.hidden !== hide) row.hidden = hide;
	});
	refresh_list(rows, rules);
}

function _clearSearchAndFilter() {
	LIST.query = '';
	LIST.filter = 'all';
	_byId('rule-search').value = '';
	apply_filter();
}

/** Counts, selection, empty state and the unsaved bar, from the rows as they are. */
function refresh_list(rows, rules) {
	rows = rows || _rows();
	rules = rules || rows.map(_ruleOfRow);
	var counts = EnvRuleList.counts(rules, LIST.query);
	_byId('count-all').textContent = '(' + counts.all + ')';
	_byId('count-on').textContent = '(' + counts.on + ')';
	_byId('count-off').textContent = '(' + counts.off + ')';
	Array.prototype.forEach.call(document.querySelectorAll('#rule-filters .filter-chip'), function(chip) {
		chip.setAttribute('aria-pressed', String(chip.dataset.filter === LIST.filter));
	});
	var shown = rows.filter(function(row) { return !row.hidden; });
	var filtered = LIST.query.trim() !== '' || LIST.filter !== 'all';
	_byId('rule-meta').textContent = filtered ?
		_t('__ShowingOf__', 'Showing ' + shown.length + ' of ' + rows.length, [String(shown.length), String(rows.length)]) :
		_t('__RuleCount__', 'Rules: ' + rows.length, [String(rows.length)]);
	_byId('rule-empty').hidden = !(rows.length > 0 && shown.length === 0);

	// Selection: drop rules that no longer exist, then mirror it on the rows.
	var uuids = new Set(rows.map(function(row) { return row.dataset.uuid; }));
	LIST.selected.forEach(function(uuid) { if (!uuids.has(uuid)) LIST.selected.delete(uuid); });
	rows.forEach(function(row) {
		var on = LIST.selected.has(row.dataset.uuid);
		row.classList.toggle('is-selected', on);
		row.querySelector('.rule-select').checked = on;
	});
	var shownSelected = shown.filter(function(row) { return LIST.selected.has(row.dataset.uuid); }).length;
	var all = _byId('select-all');
	all.checked = shown.length > 0 && shownSelected === shown.length;
	all.indeterminate = shownSelected > 0 && shownSelected < shown.length;
	all.disabled = shown.length === 0;
	all.setAttribute('aria-label', _t('__SelectAllVisible__', 'Select the ' + shown.length + ' rules in the list', [String(shown.length)]));

	var bar = _byId('bulk-bar');
	bar.hidden = LIST.selected.size === 0;
	if (bar.hidden) _closeBulkMessage();
	_byId('bulk-count').textContent = _t('__SelectedCount__', 'Selected: ' + LIST.selected.size, [String(LIST.selected.size)]);
	var outside = LIST.selected.size - shownSelected;
	_byId('bulk-out').textContent = outside > 0 ?
		_t('__SelectedHidden__', '(not shown with this filter: ' + outside + ')', [String(outside)]) : '';
	if (!_byId('bulk-message-row').hidden) _updateBulkWarning();

	var dirty = _isDirty(rules);
	_byId('save-bar').hidden = !dirty;
	document.body.classList.toggle('has-unsaved', dirty);
	update_local_count();
}


// Toast with an undo for every bulk change, removal and discard.
function _snapshotList() {
	return {rules: _allRules(), selected: Array.from(LIST.selected)};
}
function _renderRows(rules) {
	_closeFloating();
	var body = document.createDocumentFragment();
	var deferPicker = rules.length > 50;
	rules.forEach(function(rule) {
		var row = createRuleRow(rule, deferPicker);
		_appendRuleRow(body, row);
		setupPreviewListeners(row);
		updatePreview(row);
	});
	_byId('tbody').replaceChildren(body);
	if (!deferPicker) add_colorpicker(_byId('tbody'));
}
function _restoreList(snapshot) {
	_renderRows(snapshot.rules);
	LIST.selected = new Set(snapshot.selected);
	apply_filter();
}
function _toast(text, undoSnapshot) {
	clearTimeout(LIST.toastTimer);
	LIST.undo = undoSnapshot || null;
	_byId('toast-text').textContent = text;
	_byId('toast-undo').hidden = !undoSnapshot;
	_byId('toast').hidden = false;
	LIST.toastTimer = setTimeout(function() {
		_byId('toast').hidden = true;
		LIST.undo = null;
	}, 6000);
}
function _undo() {
	if (!LIST.undo) return;
	var snapshot = LIST.undo;
	LIST.undo = null;
	_restoreList(snapshot);
	_toast(_t('__Undone__', 'Undone.'));
}

// Bulk actions on the selected rules, hidden ones included (the bar says so).
function _selectedRows() {
	return _rows().filter(function(row) { return LIST.selected.has(row.dataset.uuid); });
}
function bulk_apply(action) {
	var snapshot = _snapshotList();
	var changed = 0;
	_selectedRows().forEach(function(row) {
		var rule = _ruleOfRow(row);
		if (!EnvRuleList.changes(rule, action)) return;
		var next = EnvRuleList.applyBulk(rule, action);
		row.querySelector('.reminder-enabled').checked = !!(next && next.enabled);
		row.querySelector('.reminder-message').value = next ? next.message : '';
		_paintReminder(row);
		changed++;
	});
	refresh_list();
	var n = String(changed);
	var text = {
		on: _t('__ToastOn__', 'Reminder turned on. Rules changed: ' + n + '.', [n]),
		off: _t('__ToastOff__', 'Reminder turned off. Rules changed: ' + n + '. Messages are kept.', [n]),
		message: EnvRuleList.cleanMessage(action.message) ?
			_t('__ToastMessage__', 'Message applied. Rules changed: ' + n + '.', [n]) :
			_t('__ToastMessageCleared__', 'Message removed. Rules changed: ' + n + '.', [n])
	}[action.type];
	_toast(text, changed ? snapshot : null);
}

function _openBulkMessage() {
	var row = _byId('bulk-message-row');
	row.hidden = false;
	_byId('bulk-message').setAttribute('aria-expanded', 'true');
	var field = _byId('bulk-message-text');
	field.value = EnvRuleList.sharedMessage(_selectedRows().map(_ruleOfRow));
	_updateBulkWarning();
	field.focus();
}
function _closeBulkMessage() {
	_byId('bulk-message-row').hidden = true;
	_byId('bulk-message').setAttribute('aria-expanded', 'false');
}
function _updateBulkWarning() {
	var text = _byId('bulk-message-text').value;
	_byId('bulk-message-count').textContent = text.length + '/' + EnvRuleList.MAX_MESSAGE;
	var replaced = EnvRuleList.replacedMessages(_selectedRows().map(_ruleOfRow), text);
	_byId('bulk-warn').textContent = replaced ?
		_t('__BulkReplaces__', 'Rules that already have another message, which will be replaced: ' + replaced + '.', [String(replaced)]) : '';
}

// Floating panels: the message bubble of one row and the "i" of the column.
function _place(panel, anchor) {
	panel.hidden = false;
	var a = anchor.getBoundingClientRect();
	var width = panel.offsetWidth, height = panel.offsetHeight;
	var left = Math.min(Math.max(12, a.right - width), window.innerWidth - width - 12);
	var top = a.bottom + 6;
	if (top + height > window.innerHeight - 12 && a.top - height - 6 > 12) top = a.top - height - 6;
	panel.style.left = (left + window.scrollX) + 'px';
	panel.style.top = (top + window.scrollY) + 'px';
}
function open_bubble(row) {
	_closeFloating();
	LIST.bubbleRow = row;
	var rule = _ruleOfRow(row);
	var field = _byId('reminder-bubble-text');
	_byId('reminder-bubble-who').textContent = (rule.name || _t('__Name__', 'Name')) + (rule.address ? ' · ' + rule.address : '');
	field.value = row.querySelector('.reminder-message').value;
	_byId('reminder-bubble-count').textContent = field.value.length + '/' + EnvRuleList.MAX_MESSAGE;
	_byId('reminder-bubble-off').hidden = row.querySelector('.reminder-enabled').checked;
	var button = row.querySelector('.reminder-bubble-button');
	button.setAttribute('aria-expanded', 'true');
	_place(_byId('reminder-bubble'), button);
	field.focus();
	field.select();
}
function close_bubble(focusBack) {
	var row = LIST.bubbleRow;
	if (!row) return;
	LIST.bubbleRow = null;
	_byId('reminder-bubble').hidden = true;
	var button = row.querySelector('.reminder-bubble-button');
	button.setAttribute('aria-expanded', 'false');
	if (focusBack && row.isConnected) button.focus();
}
function _closeInfo(focusBack) {
	if (_byId('reminder-info').hidden) return;
	_byId('reminder-info').hidden = true;
	_byId('reminder-info-button').setAttribute('aria-expanded', 'false');
	if (focusBack) _byId('reminder-info-button').focus();
}
function _closeFloating() {
	close_bubble(false);
	_closeInfo(false);
}

function remove_row(row) {
	var snapshot = _snapshotList();
	var name = row.querySelector('.name').value || _t('__Name__', 'Name');
	if (LIST.bubbleRow === row) close_bubble(false);
	LIST.selected.delete(row.dataset.uuid);
	row.remove();
	refresh_list();
	_toast(_t('__ToastRemoved__', name + ' removed.', [name]), snapshot);
}

function discard_changes() {
	var snapshot = _snapshotList();
	restore_options();
	_toast(_t('__ToastDiscarded__', 'Changes discarded.'), snapshot);
}

function setup_rule_list() {
	var body = _byId('tbody');
	var search = _byId('rule-search');
	search.placeholder = _t('__RuleSearch__', 'Search by name or URL');
	_byId('rule-filters').setAttribute('aria-label', _t('__FilterLabel__', 'Filter by reminder'));
	_byId('bulk-bar').setAttribute('aria-label', _t('__BulkActions__', 'Actions for the selected rules'));
	_byId('reminder-info-button').setAttribute('aria-label', _t('__ReminderInfo__', 'About the reminder'));
	_byId('bulk-message-text').placeholder = _t('__ReminderPlaceholder__', 'Changes here affect real customers.');
	_byId('reminder-bubble-text').placeholder = _t('__ReminderPlaceholder__', 'Changes here affect real customers.');

	var searchTimer = null;
	search.addEventListener('input', function() {
		clearTimeout(searchTimer);
		_byId('rule-search-key').hidden = true;
		searchTimer = setTimeout(function() { LIST.query = search.value; apply_filter(); }, 120);
	});
	search.addEventListener('focus', function() { _byId('rule-search-key').hidden = true; });
	search.addEventListener('blur', function() { _byId('rule-search-key').hidden = !!search.value; });
	Array.prototype.forEach.call(document.querySelectorAll('#rule-filters .filter-chip'), function(chip) {
		chip.addEventListener('click', function() { LIST.filter = chip.dataset.filter; apply_filter(); });
	});
	_byId('rule-empty-clear').addEventListener('click', function() { _clearSearchAndFilter(); search.focus(); });
	_byId('select-all').addEventListener('change', function(event) {
		var on = event.target.checked;
		_rows().forEach(function(row) {
			if (row.hidden) return;
			if (on) LIST.selected.add(row.dataset.uuid); else LIST.selected.delete(row.dataset.uuid);
		});
		refresh_list();
	});

	// Row events, delegated: rows are rebuilt on every restore.
	body.addEventListener('input', function(event) {
		var target = event.target;
		// Checkboxes and selects are handled on change; repainting here
		// would undo the click before the change event.
		if (target.type === 'checkbox' || target.tagName === 'SELECT') return;
		var row = target.closest('tr');
		if (!row) return;
		if (target.classList.contains('name')) _labelRow(row);
		refresh_list();
	});
	body.addEventListener('change', function(event) {
		var target = event.target;
		var row = target.closest('tr');
		if (!row) return;
		if (target.classList.contains('rule-select')) {
			if (target.checked) LIST.selected.add(row.dataset.uuid); else LIST.selected.delete(row.dataset.uuid);
		}
		if (target.classList.contains('reminder-enabled')) {
			_paintReminder(row);
			if (LIST.bubbleRow === row) _byId('reminder-bubble-off').hidden = target.checked;
		}
		refresh_list();
	});
	body.addEventListener('click', function(event) {
		var target = event.target;
		var row = target.closest('tr');
		if (!row) return;
		if (target.classList.contains('rule-select')) {
			var uuid = row.dataset.uuid;
			if (event.shiftKey && LIST.last && LIST.last !== uuid) {
				var order = _rows().filter(function(r) { return !r.hidden; }).map(function(r) { return r.dataset.uuid; });
				EnvRuleList.range(order, LIST.last, uuid).forEach(function(id) {
					if (target.checked) LIST.selected.add(id); else LIST.selected.delete(id);
				});
				refresh_list();
			}
			LIST.last = uuid;
			return;
		}
		var bubble = target.closest('.reminder-bubble-button');
		if (bubble) {
			if (LIST.bubbleRow === row) close_bubble(true); else open_bubble(row);
			return;
		}
		if (target.closest('.rule-remove')) remove_row(row);
	});

	// The bubble edits the row's message as you type.
	var bubbleField = _byId('reminder-bubble-text');
	bubbleField.addEventListener('input', function() {
		var row = LIST.bubbleRow;
		if (!row) return;
		row.querySelector('.reminder-message').value = bubbleField.value;
		_byId('reminder-bubble-count').textContent = bubbleField.value.length + '/' + EnvRuleList.MAX_MESSAGE;
		_paintReminder(row);
		refresh_list();
	});
	bubbleField.addEventListener('keydown', function(event) {
		if (event.key === 'Enter') { event.preventDefault(); close_bubble(true); }
	});
	_byId('reminder-bubble-ok').addEventListener('click', function() { close_bubble(true); });
	_byId('reminder-bubble-preview').addEventListener('click', function() {
		if (LIST.bubbleRow) _previewReminder(LIST.bubbleRow);
	});
	_byId('reminder-info-button').addEventListener('click', function(event) {
		event.stopPropagation();
		var open = _byId('reminder-info').hidden;
		_closeFloating();
		if (!open) return;
		event.currentTarget.setAttribute('aria-expanded', 'true');
		_place(_byId('reminder-info'), event.currentTarget);
	});
	document.addEventListener('mousedown', function(event) {
		var target = event.target;
		if (LIST.bubbleRow && !_byId('reminder-bubble').contains(target) && !target.closest('.reminder-bubble-button')) close_bubble(false);
		if (!_byId('reminder-info').hidden && !_byId('reminder-info').contains(target) && target !== _byId('reminder-info-button')) _closeInfo(false);
	});
	window.addEventListener('resize', _closeFloating);

	_byId('bulk-on').addEventListener('click', function() { bulk_apply({type: 'on'}); });
	_byId('bulk-off').addEventListener('click', function() { bulk_apply({type: 'off'}); });
	_byId('bulk-message').addEventListener('click', function() {
		if (_byId('bulk-message-row').hidden) _openBulkMessage(); else _closeBulkMessage();
	});
	_byId('bulk-clear').addEventListener('click', function() { LIST.selected.clear(); refresh_list(); });
	_byId('bulk-message-text').addEventListener('input', _updateBulkWarning);
	_byId('bulk-message-text').addEventListener('keydown', function(event) {
		if (event.key === 'Enter') { event.preventDefault(); _byId('bulk-apply').click(); }
	});
	_byId('bulk-apply').addEventListener('click', function() {
		bulk_apply({type: 'message', message: _byId('bulk-message-text').value, alsoOn: _byId('bulk-also-on').checked});
		_closeBulkMessage();
	});

	_byId('save-bar-save').addEventListener('click', save_options);
	_byId('save-bar-discard').addEventListener('click', discard_changes);
	_byId('toast-undo').addEventListener('click', _undo);

	document.addEventListener('keydown', function(event) {
		if (document.getElementById('chrome-envmarker-reminder')) return;
		var local = !_byId('panel-local').hidden;
		var typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName);
		if (event.key === '/' && !typing && local) {
			event.preventDefault();
			search.focus();
			return;
		}
		if ((event.metaKey || event.ctrlKey) && String(event.key).toLowerCase() === 's' && local) {
			event.preventDefault();
			save_options();
			return;
		}
		if (event.key !== 'Escape') return;
		if (LIST.bubbleRow) return close_bubble(true);
		if (!_byId('reminder-info').hidden) return _closeInfo(true);
		if (!_byId('bulk-message-row').hidden) return _closeBulkMessage();
		if (LIST.selected.size && !typing) { LIST.selected.clear(); refresh_list(); }
	});
	// Leaving with unsaved changes asks first (the browser's own dialog).
	window.addEventListener('beforeunload', function(event) {
		if (!_isDirty()) return;
		event.preventDefault();
		event.returnValue = '';
	});
}

initialize_colorpicker();
setup_rule_list();
document.addEventListener('DOMContentLoaded', restore_options);
document.addEventListener('DOMContentLoaded', load_team_section);
document.addEventListener('DOMContentLoaded', load_remote_consent);
document.getElementById('remote-consent').addEventListener('click', save_remote_consent);
// Firefox 140+: the switch can also change in about:addons.
if (chrome.permissions && chrome.permissions.onAdded) chrome.permissions.onAdded.addListener(load_remote_consent);
if (chrome.permissions && chrome.permissions.onRemoved) chrome.permissions.onRemoved.addListener(load_remote_consent);
document.getElementById('account-reconnect').addEventListener('click', function(e) { open_app('/extension/connect', e); });
document.getElementById('team-connect').addEventListener('click', function(e) { open_app('/extension/connect', e); });
document.getElementById('account-open-app').addEventListener('click', function(e) { open_app('/dashboard', e); });
document.getElementById('team-rules-edit').addEventListener('click', function(e) { open_app('/dashboard', e); });
document.getElementById('account-sync').addEventListener('click', sync_team);
document.getElementById('account-disconnect').addEventListener('click', ask_disconnect);
document.getElementById('account-confirm-no').addEventListener('click', cancel_disconnect);
document.getElementById('account-confirm-yes').addEventListener('click', confirm_disconnect);
// The popup's "See team rules" link can also land on an open page.
window.addEventListener('hashchange', function() {
	if (location.hash === '#team' && TEAM_STATE && TEAM_STATE.uid) select_tab('team', true);
});
['tab-local', 'tab-team'].forEach(function(id) {
	var tab = document.getElementById(id);
	tab.addEventListener('click', function() { select_tab(id.replace('tab-', ''), true); });
	tab.addEventListener('keydown', _onTabKey);
});
document.getElementById('save').addEventListener('click', save_options);
document.getElementById('auto-import').addEventListener('click', save_options);
document.getElementById('more').addEventListener('click', add_more);
document.getElementById('export').addEventListener('click', exportSettings);
document.getElementById('import').addEventListener('change', importSettings);
document.getElementById('btn-import').addEventListener('click', importHostedFile);