/*
 * Long rule lists on the options page (20/12/2026): search, the reminder
 * filter, changes to several rules at once and unsaved-change detection.
 *
 * Plain rule objects in, plain values out. options.js owns the DOM and calls
 * these helpers, so the behavior is tested without a page.
 *
 * A rule here is {uuid, name, address, color, fontSize, position, reminder},
 * where reminder is {enabled, message} or null, as _normalizeReminder makes it.
 */
var EnvRuleList = (function () {
	'use strict';

	var MAX_MESSAGE = 140;

	function reminderOn(rule) {
		return !!(rule && rule.reminder && rule.reminder.enabled === true);
	}

	function messageOf(rule) {
		return rule && rule.reminder && typeof rule.reminder.message === 'string' ? rule.reminder.message : '';
	}

	/** Search: the name or the address contains the text, ignoring case and outer spaces. */
	function matchesQuery(rule, query) {
		var q = String(query || '').trim().toLowerCase();
		if (!q) return true;
		return String(rule.name || '').toLowerCase().indexOf(q) > -1 ||
			String(rule.address || '').toLowerCase().indexOf(q) > -1;
	}

	/** Filter: 'all', 'on' (reminder on) or 'off'. Anything else counts as 'all'. */
	function matchesFilter(rule, filter) {
		if (filter === 'on') return reminderOn(rule);
		if (filter === 'off') return !reminderOn(rule);
		return true;
	}

	/** How many rules each filter chip would show for the current search. */
	function counts(rules, query) {
		var all = 0, on = 0;
		rules.forEach(function (rule) {
			if (!matchesQuery(rule, query)) return;
			all++;
			if (reminderOn(rule)) on++;
		});
		return {all: all, on: on, off: all - on};
	}

	/** uuids of the rules the list shows, in their order. */
	function visible(rules, query, filter) {
		return rules.filter(function (rule) {
			return matchesQuery(rule, query) && matchesFilter(rule, filter);
		}).map(function (rule) { return rule.uuid; });
	}

	/** One line of plain text, at most 140 characters (same rule as the dialog). */
	function cleanMessage(value) {
		// eslint-disable-next-line no-control-regex
		return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE);
	}

	/**
	 * The reminder a bulk action leaves on one rule, or null for none.
	 * action: {type: 'on'} | {type: 'off'} | {type: 'message', message, alsoOn}.
	 * Turning off keeps the message, so turning on again brings it back.
	 */
	function applyBulk(rule, action) {
		var enabled = reminderOn(rule);
		var message = messageOf(rule);
		if (action.type === 'on') enabled = true;
		else if (action.type === 'off') enabled = false;
		else if (action.type === 'message') {
			message = cleanMessage(action.message);
			if (action.alsoOn) enabled = true;
		}
		if (!enabled && !message) return null;
		return {enabled: enabled, message: message};
	}

	/** Whether a bulk action would change this rule. */
	function changes(rule, action) {
		var next = applyBulk(rule, action);
		var current = rule.reminder && (rule.reminder.enabled === true || messageOf(rule)) ?
			{enabled: reminderOn(rule), message: messageOf(rule)} : null;
		if (!next || !current) return !next !== !current;
		return next.enabled !== current.enabled || next.message !== current.message;
	}

	/** Rules whose own message a bulk message would replace (an empty one replaces nothing). */
	function replacedMessages(rules, message) {
		var next = cleanMessage(message);
		return rules.filter(function (rule) {
			var own = messageOf(rule);
			return own !== '' && own !== next;
		}).length;
	}

	/** The message shown in the bulk field: the one all selected rules share, or empty. */
	function sharedMessage(rules) {
		var found = null;
		for (var i = 0; i < rules.length; i++) {
			var own = messageOf(rules[i]);
			if (!own) continue;
			if (found === null) found = own;
			else if (found !== own) return '';
		}
		return found || '';
	}

	/**
	 * uuids between two rows of the list, both included (Shift+click).
	 * Empty when either row is not in the list.
	 */
	function range(order, fromUuid, toUuid) {
		var a = order.indexOf(fromUuid), b = order.indexOf(toUuid);
		if (a < 0 || b < 0) return [];
		return order.slice(Math.min(a, b), Math.max(a, b) + 1);
	}

	/** Comparable form of the list, to know whether something is unsaved. */
	function snapshot(rules) {
		return JSON.stringify(rules.map(function (rule) {
			var reminder = rule.reminder && (rule.reminder.enabled === true || messageOf(rule)) ?
				{enabled: reminderOn(rule), message: messageOf(rule)} : null;
			return [rule.uuid, rule.name || '', rule.address || '', String(rule.color || ''),
				String(rule.fontSize || 'auto'), String(rule.position || '1'), reminder];
		}));
	}

	return {
		MAX_MESSAGE: MAX_MESSAGE,
		reminderOn: reminderOn,
		messageOf: messageOf,
		matchesQuery: matchesQuery,
		matchesFilter: matchesFilter,
		counts: counts,
		visible: visible,
		cleanMessage: cleanMessage,
		applyBulk: applyBulk,
		changes: changes,
		replacedMessages: replacedMessages,
		sharedMessage: sharedMessage,
		range: range,
		snapshot: snapshot
	};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = EnvRuleList;
