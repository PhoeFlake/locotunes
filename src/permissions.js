(function () {
  'use strict';

  const statusEl = document.getElementById('permStatus');
  const btnAllow = document.getElementById('btnAllow');
  let requesting = false;

  async function requestCamera() {
    if (requesting) return;
    requesting = true;
    btnAllow.disabled = true;
    statusEl.className = 'status';
    statusEl.textContent = 'Waiting for browser camera prompt...';

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      stream.getTracks().forEach((track) => track.stop());

      statusEl.className = 'status ok';
      statusEl.textContent = 'Camera granted! Returning to LocoTunes...';
      chrome.runtime.sendMessage({ type: 'CAMERA_PERMISSION_GRANTED' }).catch(() => {});

      setTimeout(() => {
        window.close();
      }, 600);
    } catch (err) {
      requesting = false;
      btnAllow.disabled = false;
      statusEl.className = 'status bad';
      statusEl.textContent =
        err && err.message
          ? `Permission blocked: ${err.message}`
          : 'Camera permission was denied. Allow camera access and try again.';
    }
  }

  btnAllow.addEventListener('click', requestCamera);
  requestCamera();
})();
