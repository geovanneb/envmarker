// Runs in the page's own JavaScript world (manifest "world": "MAIN") because
// an isolated content script cannot see the page calling history.pushState.
// It only announces that the URL changed; it reads and sends nothing.
(function () {
	var notify = function () {
		window.dispatchEvent(new Event('envmarker:locationchange'));
	};
	['pushState', 'replaceState'].forEach(function (name) {
		var original = history[name];
		if (typeof original !== 'function') return;
		history[name] = function () {
			var result = original.apply(this, arguments);
			notify();
			return result;
		};
	});
})();
