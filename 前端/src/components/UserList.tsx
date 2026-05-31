import { useStore } from '@/store/useStore';

const colors = [
  '#3B82F6', '#EF4444', '#10B981', '#F59E0B', '#8B5CF6',
  '#EC4899', '#06B6D4', '#84CC16', '#F97316', '#6366F1',
  '#14B8A6', '#F472B6', '#A78BFA', '#FB923C', '#34D399',
  '#60A5FA', '#F87171', '#4ADE80', '#FBBF24', '#A855F7',
];

function getUserColor(clientID: string): string {
  let hash = 0;
  for (let i = 0; i < clientID.length; i++) {
    hash = clientID.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
}

export function UserList() {
  const { users, roomID, connectionStatus, leaveRoom, clientID } = useStore();

  if (!roomID) return null;

  return (
    <div className="w-56 bg-white border-l border-gray-200 flex flex-col">
      <div className="p-3 border-b border-gray-200">
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-semibold text-gray-800">房间成员</h3>
          <span className="text-xs px-2 py-1 bg-blue-100 text-blue-700 rounded-full">
            {users.length}/20
          </span>
        </div>
        <div className="text-xs text-gray-500 truncate">房间: {roomID}</div>
        <div className="flex items-center gap-2 mt-1">
          <div
            className={`w-2 h-2 rounded-full ${
              connectionStatus === 'connected'
                ? 'bg-green-500'
                : connectionStatus === 'connecting'
                ? 'bg-yellow-500 animate-pulse'
                : 'bg-red-500'
            }`}
          />
          <span className="text-xs text-gray-500">
            {connectionStatus === 'connected'
              ? '已连接'
              : connectionStatus === 'connecting'
              ? '连接中...'
              : connectionStatus === 'error'
              ? '连接错误'
              : '未连接'}
          </span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {users.map((user) => (
          <div
            key={user.clientId}
            className={`flex items-center gap-2 p-2 rounded-lg mb-1 ${
              user.clientId === clientID ? 'bg-blue-50' : 'hover:bg-gray-50'
            }`}
          >
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center text-white text-sm font-medium"
              style={{ backgroundColor: getUserColor(user.clientId) }}
            >
              {user.userName.charAt(0)}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-gray-800 truncate">
                {user.userName}
                {user.clientId === clientID && (
                  <span className="text-xs text-blue-500 ml-1">(你)</span>
                )}
              </div>
              <div className="text-xs text-gray-500 truncate">{user.clientId.slice(0, 8)}...</div>
            </div>
          </div>
        ))}
      </div>

      <div className="p-3 border-t border-gray-200">
        <button
          onClick={leaveRoom}
          className="w-full py-2 px-4 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors text-sm font-medium"
        >
          离开房间
        </button>
      </div>
    </div>
  );
}
