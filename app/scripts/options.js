// saves options to chrome.storage
function save_options() {
	// Only this browser's rules (the team tab has its own read-only table).
	var configs = document.querySelectorAll('#tbody tr');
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
			configs_array.push(obj);
		} 
	}

	var hosted_file = document.getElementById("hosted-file") && document.getElementById("hosted-file").value;
	var auto_import = document.getElementById("auto-import") && document.getElementById("auto-import").checked ? 1 : 0;

	chrome.storage.sync.set({current_state: {
		last_update: new Date().getTime(),
		env_settings: configs_array,
		hosted_file: hosted_file,
		auto_import: auto_import
	}}, function() {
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

	chrome.storage.sync.get(
	  {current_state: envmarkerDefaultState()},
	  function (data) {
		var items = data.current_state;
  
		var body = document.getElementById('tbody');
		body.replaceChildren();
		items.env_settings.forEach(function(envItem) {
		  var row = createRuleRow(envItem);
		  body.appendChild(row);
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
	if (namespace === 'local' && changes[EnvManaged.MANAGED_KEY]) {
		render_team_section(changes[EnvManaged.MANAGED_KEY].newValue);
	}
});

// Add more button action
function add_more() {
	var row = createRuleRow({
		color: randomRuleColor(),
		fontSize: 'auto',
		position: 1
	});
	document.getElementById('tbody').appendChild(row);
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

	var button = document.createElement('button');
	button.type = 'button';
	button.className = 'delete';
	button.title = _t('__RemoveRule__', 'Remove rule');
	button.setAttribute('aria-label', button.title);
	button.addEventListener('click', function() { row.remove(); update_local_count(); });
	cell().appendChild(button);
	return row;
}

// download the current settings as json
function exportSettings() {
	chrome.storage.sync.get({current_state: {
		env_settings: []
	}}, function(data) {
		var items = data.current_state;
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
				
				chrome.storage.sync.get({current_state: envmarkerDefaultState()}, function(data) {
					var ENV_SETTINGS = data.current_state.env_settings;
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
		  	chrome.storage.sync.get({current_state: envmarkerDefaultState()}, function(data) {
				var ENV_SETTINGS = data.current_state.env_settings;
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
				row.appendChild(label);
				var regex = rule.address.indexOf('regex:') === 0;
				var target = regex ? rule.address.slice(6) : rule.address;
				row.appendChild(_el('td', null, regex ?
					_t('__MatchHostRegex__', 'Hostname matches ' + target, [target]) :
					_t('__MatchUrlContains__', 'URL contains ' + target, [target])));
				var corner = CORNER_KEYS[rule.position] || CORNER_KEYS[1];
				var where = _t(corner[0], corner[1]);
				// Same details as the local table: position, then a fixed font size.
				if (rule.fontSize && rule.position !== 5) where += ' · ' + rule.fontSize + 'px';
				row.appendChild(_el('td', null, where));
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

function render_team_section(state) {
	TEAM_STATE = state || null;
	var connected = !!(state && state.uid);
	document.getElementById('account-card').hidden = !connected;
	document.getElementById('team-section').hidden = connected;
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
	document.getElementById('team-learn').href = ENVMARKER_MARKETING_URL;
	if (!chrome.storage.local) return;
	chrome.storage.local.get(EnvManaged.MANAGED_KEY, function(data) {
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