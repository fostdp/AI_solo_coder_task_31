const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    showNotification: (title, body) => {
        ipcRenderer.send('show-notification', title, body);
    },
    
    getPomodoroState: () => {
        return ipcRenderer.send('get-pomodoro-state');
    },
    
    onPomodoroStateUpdate: (callback) => {
        ipcRenderer.on('pomodoro-state-update', (event, state) => {
            callback(state);
        });
    },
    
    removeAllListeners: () => {
        ipcRenderer.removeAllListeners('pomodoro-state-update');
    }
});

window.addEventListener('DOMContentLoaded', () => {
    console.log('Electron preload loaded');
    
    if (Notification.permission !== 'granted') {
        Notification.requestPermission();
    }
});
