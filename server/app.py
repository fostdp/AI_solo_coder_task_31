from flask import Flask, render_template, jsonify, request
from flask_socketio import SocketIO, emit, join_room, leave_room
import random
import string
from datetime import datetime
from dataclasses import dataclass, field
from typing import Dict, List, Optional
import threading
import time

app = Flask(__name__)
app.config['SECRET_KEY'] = 'pomodoro-secret-key-2024'
socketio = SocketIO(app, cors_allowed_origins="*", async_mode='threading')

POMODORO_WORK = 25 * 60
POMODORO_SHORT_BREAK = 5 * 60
POMODORO_LONG_BREAK = 15 * 60
MAX_USERS_PER_ROOM = 10

@dataclass
class Task:
    id: str
    title: str
    description: str = ''
    is_completed: bool = False
    priority: int = 1
    pomodoros_estimated: int = 1
    pomodoros_completed: int = 0
    created_at: datetime = field(default_factory=datetime.now)
    completed_at: Optional[datetime] = None
    created_by: str = ''

@dataclass
class User:
    id: str
    nickname: str
    avatar_color: str
    is_online: bool = True
    completed_current: bool = False
    joined_at: datetime = field(default_factory=datetime.now)

@dataclass
class Pomodoro:
    phase: str = 'idle'
    time_left: int = POMODORO_WORK
    is_running: bool = False
    work_sessions: int = 0
    start_time: Optional[float] = None
    initial_time: int = POMODORO_WORK

@dataclass
class Room:
    id: str
    name: str
    created_at: datetime = field(default_factory=datetime.now)
    users: Dict[str, User] = field(default_factory=dict)
    pomodoro: Pomodoro = field(default_factory=Pomodoro)
    history: List[Dict] = field(default_factory=list)
    tasks: Dict[str, Task] = field(default_factory=dict)
    current_task_id: Optional[str] = None

rooms: Dict[str, Room] = {}
sid_to_room: Dict[str, tuple] = {}

def generate_room_id():
    while True:
        room_id = ''.join(random.choices(string.ascii_uppercase + string.digits, k=6))
        if room_id not in rooms:
            return room_id

def generate_avatar_color():
    colors = ['#FF6B6B', '#4ECDC4', '#45B7D1', '#96CEB4', '#FFEAA7', '#DDA0DD', '#98D8C8', '#F7DC6F']
    return random.choice(colors)

def generate_nickname():
    adjectives = ['专注', '高效', '勤奋', '积极', '快乐', '聪明', '勇敢', '安静']
    nouns = ['番茄', '土豆', '胡萝卜', '番茄', '黄瓜', '辣椒', '洋葱', '大蒜']
    return f"{random.choice(adjectives)}{random.choice(nouns)}{random.randint(1, 99)}"

def get_next_phase(current_phase: str, work_sessions: int) -> tuple:
    if current_phase == 'idle' or current_phase == 'work':
        next_phase = 'short_break'
        next_duration = POMODORO_SHORT_BREAK
        if (work_sessions + 1) % 4 == 0:
            next_phase = 'long_break'
            next_duration = POMODORO_LONG_BREAK
    else:
        next_phase = 'work'
        next_duration = POMODORO_WORK
    return next_phase, next_duration

def update_pomodoro_timer():
    while True:
        for room_id, room in rooms.items():
            if room.pomodoro.is_running and room.pomodoro.start_time:
                elapsed = time.time() - room.pomodoro.start_time
                room.pomodoro.time_left = max(0, int(room.pomodoro.initial_time - elapsed))
                
                if room.pomodoro.time_left <= 0:
                    room.pomodoro.is_running = False
                    room.pomodoro.start_time = None
                    
                    if room.pomodoro.phase == 'work':
                        room.pomodoro.work_sessions += 1
                        
                        if room.current_task_id and room.current_task_id in room.tasks:
                            task = room.tasks[room.current_task_id]
                            task.pomodoros_completed += 1
                        
                        room.history.append({
                            'phase': 'work',
                            'completed_by': [u.nickname for u in room.users.values() if u.completed_current],
                            'timestamp': datetime.now().isoformat(),
                            'task_id': room.current_task_id,
                            'task_title': room.tasks[room.current_task_id].title if room.current_task_id and room.current_task_id in room.tasks else None
                        })
                        for user in room.users.values():
                            user.completed_current = False
                    
                    next_phase, next_duration = get_next_phase(room.pomodoro.phase, room.pomodoro.work_sessions)
                    room.pomodoro.phase = next_phase
                    room.pomodoro.time_left = next_duration
                    room.pomodoro.initial_time = next_duration
                    
                    socketio.emit('pomodoro_completed', {
                        'room_id': room_id,
                        'previous_phase': 'work' if room.pomodoro.phase in ['short_break', 'long_break'] else 'break',
                        'next_phase': room.pomodoro.phase,
                        'work_sessions': room.pomodoro.work_sessions
                    }, room=room_id)
                    
                    socketio.emit('room_updated', get_room_state(room), room=room_id)
        
        time.sleep(1)

timer_thread = threading.Thread(target=update_pomodoro_timer, daemon=True)
timer_thread.start()

def get_room_state(room: Room) -> Dict:
    current_server_time = time.time()
    
    if room.pomodoro.is_running and room.pomodoro.start_time:
        elapsed = current_server_time - room.pomodoro.start_time
        accurate_time_left = max(0, int(room.pomodoro.initial_time - elapsed))
    else:
        accurate_time_left = room.pomodoro.time_left
    
    tasks_list = sorted(
        room.tasks.values(),
        key=lambda t: (t.is_completed, -t.priority, t.created_at)
    )
    
    return {
        'room_id': room.id,
        'room_name': room.name,
        'users': [
            {
                'id': u.id,
                'nickname': u.nickname,
                'avatar_color': u.avatar_color,
                'is_online': u.is_online,
                'completed_current': u.completed_current
            }
            for u in room.users.values()
        ],
        'pomodoro': {
            'phase': room.pomodoro.phase,
            'time_left': accurate_time_left,
            'initial_time': room.pomodoro.initial_time,
            'is_running': room.pomodoro.is_running,
            'work_sessions': room.pomodoro.work_sessions,
            'start_time': room.pomodoro.start_time
        },
        'current_task_id': room.current_task_id,
        'tasks': [
            {
                'id': t.id,
                'title': t.title,
                'description': t.description,
                'is_completed': t.is_completed,
                'priority': t.priority,
                'pomodoros_estimated': t.pomodoros_estimated,
                'pomodoros_completed': t.pomodoros_completed,
                'created_at': t.created_at.isoformat() if t.created_at else None,
                'completed_at': t.completed_at.isoformat() if t.completed_at else None,
                'created_by': t.created_by
            }
            for t in tasks_list
        ],
        'server_time': current_server_time,
        'history': room.history[-10:] if room.history else []
    }

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/room/<room_id>')
def room_page(room_id):
    return render_template('room.html')

@app.route('/api/rooms', methods=['POST'])
def create_room():
    data = request.get_json() or {}
    room_name = data.get('name', '番茄钟房间')
    
    room_id = generate_room_id()
    room = Room(id=room_id, name=room_name)
    rooms[room_id] = room
    
    return jsonify({
        'success': True,
        'room_id': room_id,
        'room_name': room_name
    })

@app.route('/api/rooms/<room_id>', methods=['GET'])
def get_room(room_id):
    room = rooms.get(room_id)
    if not room:
        return jsonify({'success': False, 'error': '房间不存在'}), 404
    
    return jsonify({
        'success': True,
        'room': get_room_state(room)
    })

@socketio.on('join_room')
def on_join_room(data):
    room_id = data.get('room_id')
    user_id = data.get('user_id')
    nickname = data.get('nickname', generate_nickname())
    
    room = rooms.get(room_id)
    if not room:
        emit('error', {'message': '房间不存在'})
        return
    
    current_online_users = sum(1 for u in room.users.values() if u.is_online)
    
    if user_id not in room.users:
        if current_online_users >= MAX_USERS_PER_ROOM:
            emit('error', {'message': f'房间人数已满（最多{MAX_USERS_PER_ROOM}人）'})
            return
        
        user = User(
            id=user_id,
            nickname=nickname,
            avatar_color=generate_avatar_color()
        )
        room.users[user_id] = user
    else:
        if not room.users[user_id].is_online and current_online_users >= MAX_USERS_PER_ROOM:
            emit('error', {'message': f'房间人数已满（最多{MAX_USERS_PER_ROOM}人）'})
            return
        room.users[user_id].is_online = True
    
    join_room(room_id)
    sid_to_room[request.sid] = (room_id, user_id)
    
    emit('joined_room', get_room_state(room))
    emit('user_joined', {
        'user': {
            'id': user_id,
            'nickname': room.users[user_id].nickname,
            'avatar_color': room.users[user_id].avatar_color
        }
    }, room=room_id)

@socketio.on('leave_room')
def on_leave_room():
    if request.sid not in sid_to_room:
        return
    
    room_id, user_id = sid_to_room[request.sid]
    room = rooms.get(room_id)
    
    if room and user_id in room.users:
        room.users[user_id].is_online = False
        leave_room(room_id)
        
        emit('user_left', {
            'user_id': user_id,
            'nickname': room.users[user_id].nickname
        }, room=room_id)
        
        all_offline = all(not u.is_online for u in room.users.values())
        if all_offline:
            del rooms[room_id]
    
    del sid_to_room[request.sid]

@socketio.on('start_pomodoro')
def on_start_pomodoro():
    if request.sid not in sid_to_room:
        return
    
    room_id, user_id = sid_to_room[request.sid]
    room = rooms.get(room_id)
    
    if not room:
        return
    
    if room.pomodoro.phase == 'idle':
        room.pomodoro.phase = 'work'
        room.pomodoro.time_left = POMODORO_WORK
        room.pomodoro.initial_time = POMODORO_WORK
    
    room.pomodoro.is_running = True
    room.pomodoro.start_time = time.time()
    
    socketio.emit('room_updated', get_room_state(room), room=room_id)

@socketio.on('pause_pomodoro')
def on_pause_pomodoro():
    if request.sid not in sid_to_room:
        return
    
    room_id, user_id = sid_to_room[request.sid]
    room = rooms.get(room_id)
    
    if not room:
        return
    
    room.pomodoro.is_running = False
    room.pomodoro.start_time = None
    
    socketio.emit('room_updated', get_room_state(room), room=room_id)

@socketio.on('reset_pomodoro')
def on_reset_pomodoro():
    if request.sid not in sid_to_room:
        return
    
    room_id, user_id = sid_to_room[request.sid]
    room = rooms.get(room_id)
    
    if not room:
        return
    
    room.pomodoro = Pomodoro()
    for user in room.users.values():
        user.completed_current = False
    
    socketio.emit('room_updated', get_room_state(room), room=room_id)

@socketio.on('complete_pomodoro')
def on_complete_pomodoro():
    if request.sid not in sid_to_room:
        return
    
    room_id, user_id = sid_to_room[request.sid]
    room = rooms.get(room_id)
    
    if not room or user_id not in room.users:
        return
    
    room.users[user_id].completed_current = True
    
    socketio.emit('user_completed', {
        'user_id': user_id,
        'nickname': room.users[user_id].nickname
    }, room=room_id)
    
    socketio.emit('room_updated', get_room_state(room), room=room_id)

@socketio.on('disconnect')
def on_disconnect():
    on_leave_room()

def generate_task_id():
    return 'task_' + str(int(time.time() * 1000)) + '_' + str(random.randint(1000, 9999))

@socketio.on('create_task')
def on_create_task(data):
    if request.sid not in sid_to_room:
        return
    
    room_id, user_id = sid_to_room[request.sid]
    room = rooms.get(room_id)
    
    if not room:
        return
    
    title = data.get('title', '').strip()
    if not title:
        emit('error', {'message': '任务标题不能为空'})
        return
    
    task_id = generate_task_id()
    task = Task(
        id=task_id,
        title=title,
        description=data.get('description', '').strip(),
        priority=int(data.get('priority', 1)),
        pomodoros_estimated=int(data.get('pomodoros_estimated', 1)),
        created_by=user_id
    )
    
    room.tasks[task_id] = task
    
    socketio.emit('task_created', {
        'task': {
            'id': task.id,
            'title': task.title,
            'description': task.description,
            'is_completed': task.is_completed,
            'priority': task.priority,
            'pomodoros_estimated': task.pomodoros_estimated,
            'pomodoros_completed': task.pomodoros_completed,
            'created_at': task.created_at.isoformat() if task.created_at else None,
            'created_by': task.created_by
        }
    }, room=room_id)
    
    socketio.emit('room_updated', get_room_state(room), room=room_id)

@socketio.on('update_task')
def on_update_task(data):
    if request.sid not in sid_to_room:
        return
    
    room_id, user_id = sid_to_room[request.sid]
    room = rooms.get(room_id)
    
    if not room:
        return
    
    task_id = data.get('task_id')
    if not task_id or task_id not in room.tasks:
        emit('error', {'message': '任务不存在'})
        return
    
    task = room.tasks[task_id]
    
    if 'title' in data:
        title = data.get('title', '').strip()
        if title:
            task.title = title
    
    if 'description' in data:
        task.description = data.get('description', '').strip()
    
    if 'priority' in data:
        task.priority = int(data.get('priority', 1))
    
    if 'pomodoros_estimated' in data:
        task.pomodoros_estimated = max(1, int(data.get('pomodoros_estimated', 1)))
    
    if 'is_completed' in data:
        task.is_completed = data.get('is_completed', False)
        if task.is_completed:
            task.completed_at = datetime.now()
        else:
            task.completed_at = None
    
    socketio.emit('task_updated', {
        'task': {
            'id': task.id,
            'title': task.title,
            'description': task.description,
            'is_completed': task.is_completed,
            'priority': task.priority,
            'pomodoros_estimated': task.pomodoros_estimated,
            'pomodoros_completed': task.pomodoros_completed,
            'created_at': task.created_at.isoformat() if task.created_at else None,
            'completed_at': task.completed_at.isoformat() if task.completed_at else None,
            'created_by': task.created_by
        }
    }, room=room_id)
    
    socketio.emit('room_updated', get_room_state(room), room=room_id)

@socketio.on('delete_task')
def on_delete_task(data):
    if request.sid not in sid_to_room:
        return
    
    room_id, user_id = sid_to_room[request.sid]
    room = rooms.get(room_id)
    
    if not room:
        return
    
    task_id = data.get('task_id')
    if not task_id or task_id not in room.tasks:
        emit('error', {'message': '任务不存在'})
        return
    
    if room.current_task_id == task_id:
        room.current_task_id = None
    
    del room.tasks[task_id]
    
    socketio.emit('task_deleted', {'task_id': task_id}, room=room_id)
    socketio.emit('room_updated', get_room_state(room), room=room_id)

@socketio.on('set_current_task')
def on_set_current_task(data):
    if request.sid not in sid_to_room:
        return
    
    room_id, user_id = sid_to_room[request.sid]
    room = rooms.get(room_id)
    
    if not room:
        return
    
    task_id = data.get('task_id')
    
    if task_id and task_id not in room.tasks:
        emit('error', {'message': '任务不存在'})
        return
    
    room.current_task_id = task_id if task_id else None
    
    socketio.emit('current_task_changed', {
        'task_id': room.current_task_id
    }, room=room_id)
    
    socketio.emit('room_updated', get_room_state(room), room=room_id)

@socketio.on('toggle_task_complete')
def on_toggle_task_complete(data):
    if request.sid not in sid_to_room:
        return
    
    room_id, user_id = sid_to_room[request.sid]
    room = rooms.get(room_id)
    
    if not room:
        return
    
    task_id = data.get('task_id')
    if not task_id or task_id not in room.tasks:
        emit('error', {'message': '任务不存在'})
        return
    
    task = room.tasks[task_id]
    task.is_completed = not task.is_completed
    
    if task.is_completed:
        task.completed_at = datetime.now()
    else:
        task.completed_at = None
    
    socketio.emit('task_updated', {
        'task': {
            'id': task.id,
            'title': task.title,
            'description': task.description,
            'is_completed': task.is_completed,
            'priority': task.priority,
            'pomodoros_estimated': task.pomodoros_estimated,
            'pomodoros_completed': task.pomodoros_completed,
            'created_at': task.created_at.isoformat() if task.created_at else None,
            'completed_at': task.completed_at.isoformat() if task.completed_at else None,
            'created_by': task.created_by
        }
    }, room=room_id)
    
    socketio.emit('room_updated', get_room_state(room), room=room_id)

if __name__ == '__main__':
    print('团队番茄钟服务器启动中...')
    print(f'服务器地址: http://localhost:5000')
    socketio.run(app, host='0.0.0.0', port=5000, debug=True, allow_unsafe_werkzeug=True)
