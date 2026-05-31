import { useState, useEffect } from 'react';
import { useStore } from '@/store/useStore';

export function JoinRoomDialog() {
  const { roomID, userName, connectionStatus, init, joinRoom, error, clearError } = useStore();
  const [inputRoomID, setInputRoomID] = useState('');
  const [inputUserName, setInputUserName] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    init();
  }, [init]);

  useEffect(() => {
    setInputUserName(userName);
  }, [userName]);

  if (roomID) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputRoomID.trim() || !inputUserName.trim()) return;

    setIsLoading(true);
    clearError();
    try {
      await joinRoom(inputRoomID.trim(), inputUserName.trim());
    } catch (err) {
      console.error('Failed to join room:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const generateRoomID = () => {
    const random = Math.random().toString(36).substring(2, 8).toUpperCase();
    setInputRoomID(random);
  };

  return (
    <div className="fixed inset-0 bg-gradient-to-br from-blue-500 via-purple-500 to-pink-500 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        <div className="bg-gradient-to-r from-blue-600 to-purple-600 p-8 text-center">
          <div className="text-6xl mb-4">🎨</div>
          <h1 className="text-3xl font-bold text-white mb-2">CollabDraw</h1>
          <p className="text-blue-100">实时协作矢量绘图</p>
          <div className="mt-4 flex items-center justify-center gap-4 text-xs text-blue-200">
            <span>🔗 WebTransport</span>
            <span>⚡ CRDT</span>
            <span>📜 历史回溯</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-8 space-y-6">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 text-sm">
              {error}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              用户名
            </label>
            <input
              type="text"
              value={inputUserName}
              onChange={(e) => setInputUserName(e.target.value)}
              placeholder="输入你的昵称"
              maxLength={20}
              className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              房间号
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={inputRoomID}
                onChange={(e) => setInputRoomID(e.target.value.toUpperCase())}
                placeholder="输入或生成房间号"
                maxLength={20}
                className="flex-1 px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all uppercase"
              />
              <button
                type="button"
                onClick={generateRoomID}
                className="px-4 py-3 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors font-medium"
              >
                生成
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading || !inputRoomID.trim() || !inputUserName.trim()}
            className="w-full py-3 bg-gradient-to-r from-blue-500 to-purple-500 text-white rounded-lg font-semibold hover:from-blue-600 hover:to-purple-600 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-lg hover:shadow-xl"
          >
            {isLoading ? (
              <span className="flex items-center justify-center gap-2">
                <span className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                {connectionStatus === 'connecting' ? '连接中...' : '加入房间...'}
              </span>
            ) : (
              '加入房间'
            )}
          </button>

          <div className="text-center text-xs text-gray-500 space-y-1">
            <p>每个房间最多支持 20 人同时协作</p>
            <p>支持矩形、圆形、路径、文本等矢量图形</p>
          </div>
        </form>

        <div className="bg-gray-50 px-8 py-4 border-t border-gray-100">
          <div className="flex items-center justify-center gap-3 text-xs text-gray-500">
            <div className="flex items-center gap-1">
              <div className={`w-2 h-2 rounded-full ${
                connectionStatus === 'connected' ? 'bg-green-500' :
                connectionStatus === 'connecting' ? 'bg-yellow-500 animate-pulse' :
                connectionStatus === 'error' ? 'bg-red-500' : 'bg-gray-400'
              }`} />
              <span>
                {connectionStatus === 'connected' ? '服务已连接' :
                 connectionStatus === 'connecting' ? '连接服务器中...' :
                 connectionStatus === 'error' ? '连接错误' : '未连接'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
