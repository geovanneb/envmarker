// Environment reminder (REM-01, decided 19/12/2026): an optional dialog in the
// rule's color, shown when a matching page loads and each time the person
// comes back to its tab. The button stays unavailable for a few seconds so
// it cannot become a reflex click. Nothing about it is stored or reported:
// not when it was shown, not when it was confirmed.
//
// Shared by the content script (scripts/modal.js) and the options page
// preview. Classic script: everything hangs off EnvReminder.
var EnvReminder = (function () {
	var MAX_MESSAGE = 140;
	var DELAY_MS = 3000;
	// A tab hidden for less than this (Ctrl+Tab passing through it) does not
	// count as leaving it.
	var MIN_HIDDEN_MS = 1000;
	var HOST_ID = 'chrome-envmarker-reminder';
	// eslint-disable-next-line no-control-regex
	var CONTROL = /[\u0000-\u001f\u007f]/g;

	/** Plain text only, one line, at most MAX_MESSAGE characters. */
	function cleanMessage(value) {
		if (typeof value !== 'string') return '';
		return value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE);
	}

	/**
	 * The stored shape, from a local rule, an imported file or the team
	 * payload: {enabled: true, message} or null when off or malformed.
	 */
	function normalize(value) {
		if (!value || typeof value !== 'object' || value.enabled !== true) return null;
		return {enabled: true, message: cleanMessage(value.message)};
	}

	/** Same as normalize, but keeps a message written while switched off. */
	function normalizeStored(value) {
		if (!value || typeof value !== 'object') return null;
		var message = cleanMessage(value.message);
		if (value.enabled !== true && !message) return null;
		return {enabled: value.enabled === true, message: message};
	}

	function parseColor(value) {
		var color = String(value || '').trim();
		var hex = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color);
		if (hex) {
			var digits = hex[1];
			if (digits.length <= 4) digits = digits.split('').map(function (c) { return c + c; }).join('');
			return {
				r: parseInt(digits.slice(0, 2), 16), g: parseInt(digits.slice(2, 4), 16), b: parseInt(digits.slice(4, 6), 16),
				a: digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1,
			};
		}
		var rgba = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(color);
		if (rgba) {
			return {
				r: Math.min(255, +rgba[1]), g: Math.min(255, +rgba[2]), b: Math.min(255, +rgba[3]),
				a: rgba[4] === undefined ? 1 : Math.max(0, Math.min(1, +rgba[4])),
			};
		}
		return null;
	}

	/**
	 * The rule's color made opaque (a translucent ribbon color is blended on
	 * white, as it looks on most pages) and the text color that reads on it.
	 */
	function palette(value) {
		var c = parseColor(value) || {r: 0, g: 0, b: 0, a: 1};
		var mix = function (x) { return Math.round(x * c.a + 255 * (1 - c.a)); };
		var r = mix(c.r), g = mix(c.g), b = mix(c.b);
		var lin = function (x) { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
		var lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
		// Pick the stronger contrast of white and near-black text (WCAG ratio).
		var onWhite = 1.05 / (lum + 0.05);
		var onBlack = (lum + 0.05) / 0.05;
		var hex = '#' + [r, g, b].map(function (x) { return x.toString(16).padStart(2, '0'); }).join('');
		return {background: hex, text: onWhite >= onBlack ? '#ffffff' : '#111111'};
	}

	/**
	 * Popup windows (an OAuth sign-in opened by window.open with features)
	 * have no toolbar; frames are never reminded (the content script only
	 * runs in the top frame, this is a second guard).
	 */
	function isEligibleWindow(win) {
		try {
			if (win.top !== win) return false;
		} catch (e) {
			return false;
		}
		if (win.opener && win.toolbar && win.toolbar.visible === false) return false;
		return true;
	}

	var CSS =
		':host{all:initial}' +
		'dialog{box-sizing:border-box;width:min(380px,calc(100vw - 32px));max-width:none;padding:0;border:3px solid var(--em-bg);' +
		'border-radius:12px;background:#fff;color:#26324f;box-shadow:0 20px 50px rgba(0,0,0,.35);' +
		'font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;overflow:auto}' +
		'dialog::backdrop{background:rgba(15,20,36,.55)}' +
		'.head{background:var(--em-bg);color:var(--em-ink);padding:14px 18px}' +
		'.head small{display:block;font-size:12px;opacity:.9}' +
		'.head strong{display:block;font-size:24px;line-height:1.15;letter-spacing:.02em;overflow-wrap:anywhere}' +
		'.body{padding:14px 18px 18px}' +
		'.msg{margin:0 0 6px;font-size:15px;color:#26324f;overflow-wrap:anywhere}' +
		'.host{margin:0 0 12px;font-size:13px;color:#5f6b85;overflow-wrap:anywhere}' +
		'.bar{height:6px;background:#e8ebf3;border-radius:3px;overflow:hidden;margin-bottom:12px}' +
		'.fill{height:100%;width:0;background:var(--em-bg)}' +
		'.run .fill{animation:em-fill var(--em-delay) linear forwards}' +
		'@keyframes em-fill{to{width:100%}}' +
		'button{box-sizing:border-box;width:100%;min-height:44px;border:0;border-radius:8px;background:var(--em-bg);' +
		'color:var(--em-ink);font-family:inherit;font-size:15px;font-weight:600;line-height:1.2;cursor:pointer;padding:10px 12px;overflow-wrap:anywhere}' +
		'button[aria-disabled=true]{opacity:.45;cursor:not-allowed}' +
		'button:focus-visible{outline:3px solid #3b5bdb;outline-offset:2px}' +
		'.wait{font-size:12px;color:#5f6b85;margin:6px 0 0;text-align:center;min-height:18px}' +
		'@media (prefers-reduced-motion:reduce){.run .fill{animation:none;width:100%}}';

	var DEFAULT_TEXT = {
		__ReminderYouAreIn__: 'You are in',
		__ReminderContinue__: 'Continue in $1',
		__ReminderWait__: 'Available in $1 s',
		__ReminderProgress__: 'Time until the button is available',
	};

	function translator(translate) {
		return function (key, subs) {
			var text = translate ? translate(key, subs) : '';
			return text || DEFAULT_TEXT[key].replace('$1', subs && subs[0] !== undefined ? subs[0] : '');
		};
	}

	/**
	 * Draws the dialog. `opts`: {name, color, message, hostname, translate,
	 * delayMs, reducedMotion, onClose}. Returns {close()} or null when one is
	 * already open. The host is the only node the page can see; the dialog
	 * lives in a closed shadow root and uses the native modal dialog, which
	 * keeps focus inside and sits above the page's own layers.
	 */
	function show(doc, opts) {
		if (doc.getElementById(HOST_ID)) return null;
		var t = translator(opts.translate);
		var delay = typeof opts.delayMs === 'number' ? opts.delayMs : DELAY_MS;
		var colors = palette(opts.color);
		var name = String(opts.name || '').slice(0, 50);

		var host = doc.createElement('div');
		host.id = HOST_ID;
		['position:fixed', 'inset:auto', 'margin:0', 'padding:0', 'width:0', 'height:0', 'border:0', 'z-index:2147483647']
			.forEach(function (rule) {
				var pair = rule.split(':');
				host.style.setProperty(pair[0], pair[1], 'important');
			});
		var root = host.attachShadow({mode: 'closed'});
		var style = doc.createElement('style');
		style.textContent = CSS;
		root.appendChild(style);

		var dialog = doc.createElement('dialog');
		dialog.style.setProperty('--em-bg', colors.background);
		dialog.style.setProperty('--em-ink', colors.text);
		dialog.style.setProperty('--em-delay', delay + 'ms');
		dialog.setAttribute('role', 'alertdialog');
		dialog.setAttribute('aria-modal', 'true');

		var head = doc.createElement('div');
		head.className = 'head';
		var small = doc.createElement('small');
		small.textContent = t('__ReminderYouAreIn__');
		var title = doc.createElement('strong');
		title.id = 'em-title';
		title.textContent = name;
		head.appendChild(small);
		head.appendChild(title);
		dialog.setAttribute('aria-labelledby', 'em-title');

		var body = doc.createElement('div');
		body.className = 'body';
		var message = cleanMessage(opts.message);
		if (message) {
			var msg = doc.createElement('p');
			msg.className = 'msg';
			msg.id = 'em-msg';
			msg.textContent = message;
			body.appendChild(msg);
			dialog.setAttribute('aria-describedby', 'em-msg');
		}
		if (opts.hostname) {
			var where = doc.createElement('p');
			where.className = 'host';
			where.textContent = String(opts.hostname).slice(0, 253);
			body.appendChild(where);
		}
		var bar = doc.createElement('div');
		bar.className = 'bar';
		bar.setAttribute('role', 'progressbar');
		bar.setAttribute('aria-label', t('__ReminderProgress__'));
		bar.setAttribute('aria-valuemin', '0');
		bar.setAttribute('aria-valuemax', '100');
		bar.setAttribute('aria-valuenow', '0');
		var fill = doc.createElement('div');
		fill.className = 'fill';
		bar.appendChild(fill);
		var button = doc.createElement('button');
		button.type = 'button';
		button.textContent = t('__ReminderContinue__', [name]);
		button.setAttribute('aria-disabled', 'true');
		var wait = doc.createElement('p');
		wait.className = 'wait';
		wait.setAttribute('aria-live', 'polite');
		body.appendChild(bar);
		body.appendChild(button);
		body.appendChild(wait);
		dialog.appendChild(head);
		dialog.appendChild(body);
		root.appendChild(dialog);

		var ready = false;
		var done = false;
		var started = Date.now();
		var timer = null;
		var readyTimer = null;
		var win = doc.defaultView || window;

		function secondsLeft() {
			return Math.max(0, Math.ceil((delay - (Date.now() - started)) / 1000));
		}
		function tick() {
			if (done) return;
			var left = secondsLeft();
			var pct = Math.min(100, Math.round(((Date.now() - started) / delay) * 100));
			bar.setAttribute('aria-valuenow', String(left > 0 ? pct : 100));
			if (Date.now() - started < delay) {
				wait.textContent = t('__ReminderWait__', [String(Math.max(1, left))]);
				return;
			}
			ready = true;
			win.clearInterval(timer);
			timer = null;
			wait.textContent = '';
			button.setAttribute('aria-disabled', 'false');
			try { button.focus(); } catch (e) { /* not focusable yet */ }
		}
		function open() {
			if (typeof dialog.showModal === 'function') {
				try { dialog.showModal(); return; } catch (e) { /* not connected */ }
			}
			dialog.setAttribute('open', '');
		}
		function close() {
			if (done) return;
			done = true;
			if (timer) win.clearInterval(timer);
			if (readyTimer) win.clearTimeout(readyTimer);
			try { if (typeof dialog.close === 'function') dialog.close(); } catch (e) { /* already closed */ }
			host.remove();
			if (typeof opts.onClose === 'function') opts.onClose();
		}

		// Escape (or the browser's own close request) only works once the
		// button does; before that the dialog comes straight back.
		dialog.addEventListener('cancel', function (event) {
			if (!ready) event.preventDefault();
		});
		dialog.addEventListener('close', function () {
			if (done) return;
			if (ready) { close(); return; }
			open();
		});
		dialog.addEventListener('keydown', function (event) {
			if (!ready && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
		});
		button.addEventListener('click', function () {
			if (ready) close();
		});

		var parent = doc.body && doc.body.tagName !== 'FRAMESET' ? doc.body : doc.documentElement;
		parent.appendChild(host);
		open();
		if (!opts.reducedMotion) {
			// Next frame, so the bar starts empty.
			// Called as a method: Firefox content scripts throw on a detached
			// window function, which stopped the countdown before it began.
			var startBar = function () { bar.classList.add('run'); };
			if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(startBar);
			else win.setTimeout(startBar, 0);
		} else {
			bar.classList.add('run');
		}
		tick();
		// The countdown text moves every quarter second; the button turns on
		// exactly when the wait ends.
		timer = win.setInterval(tick, 250);
		readyTimer = win.setTimeout(tick, delay + 5);
		return {close: close, isReady: function () { return ready; }};
	}

	function isOpen(doc) {
		return !!doc.getElementById(HOST_ID);
	}

	return {
		MAX_MESSAGE: MAX_MESSAGE,
		DELAY_MS: DELAY_MS,
		MIN_HIDDEN_MS: MIN_HIDDEN_MS,
		HOST_ID: HOST_ID,
		cleanMessage: cleanMessage,
		normalize: normalize,
		normalizeStored: normalizeStored,
		palette: palette,
		isEligibleWindow: isEligibleWindow,
		show: show,
		isOpen: isOpen,
	};
})();
