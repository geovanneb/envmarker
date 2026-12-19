// saves options to chrome.storage
function save_options() {
	// Only this browser's rules (the team tab has its own read-only table).
	var configs = document.querySelectorAll('#tbody tr:not(.reminder-row)');
	var configs_array = [];
	for(var i = 0; i<configs.length;i++) {
		var uuid = configs[i].querySelector('.uuid') && configs[i].querySelector('.uuid').value || uuidv4(); 
		var name = configs[i].querySelector('.name') && configs[i].querySelector('.name').value; 
		var address = configs[i].querySelector('.address') && configs[i].querySelector('.address').value; 
		var color = configs[i].querySelector('.color') && configs[i].querySelector('.color').value;
		var fontSize = configs[i].querySelector('.font-size') && configs[i].querySelector('.font-size').value;
		var position = configs[i].querySelector('.position') && configs[i].querySelector('.position').value;  
		
		if(uuid && name && address && color && position) {
			var obj = {
				uuid: uuid,
				name: name,
				address: address,
				color: color,
				fontSize: fontSize || 'auto',
				position: position
			}
			var reminder = _readReminder(configs[i]);
			if (reminder) obj.reminder = reminder;
			configs_array.push(obj);
		} 
	}

	var hosted_file = document.getElementById("hosted-file") && document.getElementById("hosted-file").value;
	var auto_import = document.getElementById("auto-import") && document.getElementById("auto-import").checked ? 1 : 0;

	EnvState.write({
		last_update: new Date().getTime(),
		env_settings: configs_array,
		hosted_file: hosted_file,
		auto_import: auto_import
	}, function() {
    // Update status to let user know options were saved.
    var status = document.getElementById('status');
    status.classList.add('success');
    setTimeout(function() {
    	status.classList.remove('success');
    }, 1200);
});
}

// restore settings stored in chrome.storage.
function restore_options() {
	updateAlertMessages();

	_i18n();

	EnvState.read(
	  envmarkerDefaultState(),
	  function (state) {
		var data = {current_state: state};
		var items = data.current_state;
  
		var body = document.getElementById('tbody');
		body.replaceChildren();
		items.env_settings.forEach(function(envItem) {
		  var row = createRuleRow(envItem);
		  _appendRuleRow(body, row);
		  setupPreviewListeners(row);
		  updatePreview(row);
		});
		//Refresh picker
		add_colorpicker(body);
		update_local_count();
  
		document.getElementById('hosted-file').value =
		  data.current_state && data.current_state.hosted_file
			? data.current_state.hosted_file
			: "";
		document.getElementById('auto-import').checked =
		  data.current_state && data.current_state.auto_import
			? data.current_state.auto_import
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
  
chrome.storage.onChanged.addListener(function(changes, namespace) {
	if (namespace === 'sync' && changes.current_state) restore_options();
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

// Add more button action
function add_more() {
	var row = createRuleRow({
		color: randomRuleColor(),
		fontSize: 'auto',
		position: 1
	});
	_appendRuleRow(document.getElementById('tbody'), row);
	add_colorpicker(document.getElementById('tbody'));
	updatePreview(row);
	setupPreviewListeners(row);
	update_local_count();
}

// Builds one rule row for restored and new rules. Rule values (which may come
// from an imported or hosted file) are assigned as DOM properties, never
// parsed as HTML.
function createRuleRow(rule) {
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
	var nameCell = cell();
	var id = input('uuid', rule.uuid || uuidv4());
	id.type = 'hidden';
	nameCell.appendChild(id);
	nameCell.appendChild(named(input('name', rule.name), '__Name__', 'Name'));
	cell().appendChild(named(input('address', rule.address), '__URL__', 'URL'));
	var colorInput = named(input('color', color), '__Color__', 'Color');
	colorInput.setAttribute('data-jscolor', '');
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
	var select = document.createElement('select');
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

	_reminderCell(row, rule, cell());

	var button = document.createElement('button');
	button.type = 'button';
	button.className = 'delete';
	button.title = _t('__RemoveRule__', 'Remove rule');
	button.setAttribute('aria-label', button.title);
	button.addEventListener('click', function() {
		row.remove();
		if (row._reminderRow) row._reminderRow.remove();
		update_local_count();
	});
	cell().appendChild(button);
	return row;
}

// A rule row and, right under it, its reminder details (REM-01).
function _appendRuleRow(body, row) {
	body.appendChild(row);
	if (row._reminderRow) body.appendChild(row._reminderRow);
}

function _readReminder(row) {
	var toggle = row.querySelector('.reminder-enabled');
	var message = row._reminderRow && row._reminderRow.querySelector('.reminder-message');
	return _normalizeReminder({
		enabled: !!(toggle && toggle.checked),
		message: message ? message.value : ''
	});
}

// Environment reminder cell: a switch in the rule row; when on, a row under
// it holds the optional message and a button that shows the real dialog.
function _reminderCell(row, rule, cell) {
	var stored = _normalizeReminder(rule.reminder);
	var detailId = 'reminder-' + Math.random().toString(36).slice(2, 10);
	var wrap = document.createElement('label');
	wrap.className = 'reminder-switch';
	var toggle = document.createElement('input');
	toggle.type = 'checkbox';
	toggle.className = 'reminder-enabled';
	toggle.setAttribute('role', 'switch');
	toggle.checked = !!(stored && stored.enabled);
	toggle.setAttribute('aria-label', _t('__ReminderColumn__', 'Reminder'));
	toggle.setAttribute('aria-controls', detailId);
	toggle.setAttribute('aria-expanded', String(toggle.checked));
	var track = document.createElement('span');
	track.className = 'reminder-track';
	track.setAttribute('aria-hidden', 'true');
	wrap.appendChild(toggle);
	wrap.appendChild(track);
	cell.appendChild(wrap);

	var detail = document.createElement('tr');
	detail.className = 'reminder-row';
	detail.id = detailId;
	detail.hidden = !toggle.checked;
	var td = document.createElement('td');
	td.colSpan = 7;
	var box = document.createElement('div');
	box.className = 'reminder-detail';
	var label = document.createElement('label');
	var messageId = detailId + '-message';
	label.setAttribute('for', messageId);
	label.textContent = _t('__ReminderMessage__', 'Reminder message (optional)');
	var message = document.createElement('input');
	message.type = 'text';
	message.id = messageId;
	message.className = 'reminder-message form-input';
	message.maxLength = REMINDER_MAX_MESSAGE;
	message.value = stored ? stored.message : '';
	message.placeholder = _t('__ReminderPlaceholder__', 'Changes here affect real customers.');
	var hint = document.createElement('p');
	hint.className = 'ui-text-meta';
	hint.textContent = _t('__ReminderHint__', 'Up to 140 characters. Without a message the alert only says which environment this is. Nothing is recorded.');
	var preview = document.createElement('button');
	preview.type = 'button';
	preview.className = 'btn-design btn-outline reminder-preview';
	preview.textContent = _t('__ReminderPreview__', 'See the reminder');
	preview.addEventListener('click', function() { _previewReminder(row); });
	box.appendChild(label);
	box.appendChild(message);
	box.appendChild(hint);
	box.appendChild(preview);
	td.appendChild(box);
	detail.appendChild(td);
	row._reminderRow = detail;

	toggle.addEventListener('change', function() {
		detail.hidden = !toggle.checked;
		toggle.setAttribute('aria-expanded', String(toggle.checked));
	});
}

function _previewReminder(row) {
	if (typeof EnvReminder === 'undefined') return;
	var name = row.querySelector('.name');
	var color = row.querySelector('.color');
	var message = row._reminderRow && row._reminderRow.querySelector('.reminder-message');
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
		'(' + document.querySelectorAll('#tbody tr:not(.reminder-row)').length + ')';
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

initialize_colorpicker();
document.addEventListener('DOMContentLoaded', restore_options);
document.addEventListener('DOMContentLoaded', load_team_section);
document.addEventListener('DOMContentLoaded', load_remote_consent);
document.getElementById('remote-consent').addEventListener('click', save_remote_consent);
// Firefox 140+: the switch can also change in about:addons.
if (chrome.permissions && chrome.permissions.onAdded) chrome.permissions.onAdded.addListener(load_remote_consent);
if (chrome.permissions && chrome.permissions.onRemoved) chrome.permissions.onRemoved.addListener(load_remote_consent);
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