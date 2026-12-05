// Injected into every browser pane document before the page's own script runs.
//
// Tauri has no per-webview permission hook, so the browser capabilities a page
// can reach without asking the app are refused here instead of in a permission
// manifest. This file holds no secret, reads no app state and never talks to
// the app: it only takes away the prompts a page could otherwise raise.
(function () {
  function denied(what) {
    var error = new Error(what + ' is blocked in a VibeGrid browser pane');
    error.name = 'NotAllowedError';
    return error;
  }

  try {
    if (navigator.mediaDevices) {
      var reject = function () {
        return Promise.reject(denied('Camera and microphone access'));
      };
      navigator.mediaDevices.getUserMedia = reject;
      if (navigator.mediaDevices.getDisplayMedia) {
        navigator.mediaDevices.getDisplayMedia = reject;
      }
    }
  } catch (error) {
    /* a page that froze this keeps its own */
  }

  try {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: function (_ok, fail) {
          if (typeof fail === 'function') fail(denied('Geolocation'));
        },
        watchPosition: function () {
          return 0;
        },
        clearWatch: function () {},
      },
    });
  } catch (error) {
    /* ignore */
  }

  try {
    var Blocked = function () {
      throw denied('Notifications');
    };
    Blocked.permission = 'denied';
    Blocked.requestPermission = function () {
      return Promise.resolve('denied');
    };
    window.Notification = Blocked;
  } catch (error) {
    /* ignore */
  }

  // A file picker is the one upload path a page can open on its own. The click
  // is cancelled in the capture phase, before the platform dialog exists.
  document.addEventListener(
    'click',
    function (event) {
      var target = event.target;
      if (target && target.tagName === 'INPUT' && target.type === 'file') {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true,
  );

  // A dropped file is the other one.
  window.addEventListener(
    'drop',
    function (event) {
      if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files.length) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true,
  );
})();
