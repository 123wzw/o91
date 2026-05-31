import { useState, useEffect } from 'react';
import { useStore } from '@/store/useStore';

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getOperationLabel(type: string): string {
  const labels: Record<string, string> = {
    create: '创建',
    update: '更新',
    delete: '删除',
    move: '移动',
    scale: '缩放',
    rotate: '旋转',
    style: '样式',
    zIndex: '层级',
  };
  return labels[type] || type;
}

export function HistoryPanel() {
  const {
    roomID,
    history,
    historyTotalCount,
    isHistoryMode,
    historyTimestamp,
    fetchHistory,
    enterHistoryMode,
    exitHistoryMode,
    rollbackTo,
  } = useStore();

  const [page, setPage] = useState(1);
  const [isExpanded, setIsExpanded] = useState(true);
  const pageSize = 20;

  useEffect(() => {
    if (roomID) {
      fetchHistory(1, pageSize);
    }
  }, [roomID, fetchHistory]);

  if (!roomID) return null;

  const totalPages = Math.ceil(historyTotalCount / pageSize);

  const handlePageChange = (newPage: number) => {
    setPage(newPage);
    fetchHistory(newPage, pageSize);
  };

  return (
    <div className="w-72 bg-white border-l border-gray-200 flex flex-col">
      <div
        className="p-3 border-b border-gray-200 flex items-center justify-between cursor-pointer hover:bg-gray-50"
        onClick={() => setIsExpanded(!isExpanded)}
      >
        <div className="flex items-center gap-2">
          <span className="text-lg">📜</span>
          <h3 className="font-semibold text-gray-800">历史记录</h3>
          <span className="text-xs px-2 py-0.5 bg-gray-100 text-gray-600 rounded-full">
            {historyTotalCount}
          </span>
        </div>
        <span className={`text-gray-400 transition-transform ${isExpanded ? 'rotate-90' : ''}`}>
          ▶
        </span>
      </div>

      {isExpanded && (
        <>
          {isHistoryMode && (
            <div className="p-3 bg-yellow-50 border-b border-yellow-200">
              <div className="text-xs text-yellow-700 mb-2">
                正在查看: {formatTime(historyTimestamp!)}
              </div>
              <div className="flex gap-2">
                <button
                  onClick={exitHistoryMode}
                  className="flex-1 py-1.5 px-3 bg-gray-500 text-white rounded text-sm hover:bg-gray-600"
                >
                  返回当前
                </button>
                <button
                  onClick={() => rollbackTo(historyTimestamp!)}
                  className="flex-1 py-1.5 px-3 bg-red-500 text-white rounded text-sm hover:bg-red-600"
                >
                  回滚至此
                </button>
              </div>
            </div>
          )}

          <div className="flex-1 overflow-y-auto">
            {history.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">
                暂无历史记录
              </div>
            ) : (
              <div className="p-2">
                {history.map((entry, index) => (
                  <div
                    key={`${entry.timestamp}-${index}`}
                    className={`p-2 rounded-lg mb-1 cursor-pointer transition-all ${
                      isHistoryMode && historyTimestamp === entry.timestamp
                        ? 'bg-blue-100 border border-blue-300'
                        : 'hover:bg-gray-50'
                    }`}
                    onClick={() => {
                      if (!isHistoryMode || historyTimestamp !== entry.timestamp) {
                        enterHistoryMode(entry.timestamp);
                      }
                    }}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span
                        className={`text-xs px-2 py-0.5 rounded-full ${
                          entry.operation?.type === 'delete'
                            ? 'bg-red-100 text-red-700'
                            : entry.operation?.type === 'create'
                            ? 'bg-green-100 text-green-700'
                            : 'bg-blue-100 text-blue-700'
                        }`}
                      >
                        {getOperationLabel(entry.operation?.type || '')}
                      </span>
                      <span className="text-xs text-gray-500">
                        {formatTime(entry.timestamp)}
                      </span>
                    </div>
                    <div className="text-xs text-gray-600 truncate">
                      形状: {entry.operation?.shapeId?.slice(0, 8) || 'N/A'}
                    </div>
                    {entry.clientId && (
                      <div className="text-xs text-gray-400 truncate mt-0.5">
                        用户: {entry.clientId.slice(0, 8)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {totalPages > 1 && (
            <div className="p-3 border-t border-gray-200 flex items-center justify-between">
              <button
                onClick={() => handlePageChange(page - 1)}
                disabled={page === 1}
                className="px-3 py-1 text-sm bg-gray-100 rounded hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                上一页
              </button>
              <span className="text-sm text-gray-500">
                {page} / {totalPages}
              </span>
              <button
                onClick={() => handlePageChange(page + 1)}
                disabled={page === totalPages}
                className="px-3 py-1 text-sm bg-gray-100 rounded hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                下一页
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
