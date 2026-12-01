// modal.js checks the address on an interval when the browser has no
// Navigation API (JSDOM has none). A real JSDOM interval in a window the test
// never closes keeps `node --test` running forever, so content-script windows
// get Node intervals that do not hold the process open.
function unrefIntervals(w) {
  w.setInterval = (fn, ms) => {
    const timer = setInterval(fn, ms);
    timer.unref();
    return timer;
  };
  w.clearInterval = (timer) => clearInterval(timer);
  return w;
}

module.exports = {unrefIntervals};
