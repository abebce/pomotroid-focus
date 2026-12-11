const { contextBridge, ipcRenderer } = require('electron');
ipcRenderer.setMaxListeners(50);

// Listen for alert audio trigger from main process and play original Pomotroid MP3
ipcRenderer.on('host:event', (_e, { event, payload }) => {
  if (event === 'audio:alert') {
    try {
      const vol = typeof payload?.volume === 'number' ? payload.volume : 1.0;
      if (vol > 0) {
        const audio = new Audio('/audio/alert-work.mp3');
        audio.volume = Math.max(0, Math.min(1, vol));
        audio.play().catch(() => {});
      }
    } catch {}
  }
});

contextBridge.exposeInMainWorld('pomoHost', {
  invoke: (cmd, args) => ipcRenderer.invoke('pomo:invoke', cmd, args || {}),
  winControl: (action, arg) => ipcRenderer.invoke('pomo:win', action, arg),
  on: (eventName, callback) => {
    const listener = (_e, data) => {
      if (data && data.event === eventName) {
        callback(data.payload);
      }
    };
    ipcRenderer.on('host:event', listener);
    return () => {
      ipcRenderer.removeListener('host:event', listener);
    };
  },
});
