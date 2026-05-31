import { useState } from 'react';
import { useStore } from '@/store/useStore';
import type { Shape } from '@/types';

function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  
  if (hours > 0) {
    return `${hours}小时${minutes % 60}分钟`;
  }
  if (minutes > 0) {
    return `${minutes}分钟`;
  }
  return `${seconds}秒`;
}

function getShapeTypeName(type: Shape['type']): string {
  const names: Record<Shape['type'], string> = {
    rectangle: '矩形',
    circle: '圆形',
    path: '路径',
    text: '文本',
  };
  return names[type] || type;
}

export function LayerPanel() {
  const {
    shapes,
    users,
    isAdmin,
    roomID,
    selectedShapeID,
    showLayerPanel,
    selectShape,
    lockShape,
    unlockShape,
    setLayerPanelVisible,
    canEditShape,
  } = useStore();

  const [lockingShapeId, setLockingShapeId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!roomID || !showLayerPanel) return null;

  const getUserName = (clientId: string): string => {
    const user = users.find(u => u.clientId === clientId);
    return user?.userName || clientId.slice(0, 8);
  };

  const handleLock = async (shapeId: string, duration: number = 30 * 60 * 1000) => {
    if (!isAdmin) return;
    
    setLockingShapeId(shapeId);
    setError(null);
    
    try {
      await lockShape(shapeId, duration);
    } catch (e: any) {
      setError(e.message || '锁定失败');
      setTimeout(() => setError(null), 3000);
    } finally {
      setLockingShapeId(null);
    }
  };

  const handleUnlock = async (shapeId: string, force: boolean = false) => {
    if (!isAdmin && !force) return;
    
    setLockingShapeId(shapeId);
    setError(null);
    
    try {
      await unlockShape(shapeId, force);
    } catch (e: any) {
      setError(e.message || '解锁失败');
      setTimeout(() => setError(null), 3000);
    } finally {
      setLockingShapeId(null);
    }
  };

  const sortedShapes = [...shapes].sort((a, b) => a.zIndex - b.zIndex);

  return (
    <div className="w-72 bg-white border-r border-gray-200 flex flex-col">
      <div className="p-3 border-b border-gray-200">
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-semibold text-gray-800">图层面板</h3>
          <button
            onClick={() => setLayerPanelVisible(false)}
            className="text-gray-400 hover:text-gray-600 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        {isAdmin && (
          <div className="text-xs text-blue-600 flex items-center gap-1">
            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z" clipRule="evenodd" />
            </svg>
            你是管理员，可以锁定图形
          </div>
        )}
        {error && (
          <div className="mt-2 text-xs text-red-600 bg-red-50 p-2 rounded">
            {error}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {sortedShapes.length === 0 ? (
          <div className="text-center text-gray-400 text-sm py-8">
            暂无图形
          </div>
        ) : (
          <div className="space-y-1">
            {sortedShapes.map((shape, index) => (
              <div
                key={shape.id}
                onClick={() => selectShape(shape.id)}
                className={`p-2 rounded-lg border transition-all cursor-pointer ${
                  selectedShapeID === shape.id
                    ? 'border-blue-400 bg-blue-50'
                    : 'border-transparent hover:bg-gray-50'
                } ${
                  shape.locked ? 'opacity-80' : ''
                }`}
              >
                <div className="flex items-center gap-2">
                  <div
                    className="w-4 h-4 rounded-sm border border-gray-300"
                    style={{ backgroundColor: shape.style.fill || 'transparent' }}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-gray-800 truncate">
                        {getShapeTypeName(shape.type)}
                      </span>
                      {shape.locked && (
                        <span className="text-xs text-red-500 flex items-center gap-0.5">
                          <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                            <path fillRule="evenodd" d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z" clipRule="evenodd" />
                          </svg>
                          已锁定
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-gray-500">
                      图层 {index + 1} · 创建者: {getUserName(shape.createdBy)}
                    </div>
                    {shape.locked && shape.lockExpiresAt && (
                      <div className="text-xs text-red-500 mt-1">
                        锁定者: {getUserName(shape.lockedBy!)} · {formatDuration(shape.lockExpiresAt - Date.now())}后过期
                      </div>
                    )}
                  </div>
                  
                  {isAdmin && (
                    <div className="flex items-center gap-1">
                      {lockingShapeId === shape.id ? (
                        <div className="w-5 h-5 border-2 border-gray-300 border-t-blue-500 rounded-full animate-spin" />
                      ) : shape.locked ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleUnlock(shape.id, isAdmin);
                          }}
                          className="p-1 text-red-500 hover:bg-red-50 rounded transition-colors"
                          title="解锁"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                          </svg>
                        </button>
                      ) : (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleLock(shape.id);
                          }}
                          className="p-1 text-gray-500 hover:bg-blue-50 hover:text-blue-500 rounded transition-colors"
                          title="锁定"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                          </svg>
                        </button>
                      )}
                    </div>
                  )}
                  
                  {!isAdmin && shape.locked && !canEditShape(shape.id) && (
                    <div className="text-xs text-gray-400">
                      🔒
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="p-3 border-t border-gray-200 text-xs text-gray-500">
        <div>共 {shapes.length} 个图形</div>
        <div className="mt-1">
          {shapes.filter(s => s.locked).length} 个已锁定
        </div>
      </div>
    </div>
  );
}
