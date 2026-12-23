// Marketing page for the team/business product (opens in a new tab).
var ENVMARKER_MARKETING_URL = 'https://environmentmarker.io';

// Translated text with an English fallback (keys missing in older builds).
function _t(key, fallback, subs) {
	var text = chrome.i18n && chrome.i18n.getMessage ? chrome.i18n.getMessage(key, subs) : '';
	return text || fallback;
}

// A random opaque color for a new rule. Always 6 hex digits: a plain
// toString(16) drops leading zeros and hexToRgba rejects the short value.
function randomRuleColor() {
	return hexToRgba(Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, '0'));
}

// Generates a new uuid
function uuidv4() {
	var dt = new Date().getTime();
	var uuid = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
		var r = (dt + Math.random()*16)%16 | 0;
		dt = Math.floor(dt/16);
		return (c=='x' ? r :(r&0x3|0x8)).toString(16);
	});
	return uuid;
}

// Checks if URL is valid (http/https, no embedded credentials)
function _validateURL(url) {
	try {
		var parsed = new URL(url);
		// Imported rules are applied as the user's own (no slow-regex check),
		// so they must not be changeable on the way: plain http only for this
		// computer (security audit 04/12/2026).
		var local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]';
		return (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && local)) &&
			!parsed.username && !parsed.password;
	} catch (error) {
		console.log('Environment Marker: Invalid URL format.');
		return false;
	}
}

var RULE_COLOR = /^(#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+|1\.0+)\s*)?\))$/i;
var RULE_FONT_SIZE = /^(auto|\d{1,3}px)$/;

// Environment reminder of a local rule (REM-01, 1.4.0): {enabled, message}.
// A message may be kept while the reminder is off. Anything malformed is
// dropped without failing the import: the rule itself is still good.
var REMINDER_MAX_MESSAGE = 140;
function _normalizeReminder(value) {
	if (!value || typeof value !== 'object') return null;
	// eslint-disable-next-line no-control-regex
	var message = typeof value.message === 'string' ? value.message.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, REMINDER_MAX_MESSAGE) : '';
	var enabled = value.enabled === true;
	if (!enabled && !message) return null;
	return {enabled: enabled, message: message};
}

// Validate a whole import before writing anything to synchronized storage.
// Imported files (local or hosted) are untrusted: only known fields with
// plain values are kept.
function _normalizeSettings(settings) {
	if (!Array.isArray(settings)) throw new Error('Settings must be an array.');
	var ids = new Set();
	return settings.map(function(item) {
		var position = Number(item && item.position || 1);
		if (!item || typeof item.name !== 'string' || !item.name.trim() ||
				typeof item.address !== 'string' || !item.address.trim() ||
				typeof item.color !== 'string' || !RULE_COLOR.test(item.color.trim()) ||
				![1, 2, 3, 4, 5].includes(position) ||
				(item.fontSize !== undefined && !RULE_FONT_SIZE.test(String(item.fontSize)))) {
			throw new Error('Invalid environment rule.');
		}
		if (item.address.startsWith('regex:') && (
				!EnvMatcher.isSafeRegexSource(item.address.slice(6)) ||
				!isCompilableRegex(item.address.slice(6)))) {
			throw new Error('Invalid environment rule.');
		}
		var id = item.uuid || uuidv4();
		if (typeof id !== 'string' || ids.has(id)) throw new Error('Invalid or duplicate rule ID.');
		ids.add(id);
		var color = item.color.trim();
		var out = {uuid: id, name: item.name, address: item.address,
			color: /^#/.test(color) ? color.slice(1) : color,
			fontSize: item.fontSize || 'auto', position: position};
		var reminder = _normalizeReminder(item.reminder);
		if (reminder) out.reminder = reminder;
		return out;
	});
}

// Gets the index of an array of configuration based on uuid
function _get_index(uuid, config) {
	var i = 0;
	for(var item in config) {
	    if(config[item].uuid == uuid)
	        break;
	    i++;
	}
	return i;
}

/** True for the first-run example rule exactly as installed (defaults.js). */
function _isPristineExample(rule) {
	var example = envmarkerDefaultState().env_settings[0];
	return !!rule && rule.uuid === example.uuid && rule.name === example.name &&
		rule.address === example.address && String(rule.position) === String(example.position) &&
		String(rule.color).replace(/\s/g, '') === example.color.replace(/\s/g, '');
}

// Merges imported settings with current one
function _mergeSettings(newconfig, env_settings, hosted_file, auto_import, callback) {
	newconfig = _normalizeSettings(newconfig);
	var config = newconfig.map(function(item) { return Object.assign({}, item); });

	for(var i = 0; i<env_settings.length; i++) {
		var exists = false;
		// The untouched first-run example is not a choice the person made.
		// Its id is the same in every install, so a file exported from an
		// edited example carries it too (Web Store support, 04/09/2026: an
		// imported frame came back as the example's ribbon).
		var pristine = _isPristineExample(env_settings[i]);
		for(var j = 0; j<newconfig.length; j++) {
			if(env_settings[i].uuid && env_settings[i].uuid == newconfig[j].uuid) {
				exists = true;
				// Keep position set locally
				if (!pristine) config[_get_index(env_settings[i].uuid, config)].position = env_settings[i].position;
			}
		}
		if(!exists) {
			config.push(env_settings[i]);
		}
	}
	
	// Set configuration.
	// Large lists go to chrome.storage.local (issues #32, #15; see EnvState).
	EnvState.write({
		last_update: new Date().getTime(),
		env_settings: config,
		hosted_file: hosted_file,
		auto_import: auto_import
	}, function(error) {
		callback(error || undefined);
	});

}

var ALERT_TYPES = ['success', 'warning', 'danger', 'info'];
var ALERT_INLINE_TAGS = ['B', 'STRONG', 'I', 'EM', 'BR', 'SPAN', 'P'];

// Copies only an allowlist of the remote markup: text, simple emphasis and
// https links (new tab). Anything else becomes its plain text, so a bad
// Remote Config value can never inject markup into extension pages.
function _appendSafeContent(target, source) {
	Array.prototype.forEach.call(source.childNodes, function(node) {
		if (node.nodeType === 3) {
			target.appendChild(document.createTextNode(node.nodeValue));
			return;
		}
		if (node.nodeType !== 1) return;
		var tag = node.tagName;
		if (tag === 'A') {
			var href = node.getAttribute('href') || '';
			var link;
			try { link = new URL(href); } catch (e) { link = null; }
			if (link && link.protocol === 'https:') {
				var a = document.createElement('a');
				a.href = link.href;
				a.target = '_blank';
				a.rel = 'noopener noreferrer';
				_appendSafeContent(a, node);
				target.appendChild(a);
				return;
			}
		} else if (ALERT_INLINE_TAGS.indexOf(tag) > -1) {
			var copy = document.createElement(tag);
			_appendSafeContent(copy, node);
			target.appendChild(copy);
			return;
		}
		target.appendChild(document.createTextNode(node.textContent));
	});
}

function _updateAlertMessages(messages) {
	// Nothing stored yet (first run, or a build without Firebase config).
	messages = Array.isArray(messages) ? messages : [];
	var message_container = document.createElement('div');
	messages.forEach(function(message) {
		if (!message || typeof message.content !== 'string') return;
		var div = document.createElement('div');
		var type = ALERT_TYPES.indexOf(message.type) > -1 ? message.type : 'info';
		div.className = 'alert alert-' + type;
		div.setAttribute('role', 'alert');
		var parsed = new DOMParser().parseFromString(message.content, 'text/html');
		_appendSafeContent(div, parsed.body);
		message_container.appendChild(div);
	});
	return message_container;
}

function _i18n() {
	document.querySelectorAll('[data-i18n]').forEach(el => {
		var translated_string = chrome.i18n.getMessage(el.dataset.i18n);
		if(translated_string) {
			if(el.type == 'submit' && el.tagName == 'INPUT') {
				el.value = translated_string;
			} else if (el.dataset.i18n === '__GoToConfiguration__') {
				// Keep the existing link and its listener. Only translate text.
				var parts = /^(.*?)<a id="go-to-options" href="#">([^<]*)<\/a>(.*)$/.exec(translated_string);
				var link = el.querySelector('#go-to-options');
				if (parts && link) {
					link.textContent = parts[2];
					el.replaceChildren(parts[1], link, parts[3]);
				}
			} else {
				el.textContent = translated_string;
			}
		}
	});
}

function initialize_colorpicker() {
	
	jscolor.looseJSON = false;
	jscolor.presets.default = {
		position: 'right',
		previewPosition: 'left',
		backgroundColor: '#f3f3f3',
		borderColor: '#bbbbbb',
		controlBorderColor: '#bbbbbb',
		format:'rgba', 
		alphaChannel: true,
	}
	
}

function add_colorpicker(rootNode) {
	jscolor.install(rootNode);
} 

function hexToRgba(hex) {
	// Remove any leading #
	hex = hex.replace(/^#/, '');
  
	// Expand shorthand forms (e.g. "03F" or "03FA") to full form
	if (hex.length === 3 || hex.length === 4) {
	  hex = hex.split('').map(function(char) {
		return char + char;
	  }).join('');
	}
  
	let r, g, b, a = 255;
  
	if (hex.length === 6) {
	  // No alpha provided, assume fully opaque
	  r = parseInt(hex.substring(0, 2), 16);
	  g = parseInt(hex.substring(2, 4), 16);
	  b = parseInt(hex.substring(4, 6), 16);
	} else if (hex.length === 8) {
	  // With alpha
	  r = parseInt(hex.substring(0, 2), 16);
	  g = parseInt(hex.substring(2, 4), 16);
	  b = parseInt(hex.substring(4, 6), 16);
	  a = parseInt(hex.substring(6, 8), 16);
	} else {
	  throw new Error("Invalid hex color format.");
	}
  
	// Convert alpha value from 0-255 to 0-1 range with two decimal precision
	let alpha = (a / 255).toFixed(2);
  
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

/** True when the text compiles as a regular expression (imports refuse a broken one). */
function isCompilableRegex(source) {
	try {
		return RegExp(source) instanceof RegExp;
	} catch (e) {
		return false;
	}
}
