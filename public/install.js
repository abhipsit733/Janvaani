/* Janvaani - home screen install.
   Turns the web app into something that opens from its own icon, full screen,
   and keeps working when the signal drops. Nothing here is needed to use the
   app in a normal browser tab. */
'use strict';

(function () {
  var say = function (message) {
    if (typeof window.toast === 'function') window.toast(message);
  };

  /* ---------- the Install button ---------- */
  var button = document.getElementById('install-btn');
  if (button) {
    button.classList.add('hidden'); // shown only when the browser can truly install
  } else {
    button = document.createElement('button');
    button.type = 'button';
    button.id = 'install-btn';
    button.className = 'ghost-btn hidden';
    button.textContent = 'Install app';
    var bar = document.querySelector('.topbar-actions');
    if (bar) bar.insertBefore(button, bar.firstChild);
  }

  var promptEvent = null;

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    promptEvent = event;
    button.classList.remove('hidden');
  });

  window.addEventListener('appinstalled', function () {
    promptEvent = null;
    button.classList.add('hidden');
    say('Janvaani added to your home screen');
  });

  button.addEventListener('click', async function () {
    if (!promptEvent) {
      say('Use your browser menu > Add to Home screen');
      return;
    }
    promptEvent.prompt();
    var choice = await promptEvent.userChoice;
    if (choice && choice.outcome === 'accepted') say('Adding to home screen...');
    promptEvent = null;
    button.classList.add('hidden');
  });

  /* ---------- offline support ---------- */
  // Service workers need https, localhost, or the installed app itself.
  var safeAddress = location.protocol === 'https:' ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1';

  if ('serviceWorker' in navigator && safeAddress) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () {
        // Offline support is a bonus; the app works fine without it.
      });
    });
  }

  /* ---------- microphone warm-up ---------- */
  // Microsoft Edge and Chrome hand the microphone to the speech service only
  // once the page has recording permission. Asking a moment before the first
  // listen makes the first tap on the mic work, instead of failing with
  // "not allowed" or "network". The typing box works either way.
  var Engine = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Engine || !Engine.prototype || Engine.prototype.__janvaaniPrimed) return;

  var start = Engine.prototype.start;
  var priming = false;

  var warmUp = function () {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return Promise.resolve();
    }
    return navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then(function (stream) {
        stream.getTracks().forEach(function (track) { track.stop(); });
      })
      .catch(function () {
        /* a denied microphone is reported by the app's own error handler */
      });
  };

  Engine.prototype.start = function () {
    var self = this;
    if (priming) return;
    priming = true;
    warmUp().then(function () {
      priming = false;
      try {
        start.call(self);
      } catch (err) {
        /* already running, or the engine is busy */
      }
    });
  };

  Engine.prototype.__janvaaniPrimed = true;
})();
