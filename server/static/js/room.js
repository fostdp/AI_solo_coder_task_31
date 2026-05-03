const API_BASE = window.location.origin;
const ROOM_ID = window.location.pathname.split('/').pop();

let socket;
let currentRoomState = null;
let myUserId = null;

let serverTimeOffset = 0;
let timerAnimationFrame = null;

function getUserId() {
    let userId = localStorage.getItem('pomodoro_user_id');
    if (!userId) {
        userId = 'user_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        localStorage.setItem('pomodoro_user_id', userId);
    }
    return userId;
}

function getNicknameFromUrl() {
    const params = new URLSearchParams(window.location.search);
    return params.get('nickname') || '';
}

function formatTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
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

function showNotification(message) {
    const notification = document.getElementById('notification');
    const notificationText = document.getElementById('notificationText');
    
    notificationText.textContent = message;
    notification.classList.remove('hidden');
    
    setTimeout(() => {
        notification.classList.add('hidden');
    }, 3000);
}

function showSystemNotification(title, body) {
    if (window.electronAPI && window.electronAPI.showNotification) {
        window.electronAPI.showNotification(title, body);
        return;
    }
    
    if ('Notification' in window) {
        if (Notification.permission === 'granted') {
            try {
                new Notification(title, { body: body });
            } catch (e) {
                console.log('浏览器通知失败:', e);
            }
        } else if (Notification.permission !== 'denied') {
            Notification.requestPermission().then(permission => {
                if (permission === 'granted') {
                    try {
                        new Notification(title, { body: body });
                    } catch (e) {
                        console.log('浏览器通知失败:', e);
                    }
                }
            });
        }
    }
}

function showCopyToast() {
    const toast = document.getElementById('copyToast');
    toast.classList.remove('hidden');
    
    setTimeout(() => {
        toast.classList.add('hidden');
    }, 2000);
}

function getPriorityText(priority) {
    const map = { 1: '低', 2: '中', 3: '高' };
    return map[priority] || '中';
}

function getPriorityClass(priority) {
    const map = { 1: 'priority-low', 2: 'priority-medium', 3: 'priority-high' };
    return map[priority] || 'priority-medium';
}

function updateCurrentTaskDisplay(state) {
    const currentTaskDisplay = document.getElementById('currentTaskDisplay');
    const clearCurrentTaskBtn = document.getElementById('clearCurrentTaskBtn');
    
    if (state.current_task_id && state.tasks) {
        const currentTask = state.tasks.find(t => t.id === state.current_task_id);
        if (currentTask) {
            currentTaskDisplay.textContent = currentTask.title;
            clearCurrentTaskBtn.classList.remove('hidden');
        } else {
            currentTaskDisplay.textContent = '无';
            clearCurrentTaskBtn.classList.add('hidden');
        }
    } else {
        currentTaskDisplay.textContent = '无';
        clearCurrentTaskBtn.classList.add('hidden');
    }
}

function updateTasksList(tasks, currentTaskId) {
    const tasksList = document.getElementById('tasksList');
    
    if (!tasks || tasks.length === 0) {
        tasksList.innerHTML = '<p class="empty-message">暂无任务</p>';
        return;
    }
    
    tasksList.innerHTML = tasks.map(task => {
        const isCurrentTask = task.id === currentTaskId;
        const isCompleted = task.is_completed;
        
        return `
            <div class="task-item ${isCurrentTask ? 'current-task' : ''} ${isCompleted ? 'completed' : ''}" 
                 data-task-id="${task.id}">
                <div class="task-checkbox ${isCompleted ? 'checked' : ''}" data-action="toggle">
                    ${isCompleted ? '✓' : ''}
                </div>
                <div class="task-content">
                    <div class="task-title">${escapeHtml(task.title)}</div>
                    <div class="task-meta">
                        <span class="task-priority ${getPriorityClass(task.priority)}">
                            ${getPriorityText(task.priority)}
                        </span>
                        <span class="task-pomodoro">
                            🍅 ${task.pomodoros_completed}/${task.pomodoros_estimated}
                        </span>
                        ${task.description ? `<span>📝</span>` : ''}
                    </div>
                </div>
                <div class="task-actions">
                    <button class="task-action-btn" data-action="select" title="关联到此任务">
                        ${isCurrentTask ? '✓ 已关联' : '关联'}
                    </button>
                    <button class="task-action-btn delete" data-action="delete" title="删除">
                        🗑
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function updateRoomDisplay(state) {
    currentRoomState = state;
    
    if (state.server_time) {
        const now = Date.now() / 1000;
        serverTimeOffset = state.server_time - now;
    }
    
    document.getElementById('roomIdDisplay').textContent = state.room_id;
    updateTimerDisplay(state.pomodoro);
    updatePhaseDisplay(state.pomodoro);
    updateSessionCount(state.pomodoro);
    updateControlButtons(state.pomodoro);
    updateUsersList(state.users, state.pomodoro);
    updateCompletionsList(state.users);
    updateHistoryList(state.history);
    updateCurrentTaskDisplay(state);
    updateTasksList(state.tasks, state.current_task_id);
}

function getAccurateServerTime() {
    return (Date.now() / 1000) + serverTimeOffset;
}

function calculateTimeLeft(pomodoro) {
    if (!pomodoro.is_running || !pomodoro.start_time) {
        return pomodoro.time_left;
    }
    
    const currentServerTime = getAccurateServerTime();
    const elapsed = currentServerTime - pomodoro.start_time;
    const timeLeft = Math.max(0, Math.floor(pomodoro.initial_time - elapsed));
    
    return timeLeft;
}

function updateTimerDisplay(pomodoro) {
    const timerEl = document.getElementById('timerDisplay');
    
    if (timerAnimationFrame) {
        cancelAnimationFrame(timerAnimationFrame);
        timerAnimationFrame = null;
    }
    
    const timeLeft = calculateTimeLeft(pomodoro);
    timerEl.textContent = formatTime(timeLeft);
    
    if (pomodoro.is_running && pomodoro.start_time) {
        let lastUpdate = Date.now();
        
        function tick() {
            const now = Date.now();
            if (now - lastUpdate >= 1000) {
                const timeLeft = calculateTimeLeft(pomodoro);
                timerEl.textContent = formatTime(timeLeft);
                lastUpdate = now;
            }
            timerAnimationFrame = requestAnimationFrame(tick);
        }
        
        timerAnimationFrame = requestAnimationFrame(tick);
    }
}

function updatePhaseDisplay(pomodoro) {
    const phaseIndicator = document.getElementById('phaseIndicator');
    const phaseText = document.getElementById('phaseText');
    
    phaseIndicator.className = 'phase-indicator';
    phaseIndicator.classList.add(`phase-${pomodoro.phase}`);
    phaseText.textContent = getPhaseText(pomodoro.phase);
}

function updateSessionCount(pomodoro) {
    const sessionEl = document.getElementById('sessionCount');
    sessionEl.textContent = `已完成: ${pomodoro.work_sessions} 个番茄钟`;
}

function updateControlButtons(pomodoro) {
    const startBtn = document.getElementById('startBtn');
    const pauseBtn = document.getElementById('pauseBtn');
    const completeBtn = document.getElementById('completeBtn');
    
    if (pomodoro.is_running) {
        startBtn.classList.add('hidden');
        pauseBtn.classList.remove('hidden');
        
        if (pomodoro.phase === 'work') {
            completeBtn.classList.remove('hidden');
        } else {
            completeBtn.classList.add('hidden');
        }
    } else {
        startBtn.classList.remove('hidden');
        pauseBtn.classList.add('hidden');
        completeBtn.classList.add('hidden');
    }
}

function updateUsersList(users, pomodoro) {
    const usersList = document.getElementById('usersList');
    
    if (users.length === 0) {
        usersList.innerHTML = '<p class="empty-message">暂无成员</p>';
        return;
    }
    
    usersList.innerHTML = users.map(user => {
        const isCompleted = user.completed_current;
        const statusText = isCompleted ? '已完成' : (user.is_online ? '在线' : '离线');
        const statusClass = isCompleted ? 'completed' : '';
        const dotClass = user.is_online ? 'online-dot' : 'offline-dot';
        
        return `
            <div class="user-item" data-user-id="${user.id}">
                <div class="user-avatar" style="background-color: ${user.avatar_color}">
                    ${user.nickname.charAt(0)}
                </div>
                <div class="user-info">
                    <div class="user-name">${user.nickname}${user.id === myUserId ? ' (我)' : ''}</div>
                    <div class="user-status ${statusClass}">
                        <span class="${dotClass}" style="display: inline-block; margin-right: 4px;"></span>
                        ${statusText}
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function updateCompletionsList(users) {
    const completionsList = document.getElementById('completionsList');
    const completedUsers = users.filter(u => u.completed_current);
    
    if (completedUsers.length === 0) {
        completionsList.innerHTML = '<p class="empty-message">还没有人完成</p>';
        return;
    }
    
    completionsList.innerHTML = completedUsers.map(user => `
        <div class="completion-item">
            <span>✅</span>
            <span>${user.nickname} 已完成</span>
        </div>
    `).join('');
}

function updateHistoryList(history) {
    const historyList = document.getElementById('historyList');
    
    if (!history || history.length === 0) {
        historyList.innerHTML = '<p class="empty-message">暂无历史记录</p>';
        return;
    }
    
    historyList.innerHTML = history.map(item => {
        const timestamp = new Date(item.timestamp);
        const timeStr = timestamp.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        const usersStr = item.completed_by && item.completed_by.length > 0 
            ? item.completed_by.join(', ') 
            : '无人完成';
        
        return `
            <div class="history-item">
                <div>
                    <span class="history-phase">${item.phase === 'work' ? '工作' : '休息'}</span>
                    <span class="history-time">${timeStr}</span>
                </div>
                ${item.task_title ? `<div class="history-task">任务: ${item.task_title}</div>` : ''}
                <div class="history-users">完成: ${usersStr}</div>
            </div>
        `;
    }).join('');
}

function initSocket() {
    socket = io(API_BASE, {
        transports: ['websocket', 'polling']
    });
    
    socket.on('connect', () => {
        console.log('已连接到服务器');
        joinRoom();
    });
    
    socket.on('disconnect', () => {
        console.log('与服务器断开连接');
        showNotification('与服务器断开连接');
    });
    
    socket.on('error', (data) => {
        console.error('服务器错误:', data.message);
        showNotification('错误: ' + data.message);
        alert(data.message);
    });
    
    socket.on('joined_room', (state) => {
        console.log('已加入房间');
        updateRoomDisplay(state);
    });
    
    socket.on('room_updated', (state) => {
        updateRoomDisplay(state);
    });
    
    socket.on('user_joined', (data) => {
        showNotification(`${data.user.nickname} 加入了房间`);
    });
    
    socket.on('user_left', (data) => {
        showNotification(`${data.nickname} 离开了房间`);
    });
    
    socket.on('user_completed', (data) => {
        showNotification(`${data.nickname} 完成了本次番茄钟！`);
        showSystemNotification(
            '有人完成了番茄钟',
            `${data.nickname} 完成了本次番茄钟！`
        );
    });
    
    socket.on('pomodoro_completed', (data) => {
        let message = '';
        let title = '';
        if (data.previous_phase === 'work') {
            title = '工作时间结束！';
            message = `接下来是${data.next_phase === 'long_break' ? '长休息' : '短休息'}`;
        } else {
            title = '休息时间结束！';
            message = '准备开始下一个番茄钟';
        }
        showNotification(title + ' ' + message);
        showSystemNotification(title, message);
    });
    
    socket.on('task_created', (data) => {
        console.log('任务创建:', data.task);
    });
    
    socket.on('task_updated', (data) => {
        console.log('任务更新:', data.task);
    });
    
    socket.on('task_deleted', (data) => {
        console.log('任务删除:', data.task_id);
    });
    
    socket.on('current_task_changed', (data) => {
        console.log('当前任务改变:', data.task_id);
    });
}

function joinRoom() {
    myUserId = getUserId();
    const nickname = getNicknameFromUrl();
    
    socket.emit('join_room', {
        room_id: ROOM_ID,
        user_id: myUserId,
        nickname: nickname
    });
}

function leaveRoom() {
    if (timerAnimationFrame) {
        cancelAnimationFrame(timerAnimationFrame);
    }
    
    if (socket) {
        socket.emit('leave_room');
        socket.disconnect();
    }
    window.location.href = API_BASE;
}

function startPomodoro() {
    if (socket) {
        socket.emit('start_pomodoro');
    }
}

function pausePomodoro() {
    if (socket) {
        socket.emit('pause_pomodoro');
    }
}

function resetPomodoro() {
    if (confirm('确定要重置番茄钟吗？')) {
        if (socket) {
            socket.emit('reset_pomodoro');
        }
    }
}

function completePomodoro() {
    if (socket) {
        socket.emit('complete_pomodoro');
    }
}

function copyRoomId() {
    navigator.clipboard.writeText(ROOM_ID).then(() => {
        showCopyToast();
    }).catch(err => {
        console.error('复制失败:', err);
        
        const textArea = document.createElement('textarea');
        textArea.value = ROOM_ID;
        document.body.appendChild(textArea);
        textArea.select();
        try {
            document.execCommand('copy');
            showCopyToast();
        } catch (e) {
            console.error('备用复制方法也失败:', e);
        }
        document.body.removeChild(textArea);
    });
}

function requestNotificationPermission() {
    if (window.electronAPI) {
        return;
    }
    
    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission();
    }
}

function showAddTaskForm() {
    document.getElementById('addTaskForm').classList.remove('hidden');
    document.getElementById('addTaskBtn').classList.add('hidden');
    document.getElementById('newTaskTitle').focus();
}

function hideAddTaskForm() {
    document.getElementById('addTaskForm').classList.add('hidden');
    document.getElementById('addTaskBtn').classList.remove('hidden');
    
    document.getElementById('newTaskTitle').value = '';
    document.getElementById('newTaskDesc').value = '';
    document.getElementById('newTaskPriority').value = '2';
    document.getElementById('newTaskEstimate').value = '1';
}

function createTask() {
    const title = document.getElementById('newTaskTitle').value.trim();
    const description = document.getElementById('newTaskDesc').value.trim();
    const priority = parseInt(document.getElementById('newTaskPriority').value);
    const estimate = parseInt(document.getElementById('newTaskEstimate').value);
    
    if (!title) {
        alert('请输入任务标题');
        return;
    }
    
    if (socket) {
        socket.emit('create_task', {
            title: title,
            description: description,
            priority: priority,
            pomodoros_estimated: Math.max(1, Math.min(10, estimate))
        });
    }
    
    hideAddTaskForm();
}

function handleTaskClick(event) {
    const taskItem = event.target.closest('.task-item');
    if (!taskItem) return;
    
    const taskId = taskItem.dataset.taskId;
    const action = event.target.dataset.action;
    
    if (action === 'toggle') {
        if (socket) {
            socket.emit('toggle_task_complete', { task_id: taskId });
        }
    } else if (action === 'select') {
        if (currentRoomState && currentRoomState.current_task_id === taskId) {
            if (socket) {
                socket.emit('set_current_task', { task_id: null });
            }
        } else {
            if (socket) {
                socket.emit('set_current_task', { task_id: taskId });
            }
        }
    } else if (action === 'delete') {
        if (confirm('确定要删除这个任务吗？')) {
            if (socket) {
                socket.emit('delete_task', { task_id: taskId });
            }
        }
    }
}

function clearCurrentTask() {
    if (socket) {
        socket.emit('set_current_task', { task_id: null });
    }
}

document.getElementById('leaveRoomBtn').addEventListener('click', leaveRoom);
document.getElementById('startBtn').addEventListener('click', startPomodoro);
document.getElementById('pauseBtn').addEventListener('click', pausePomodoro);
document.getElementById('resetBtn').addEventListener('click', resetPomodoro);
document.getElementById('completeBtn').addEventListener('click', completePomodoro);
document.getElementById('copyRoomIdBtn').addEventListener('click', copyRoomId);

document.getElementById('addTaskBtn').addEventListener('click', showAddTaskForm);
document.getElementById('cancelAddTaskBtn').addEventListener('click', hideAddTaskForm);
document.getElementById('confirmAddTaskBtn').addEventListener('click', createTask);
document.getElementById('clearCurrentTaskBtn').addEventListener('click', clearCurrentTask);

document.getElementById('tasksList').addEventListener('click', handleTaskClick);

document.getElementById('newTaskTitle').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        createTask();
    }
});

window.addEventListener('beforeunload', () => {
    if (timerAnimationFrame) {
        cancelAnimationFrame(timerAnimationFrame);
    }
    
    if (socket) {
        socket.emit('leave_room');
    }
});

function init() {
    requestNotificationPermission();
    initSocket();
}

init();
