// Rule matching shared by the content script and tests. Classic script
// (content scripts are not modules): everything hangs off EnvMatcher.
//
// Semantics (RULE-01):
// - `regex:<expr>` matches when it matches the hostname or the full URL.
//   Before 28/11/2026 only the hostname was tested, so a regex could never
//   tell SaaS environments apart by the id in their path (GitHub issue #31);
//   rules written for the hostname still match as before.
// - anything else is a plain substring of the full URL.
// Precedence (EXT-01, revised 27/11/2026):
// 1. A team rule always wins over the user's own rules. Local rules are never
//    changed or deleted; they apply again as soon as no team rule matches.
// 2. Among team rules (possibly from several projects or teams), the most
//    specific wins: a URL rule beats a regex rule, and a longer URL beats a
//    shorter one ("staging.example.com" over "example.com"). Ties keep the
//    server's order (team, project, rule name, id), so the result never
//    depends on timing. Before, the first rule in alphabetical order won,
//    so a broad rule in one project could hide a precise one in another.
// 3. If no team rule matches, the most specific local URL rule wins (the
//    longest address; ties keep the user's order), otherwise the first
//    matching regex rule. Before 28/11/2026 the first matching URL rule won,
//    so "host.com" listed before "dev.host.com" labeled the dev site as the
//    production one (GitHub issue #1).
//
// Local rules belong to the user who wrote them and keep working as they
// did without an account: the slow-regex guard and the size limit apply
// only to team rules, which one person pushes to many browsers.
var EnvMatcher = (function () {
	var MAX_ADDRESS = 500;
	var MAX_HOSTNAME = 253;
	// Regexes only ever see this much of the URL. With the budget below the
	// worst accepted expression stays near 50 ms at this length (security
	// audit 04/12/2026: 2048 let a quadratic pattern take seconds).
	var MAX_URL = 512;

	// Rejects shapes that make backtracking explode: backreferences, repeated
	// groups holding a quantifier (including ?) or an alternation, e.g. (a+)+,
	// (a|aa)*, (aa?)+, (.?){40}, and expressions over the budget. Each repeat
	// (* + {n,m}) can multiply the work by the input length (512 = 2^9), each
	// branch (? or |) can double it, and a search not starting with ^ is
	// retried at every position. The estimate must stay within 2^20 steps
	// (about 20 ms). A choice of distinct plain words where none starts
	// another, like (dev|qa|stg), is free: only one can match at a time.
	// Same check as the server (web-app/functions/src/domain/extensionConfig.ts)
	// and the app (web-app/src/domain/Models/RegexSafety.ts); keep them in sync.
	// A pathological pattern must never freeze the page (RULE-01).
	var MAX_REPEATS = 2;
	var MAX_BRANCHES = 6;
	var INPUT_BITS = 9;
	var COST_BITS = 20;
	var BRACE_QUANTIFIER = /^\{\d+(,\d*)?\}/;
	var MODIFIER_GROUP = /\(\?[a-zA-Z-]+:/;
	function newGroup(literal) {
		return {quantified: false, alternation: false, literal: literal, branches: ['']};
	}
	function deterministicWords(group) {
		if (!group.literal) return false;
		var words = group.branches;
		if (words.some(function (w) { return !w; })) return false;
		return words.every(function (w, i) {
			return words.every(function (other, j) { return i === j || other.indexOf(w) !== 0; });
		});
	}
	function isSafeRegexSource(source) {
		if (typeof source !== 'string' || !source || source.length > MAX_ADDRESS) return false;
		if (/\\[1-9]/.test(source)) return false;
		var literalsAllowed = !MODIFIER_GROUP.test(source);
		var root = newGroup(literalsAllowed);
		var stack = [root];
		var repeats = 0;
		var branches = 0;
		var afterQuantifier = false;
		function notLiteral() { stack.forEach(function (g) { g.literal = false; }); }
		function addText(text) {
			var top = stack[stack.length - 1];
			top.branches[top.branches.length - 1] += text;
		}
		for (var i = 0; i < source.length; i++) {
			var c = source[i];
			var top = stack[stack.length - 1];
			// Lazy modifier (*?, +?, ??, {n}?), not another quantifier.
			if (c === '?' && afterQuantifier) { afterQuantifier = false; continue; }
			// '{' is a quantifier only as {n}, {n,} or {n,m}; otherwise it is a
			// literal and the scan goes on (it must not hide what follows).
			var braces = c === '{' ? BRACE_QUANTIFIER.exec(source.slice(i)) : null;
			if (c === '*' || c === '+' || c === '?' || braces) {
				if (c === '?') branches++; else repeats++;
				if (repeats > MAX_REPEATS || branches > MAX_BRANCHES) return false;
				if (stack.length > 1) top.quantified = true;
				notLiteral();
				if (braces) i += braces[0].length - 1;
				afterQuantifier = true;
				continue;
			}
			afterQuantifier = false;
			if (c === '\\') {
				// \. \- \/ are the character itself; \d \w \s \b... are classes.
				var next = source[i + 1] || '';
				if (!next || /[A-Za-z0-9]/.test(next)) notLiteral(); else addText(next);
				i++;
				continue;
			}
			if (c === '[') {
				// Skip character classes; quantifiers inside them are literals.
				notLiteral();
				var j = i + 1;
				while (j < source.length && source[j] !== ']') { if (source[j] === '\\') j++; j++; }
				i = j;
				continue;
			}
			if (c === '(') {
				notLiteral();
				stack.push(newGroup(literalsAllowed));
				// Group syntax such as (?: (?= (?! (?<= (?<name> is not a quantifier.
				if (source[i + 1] === '?') {
					i += 2;
					if (source[i] === '<' && source[i + 1] !== '=' && source[i + 1] !== '!') {
						while (i < source.length && source[i] !== '>') i++;
					} else if (source[i] === '<') {
						i++;
					}
				}
				continue;
			}
			if (c === '|') { top.alternation = true; top.branches.push(''); continue; }
			if (c === ')' && stack.length > 1) {
				var group = stack.pop();
				if (group.alternation && !deterministicWords(group)) {
					branches += group.branches.length - 1;
					if (branches > MAX_BRANCHES) return false;
				}
				var after = source[i + 1];
				var repeated = after === '*' || after === '+' || BRACE_QUANTIFIER.test(source.slice(i + 1));
				if (repeated && (group.quantified || group.alternation)) return false;
				if (stack.length > 1 && group.quantified) stack[stack.length - 1].quantified = true;
				continue;
			}
			if ('.^$'.indexOf(c) > -1) notLiteral(); else addText(c);
		}
		if (stack.length > 1) return false;
		if (root.alternation && !deterministicWords(root)) branches += root.branches.length - 1;
		if (branches > MAX_BRANCHES) return false;
		var anchored = source[0] === '^' && !root.alternation;
		return (anchored ? 0 : INPUT_BITS) + INPUT_BITS * repeats + branches <= COST_BITS;
	}

	function compileOne(rule, origin) {
		if (!rule || typeof rule.address !== 'string') return null;
		var managed = origin === 'managed';
		var address = managed ? rule.address.trim() : rule.address;
		if (!address || (managed && address.length > MAX_ADDRESS)) return null;
		var compiled = Object.assign({}, rule, {origin: origin});
		if (address.indexOf('regex:') === 0) {
			var source = address.slice(6);
			if (managed && !isSafeRegexSource(source)) return null;
			try { compiled.regex = new RegExp(source); } catch (e) { return null; }
		} else {
			compiled.substring = address;
		}
		return compiled;
	}

	function compile(rules, origin) {
		return (Array.isArray(rules) ? rules : [])
			.map(function (rule) { return compileOne(rule, origin); })
			.filter(Boolean);
	}

	function matches(rule, href, hostname) {
		if (rule.regex) {
			return rule.regex.test(String(hostname).slice(0, MAX_HOSTNAME)) ||
				rule.regex.test(String(href).slice(0, MAX_URL));
		}
		return String(href).indexOf(rule.substring) > -1;
	}

	/** Returns the rule to display for this page, or null. */
	function findMatch(managed, local, href, hostname) {
		var best = null;
		var bestRank = null;
		for (var i = 0; i < managed.length; i++) {
			if (!matches(managed[i], href, hostname)) continue;
			// [is regex, -address length]: smaller is more specific. The strict
			// comparison keeps the earlier rule on a tie (server order).
			var rank = managed[i].regex ? [1, 0] : [0, -managed[i].substring.length];
			if (!bestRank || rank[0] < bestRank[0] || (rank[0] === bestRank[0] && rank[1] < bestRank[1])) {
				best = managed[i];
				bestRank = rank;
			}
		}
		if (best) return best;
		var bestLocal = null;
		for (var j = 0; j < local.length; j++) {
			if (local[j].regex || !matches(local[j], href, hostname)) continue;
			if (!bestLocal || local[j].substring.length > bestLocal.substring.length) bestLocal = local[j];
		}
		if (bestLocal) return bestLocal;
		for (var k = 0; k < local.length; k++) {
			if (local[k].regex && matches(local[k], href, hostname)) return local[k];
		}
		return null;
	}

	/**
	 * Adds or replaces one local rule (by uuid, else by address for legacy
	 * files) and returns the new list. Team rules are never stored locally.
	 */
	function upsertLocalRule(settings, config) {
		if (!config || (typeof config.uuid === 'string' && config.uuid.indexOf('managed:') === 0)) return null;
		var list = Array.isArray(settings) ? settings.slice() : [];
		var index = list.findIndex(function (r) { return r && r.uuid == config.uuid; });
		if (index === -1) index = list.findIndex(function (r) { return r && r.address === config.address; });
		if (index === -1) list.push(config); else list[index] = config;
		return list;
	}

	return {
		isSafeRegexSource: isSafeRegexSource,
		compile: compile,
		findMatch: findMatch,
		upsertLocalRule: upsertLocalRule,
		MAX_ADDRESS: MAX_ADDRESS,
	};
})();
