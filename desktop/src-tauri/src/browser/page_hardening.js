// EXTERNAL(Tauri): Tauri provides no per-webview permission manifest or hook for child
// webviews, requiring browser permission APIs to be blocked via a pre-page injected script.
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
  }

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
