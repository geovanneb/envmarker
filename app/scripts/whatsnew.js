// Team trial announcement (conversion train, 19/12/2026). Classic script,
// shared by the service worker, the popup, the options page and the
// "What's new" page. Pure decisions here; the callers do the I/O.
//
// Nothing is measured inside the extension (PRIVACY.md stays as it is):
// every link carries utm_* values, so the site and the app count the
// clicks in their own logs.
//
// Two Remote Config keys, both off by default, decide what people see:
// - whats_new_tab: open the "What's new" page once after the update.
// - new_badge: show "NEW" on the toolbar icon until the popup is opened.
// Both need the team launch flag, and neither shows to a browser already
// connected to a team.
var EnvWhatsNew = (function () {
	/** Change it to announce something new: everyone sees it once again. */
	var ANNOUNCEMENT_ID = 'team-trial-2026-12';
	var PENDING_KEY = 'whats_new_pending';
	var SEEN_KEY = 'whats_new_seen';
	var BADGE_SEEN_KEY = 'new_badge_seen';
	var TAB_FLAG_KEY = 'whats_new_tab';
	var BADGE_FLAG_KEY = 'new_badge';
	var CAMPAIGN = 'team_trial';

	/**
	 * Sign-up link for the Team trial, with where the click came from
	 * (popup, whats_new, export). The app keeps ?plan=team for the plan
	 * step and the utm_* values for its funnel log.
	 */
	function trialUrl(appOrigin, medium) {
		var params = 'plan=team&utm_source=extension&utm_medium=' + encodeURIComponent(medium) +
			'&utm_campaign=' + CAMPAIGN;
		return appOrigin.replace(/\/$/, '') + '/auth/signup?' + params;
	}

	/** Site link with the same tagging, for "learn more" links. */
	function siteUrl(href, medium) {
		var separator = href.indexOf('?') > -1 ? '&' : '?';
		return href + separator + 'utm_source=extension&utm_medium=' + encodeURIComponent(medium) +
			'&utm_campaign=' + CAMPAIGN;
	}

	/** Only an update (not a first install) waits for the announcement. */
	function pendingAfterInstall(reason, seenId) {
		return reason === 'update' && seenId !== ANNOUNCEMENT_ID;
	}

	function offerVisible(state) {
		return state.launched === true && !state.connected;
	}

	/** Open the page now? Once per announcement, after the update only. */
	function shouldOpenTab(state) {
		return offerVisible(state) && state.tabEnabled === true &&
			state.pending === ANNOUNCEMENT_ID && state.seenId !== ANNOUNCEMENT_ID;
	}

	/**
	 * Text for the toolbar badge: "NEW" or nothing. Only after an update (a
	 * new install already shows the team card), until the popup is opened.
	 */
	function badgeText(state) {
		var updated = state.pending === ANNOUNCEMENT_ID || state.seenId === ANNOUNCEMENT_ID;
		var show = offerVisible(state) && state.badgeEnabled === true && updated &&
			state.badgeSeenId !== ANNOUNCEMENT_ID;
		return show ? 'NEW' : '';
	}

	/** Reads the stored state the decisions above need. */
	function readState(local) {
		var managed = local[EnvManaged.MANAGED_KEY];
		return {
			launched: local[EnvManaged.LAUNCH_KEY] === true,
			connected: !!(managed && managed.uid),
			tabEnabled: local[TAB_FLAG_KEY] === true,
			badgeEnabled: local[BADGE_FLAG_KEY] === true,
			pending: local[PENDING_KEY] || null,
			seenId: local[SEEN_KEY] || null,
			badgeSeenId: local[BADGE_SEEN_KEY] || null,
		};
	}

	var STORAGE_KEYS = [EnvManaged.LAUNCH_KEY, EnvManaged.MANAGED_KEY, TAB_FLAG_KEY, BADGE_FLAG_KEY,
		PENDING_KEY, SEEN_KEY, BADGE_SEEN_KEY];

	return {
		ANNOUNCEMENT_ID: ANNOUNCEMENT_ID,
		PENDING_KEY: PENDING_KEY,
		SEEN_KEY: SEEN_KEY,
		BADGE_SEEN_KEY: BADGE_SEEN_KEY,
		TAB_FLAG_KEY: TAB_FLAG_KEY,
		BADGE_FLAG_KEY: BADGE_FLAG_KEY,
		STORAGE_KEYS: STORAGE_KEYS,
		trialUrl: trialUrl,
		siteUrl: siteUrl,
		pendingAfterInstall: pendingAfterInstall,
		shouldOpenTab: shouldOpenTab,
		badgeText: badgeText,
		readState: readState,
	};
})();
