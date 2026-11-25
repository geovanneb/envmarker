// First-run settings shared by every part of the extension (background,
// content script, popup and options). Classic script: one global function.

/** A fresh copy of the default local state (the published example rule). */
function envmarkerDefaultState() {
	return {
		last_update: new Date().getTime(),
		env_settings: [{
			uuid: '0ac126c8-9aff-452b-b76c-941104854128',
			name: 'EXAMPLE',
			address: 'environmentmarker.io',
			color: 'rgba(0, 85, 188, 1)',
			position: 1
		}],
		hosted_file: '',
		auto_import: 0
	};
}
