// Build-time environment. `npm run build` keeps these production defaults;
// the "env" task in gulpfile.js rewrites them in dist when
// ENVMARKER_API_BASE / ENVMARKER_APP_ORIGIN are set (e.g. for dev). Never
// put secrets here: this file ships inside the extension.
//
// appOrigin is where "Connect to your team" opens; appOrigins lists every
// origin allowed to hand a connection to the extension.
var ENVMARKER_ENV = {
	apiBase: 'https://us-central1-environment-marker-app.cloudfunctions.net',
	appOrigin: 'https://app.environmentmarker.io',
	// Only the web app may hand a connection to the extension. environmentmarker.io
	// is the marketing site (third-party scripts, no sign-in) since 26/11/2026.
	appOrigins: ['https://app.environmentmarker.io']
};

/** True when `origin` may connect the extension (exact match only). */
function envmarkerIsAppOrigin(origin) {
	var allowed = ENVMARKER_ENV.appOrigins || [ENVMARKER_ENV.appOrigin];
	return typeof origin === 'string' && allowed.indexOf(origin) > -1;
}
