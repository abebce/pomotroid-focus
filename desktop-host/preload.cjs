const { contextBridge, ipcRenderer } = require('electron');
ipcRenderer.setMaxListeners(50);

// Persistent multi-chime alarm controller: repeats the alert chime so it is hard to miss,
// and notifies main process when playback finishes naturally so UI state stays in sync.
let activeAudio = null;
let alarmTimer = null;
let isRinging = false;

function stopAlarm(notifyFinished = false) {
  const wasRinging = isRinging;
  isRinging = false;
  if (alarmTimer) {
    clearTimeout(alarmTimer);
    alarmTimer = null;
  }
  if (activeAudio) {
    try {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {}
    activeAudio = null;
  }
  if (notifyFinished && wasRinging) {
    ipcRenderer.invoke('pomo:invoke', 'alarm_finished', {}).catch(() => {});
  }
}

function startAlarm(vol, sound = '/audio/alert-work.mp3', repeats = 6, gapMs = 450) {
  stopAlarm(false);
  if (vol <= 0 || repeats <= 0) {
    ipcRenderer.invoke('pomo:invoke', 'alarm_finished', {}).catch(() => {});
    return;
  }

  isRinging = true;
  let remaining = repeats;

  const playNext = () => {
    if (!isRinging || remaining <= 0) {
      stopAlarm(true);
      return;
    }
    remaining -= 1;
    try {
      const audio = new Audio(sound);
      audio.volume = Math.max(0, Math.min(1, vol));
      activeAudio = audio;

      const scheduleNext = () => {
        if (!isRinging) return;
        if (remaining > 0) {
          alarmTimer = setTimeout(playNext, gapMs);
        } else {
          stopAlarm(true);
        }
      };

      audio.onended = scheduleNext;
      audio.onerror = () => stopAlarm(true);
      audio.play().catch(() => stopAlarm(true));
    } catch {
      stopAlarm(true);
    }
  };

  playNext();
}

// Listen for alert audio trigger from main process
ipcRenderer.on('host:event', (_e, { event, payload }) => {
  if (event === 'audio:alert') {
    const vol = typeof payload?.volume === 'number' ? payload.volume : 1.0;
    const sound = typeof payload?.sound === 'string' ? payload.sound : '/audio/alert-work.mp3';
    const repeats = typeof payload?.repeats === 'number' ? payload.repeats : 6;
    const gapMs = typeof payload?.gapMs === 'number' ? payload.gapMs : 450;
    startAlarm(vol, sound, repeats, gapMs);
  } else if (event === 'audio:stop') {
    stopAlarm(false);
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
