const { app, BrowserWindow, Tray, Menu, nativeImage, Notification, ipcMain } = require('electron');
const path = require('path');
const io = require('socket.io-client');

const SERVER_URL = 'http://localhost:5000';

let mainWindow = null;
let tray = null;
let socket = null;
let currentRoomState = null;
let isQuitting = false;

function createWindow() {
    const windowState = getWindowState();
    
    mainWindow = new BrowserWindow({
        width: windowState.width || 1200,
        height: windowState.height || 800,
        x: windowState.x,
        y: windowState.y,
        minWidth: 800,
        minHeight: 600,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        },
        icon: getAppIcon(),
        title: '团队番茄钟'
    });

    mainWindow.loadURL(SERVER_URL);

    mainWindow.on('close', (event) => {
        if (!isQuitting) {
            event.preventDefault();
            saveWindowState(mainWindow);
            mainWindow.hide();
            
            if (Notification.isSupported()) {
                const notification = new Notification({
                    title: '团队番茄钟',
                    body: '应用已最小化到系统托盘',
                    icon: getAppIcon()
                });
                notification.show();
            }
        }
    });

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

function getAppIcon() {
    try {
        if (process.platform === 'win32') {
            return nativeImage.createFromPath(path.join(__dirname, 'icon.ico'));
        } else if (process.platform === 'darwin') {
            return nativeImage.createFromPath(path.join(__dirname, 'icon.icns'));
        }
        return nativeImage.createFromPath(path.join(__dirname, 'icon.png'));
    } catch (e) {
        return null;
    }
}

function createTray() {
    const icon = getAppIcon() || nativeImage.createEmpty();
    if (icon.isEmpty()) {
        console.warn('未找到托盘图标');
    }
    
    tray = new Tray(icon);
    
    updateTrayMenu();
    
    tray.on('double-click', () => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) {
                mainWindow.restore();
            }
            mainWindow.show();
            mainWindow.focus();
        }
    });
}

function updateTrayMenu() {
    const menuItems = [
        {
            label: '显示窗口',
            click: () => {
                if (mainWindow) {
                    mainWindow.show();
                    mainWindow.focus();
                }
            }
        },
        { type: 'separator' }
    ];
    
    if (currentRoomState) {
        const pomodoro = currentRoomState.pomodoro;
        const phaseText = getPhaseText(pomodoro.phase);
        const timeText = formatTime(pomodoro.time_left);
        const statusText = pomodoro.is_running ? '运行中' : '已暂停';
        
        menuItems.push(
            { label: `当前状态: ${phaseText}`, enabled: false },
            { label: `剩余时间: ${timeText}`, enabled: false },
            { label: `状态: ${statusText}`, enabled: false },
            { type: 'separator' }
        );
    }
    
    menuItems.push(
        {
            label: '退出',
            click: () => {
                isQuitting = true;
                if (socket) {
                    socket.disconnect();
                }
                app.quit();
            }
        }
    );
    
    const contextMenu = Menu.buildFromTemplate(menuItems);
    tray.setContextMenu(contextMenu);
    
    if (currentRoomState) {
        const pomodoro = currentRoomState.pomodoro;
        const timeText = formatTime(pomodoro.time_left);
        tray.setToolTip(`团队番茄钟 - ${getPhaseText(pomodoro.phase)}: ${timeText}`);
    } else {
        tray.setToolTip('团队番茄钟');
    }
}

function getPhaseText(phase) {
    const phaseMap = {
        'idle': '准备开始',
        'work': '工作时间',
        'short_break': '短休息',
        'long_break': '长休息'
    };
    return phaseMap[phase] || phase;
}

function formatTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function showSystemNotification(title, body) {
    if (Notification.isSupported()) {
        const notification = new Notification({
            title: title,
            body: body,
            icon: getAppIcon(),
            silent: false
        });
        
        notification.on('click', () => {
            if (mainWindow) {
                mainWindow.show();
                mainWindow.focus();
            }
        });
        
        notification.show();
    }
}

function initSocket() {
    socket = io(SERVER_URL, {
        transports: ['websocket', 'polling']
    });
    
    socket.on('connect', () => {
        console.log('桌面客户端已连接到服务器');
    });
    
    socket.on('disconnect', () => {
        console.log('桌面客户端与服务器断开连接');
    });
    
    socket.on('room_updated', (state) => {
        currentRoomState = state;
        updateTrayMenu();
        
        if (mainWindow) {
            mainWindow.webContents.send('pomodoro-state-update', state);
        }
    });
    
    socket.on('pomodoro_completed', (data) => {
        let title = '';
        let message = '';
        
        if (data.previous_phase === 'work') {
            title = '工作时间结束！';
            message = `接下来是${data.next_phase === 'long_break' ? '长休息' : '短休息'}时间`;
        } else {
            title = '休息时间结束！';
            message = '准备开始下一个番茄钟';
        }
        
        showSystemNotification(title, message);
        
        if (mainWindow && mainWindow.isVisible()) {
            mainWindow.flashFrame(true);
            setTimeout(() => {
                if (mainWindow) mainWindow.flashFrame(false);
            }, 2000);
        }
    });
    
    socket.on('user_completed', (data) => {
        showSystemNotification(
            '有人完成了番茄钟',
            `${data.nickname} 完成了本次番茄钟！`
        );
    });
    
    socket.on('user_joined', (data) => {
        showSystemNotification(
            '新成员加入',
            `${data.user.nickname} 加入了房间`
        );
    });
}

function getWindowState() {
    try {
        const saved = app.getPath('userData');
        const statePath = path.join(saved, 'window-state.json');
        const fs = require('fs');
        if (fs.existsSync(statePath)) {
            return JSON.parse(fs.readFileSync(statePath, 'utf8'));
        }
    } catch (e) {
        console.log('未找到保存的窗口状态');
    }
    return {};
}

function saveWindowState(window) {
    try {
        const state = window.getBounds();
        const saved = app.getPath('userData');
        const statePath = path.join(saved, 'window-state.json');
        const fs = require('fs');
        fs.writeFileSync(statePath, JSON.stringify(state));
    } catch (e) {
        console.log('保存窗口状态失败');
    }
}

app.whenReady().then(() => {
    createWindow();
    createTray();
    initSocket();
    
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        } else if (mainWindow) {
            mainWindow.show();
        }
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        isQuitting = true;
        if (socket) {
            socket.disconnect();
        }
        app.quit();
    }
});

app.on('before-quit', () => {
    isQuitting = true;
    if (mainWindow) {
        saveWindowState(mainWindow);
    }
    if (socket) {
        socket.disconnect();
    }
});

ipcMain.on('show-notification', (event, title, body) => {
    showSystemNotification(title, body);
});

ipcMain.on('get-pomodoro-state', (event) => {
    event.reply('pomodoro-state', currentRoomState);
});
