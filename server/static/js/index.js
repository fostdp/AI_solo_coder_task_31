const API_BASE = window.location.origin;

function getUserId() {
    let userId = localStorage.getItem('pomodoro_user_id');
    if (!userId) {
        userId = 'user_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        localStorage.setItem('pomodoro_user_id', userId);
    }
    return userId;
}

function showLoading(show) {
    const overlay = document.getElementById('loadingOverlay');
    if (show) {
        overlay.classList.remove('hidden');
    } else {
        overlay.classList.add('hidden');
    }
}

function showError(message) {
    const toast = document.getElementById('errorToast');
    const messageEl = document.getElementById('errorMessage');
    
    messageEl.textContent = message;
    toast.classList.remove('hidden');
    toast.classList.add('error');
    
    setTimeout(() => {
        toast.classList.add('hidden');
        toast.classList.remove('error');
    }, 3000);
}

async function createRoom() {
    const roomName = document.getElementById('roomName').value.trim() || '番茄钟房间';
    
    showLoading(true);
    
    try {
        const response = await fetch(`${API_BASE}/api/rooms`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ name: roomName })
        });
        
        const data = await response.json();
        
        if (data.success) {
            window.location.href = `${API_BASE}/room/${data.room_id}`;
        } else {
            showError(data.error || '创建房间失败');
        }
    } catch (error) {
        console.error('创建房间错误:', error);
        showError('网络错误，请重试');
    } finally {
        showLoading(false);
    }
}

async function joinRoom() {
    const roomId = document.getElementById('joinRoomId').value.trim().toUpperCase();
    const nickname = document.getElementById('nickname').value.trim();
    
    if (!roomId) {
        showError('请输入房间号');
        return;
    }
    
    if (roomId.length !== 6) {
        showError('房间号应为6位字符');
        return;
    }
    
    showLoading(true);
    
    try {
        const response = await fetch(`${API_BASE}/api/rooms/${roomId}`);
        const data = await response.json();
        
        if (data.success) {
            let url = `${API_BASE}/room/${roomId}`;
            if (nickname) {
                const params = new URLSearchParams();
                params.append('nickname', nickname);
                url += '?' + params.toString();
            }
            window.location.href = url;
        } else {
            showError(data.error || '房间不存在');
        }
    } catch (error) {
        console.error('加入房间错误:', error);
        showError('网络错误，请重试');
    } finally {
        showLoading(false);
    }
}

document.getElementById('createRoomBtn').addEventListener('click', createRoom);
document.getElementById('joinRoomBtn').addEventListener('click', joinRoom);

document.getElementById('roomName').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') createRoom();
});

document.getElementById('joinRoomId').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') joinRoom();
});

document.getElementById('nickname').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') joinRoom();
});

document.getElementById('joinRoomId').addEventListener('input', (e) => {
    e.target.value = e.target.value.toUpperCase();
});
