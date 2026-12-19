// "What's new" page (EnvWhatsNew). Localized like the other pages; the
// trial link is built here so the app origin follows the build (env.js).
_i18n();
document.documentElement.lang = (chrome.i18n.getUILanguage && chrome.i18n.getUILanguage()) || 'en';
document.getElementById('whats-new-trial').href = EnvWhatsNew.trialUrl(ENVMARKER_ENV.appOrigin, 'whats_new');
document.getElementById('whats-new-close').addEventListener('click', function() {
	window.close();
});
