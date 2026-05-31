import { useStore } from '@/store/useStore';
import type { DrawingTool } from '@/types';

const tools: { id: DrawingTool; icon: string; label: string }[] = [
  { id: 'select', icon: '↖', label: '选择' },
  { id: 'rectangle', icon: '▭', label: '矩形' },
  { id: 'circle', icon: '◯', label: '圆形' },
  { id: 'path', icon: '✎', label: '路径' },
  { id: 'text', icon: 'T', label: '文本' },
];

const colors = [
  '#3B82F6', '#EF4444', '#10B981', '#F59E0B', '#8B5CF6',
  '#EC4899', '#06B6D4', '#84CC16', '#F97316', '#6366F1',
  '#1E40AF', '#991B1B', '#065F46', '#92400E', '#5B21B6',
  '#9D174D', '#0E7490', '#3F6212', '#9A3412', '#4338CA',
  '#000000', '#374151', '#6B7280', '#9CA3AF', '#D1D5DB',
  '#FFFFFF',
];

export function Toolbar() {
  const {
    currentTool,
    setTool,
    currentStyle,
    setStyle,
    selectedShapeID,
    updateShapeStyle,
    deleteShape,
    isHistoryMode,
    roomID,
    showLayerPanel,
    toggleLayerPanel,
  } = useStore();

  return (
    <div className="h-14 bg-white border-b border-gray-200 flex items-center px-4 gap-4 shadow-sm">
      <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
        {tools.map((tool) => (
          <button
            key={tool.id}
            onClick={() => setTool(tool.id)}
            disabled={isHistoryMode}
            className={`w-10 h-10 rounded-md flex items-center justify-center text-lg transition-all ${
              currentTool === tool.id
                ? 'bg-blue-500 text-white shadow-md'
                : 'text-gray-600 hover:bg-gray-200'
            } ${isHistoryMode ? 'opacity-50 cursor-not-allowed' : ''}`}
            title={tool.label}
          >
            {tool.icon}
          </button>
        ))}
      </div>

      <div className="w-px h-8 bg-gray-300" />

      <div className="flex items-center gap-2">
        <label className="text-sm text-gray-600">填充:</label>
        <input
          type="color"
          value={currentStyle.fill === 'transparent' ? '#ffffff' : currentStyle.fill}
          onChange={(e) => {
            if (selectedShapeID && !isHistoryMode) {
              updateShapeStyle(selectedShapeID, { fill: e.target.value });
            }
            if (!selectedShapeID) {
              setStyle({ fill: e.target.value });
            }
          }}
          disabled={isHistoryMode}
          className="w-8 h-8 rounded border border-gray-300 cursor-pointer"
        />
      </div>

      <div className="flex items-center gap-2">
        <label className="text-sm text-gray-600">描边:</label>
        <input
          type="color"
          value={currentStyle.stroke || '#000000'}
          onChange={(e) => {
            if (selectedShapeID && !isHistoryMode) {
              updateShapeStyle(selectedShapeID, { stroke: e.target.value });
            }
            if (!selectedShapeID) {
              setStyle({ stroke: e.target.value });
            }
          }}
          disabled={isHistoryMode}
          className="w-8 h-8 rounded border border-gray-300 cursor-pointer"
        />
      </div>

      <div className="flex items-center gap-2">
        <label className="text-sm text-gray-600">线宽:</label>
        <input
          type="range"
          min="1"
          max="20"
          value={currentStyle.strokeWidth || 2}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (selectedShapeID && !isHistoryMode) {
              updateShapeStyle(selectedShapeID, { strokeWidth: value });
            }
            if (!selectedShapeID) {
              setStyle({ strokeWidth: value });
            }
          }}
          disabled={isHistoryMode}
          className="w-24"
        />
        <span className="text-sm text-gray-500 w-6">{currentStyle.strokeWidth}</span>
      </div>

      <div className="w-px h-8 bg-gray-300" />

      <div className="flex flex-col gap-1">
        <div className="flex gap-1">
          {colors.slice(0, 13).map((color) => (
            <button
              key={color}
              onClick={() => {
                if (selectedShapeID && !isHistoryMode) {
                  updateShapeStyle(selectedShapeID, { fill: color });
                }
                if (!selectedShapeID) {
                  setStyle({ fill: color });
                }
              }}
              disabled={isHistoryMode}
              className={`w-6 h-6 rounded border-2 ${
                currentStyle.fill === color ? 'border-blue-500' : 'border-gray-300'
              } ${isHistoryMode ? 'opacity-50 cursor-not-allowed' : 'hover:scale-110'} transition-transform`}
              style={{ backgroundColor: color }}
              title={color}
            />
          ))}
        </div>
        <div className="flex gap-1">
          {colors.slice(13).map((color) => (
            <button
              key={color}
              onClick={() => {
                if (selectedShapeID && !isHistoryMode) {
                  updateShapeStyle(selectedShapeID, { fill: color });
                }
                if (!selectedShapeID) {
                  setStyle({ fill: color });
                }
              }}
              disabled={isHistoryMode}
              className={`w-6 h-6 rounded border-2 ${
                currentStyle.fill === color ? 'border-blue-500' : 'border-gray-300'
              } ${isHistoryMode ? 'opacity-50 cursor-not-allowed' : 'hover:scale-110'} transition-transform`}
              style={{ backgroundColor: color }}
              title={color}
            />
          ))}
        </div>
      </div>

      <div className="flex-1" />

      {roomID && (
        <button
          onClick={toggleLayerPanel}
          className={`px-3 py-2 rounded-lg transition-colors text-sm font-medium flex items-center gap-2 ${
            showLayerPanel
              ? 'bg-blue-500 text-white'
              : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
          }`}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
          </svg>
          图层
        </button>
      )}

      {selectedShapeID && !isHistoryMode && (
        <button
          onClick={() => deleteShape(selectedShapeID)}
          className="px-3 py-2 bg-red-500 text-white rounded-lg hover:bg-red-600 transition-colors text-sm font-medium"
        >
          删除选中
        </button>
      )}

      {isHistoryMode && (
        <div className="px-4 py-2 bg-yellow-100 text-yellow-800 rounded-lg text-sm font-medium animate-pulse">
          ⏱ 历史浏览模式 - 按 ESC 退出
        </div>
      )}
    </div>
  );
}
