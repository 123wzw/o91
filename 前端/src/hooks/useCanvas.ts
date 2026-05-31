import { useRef, useEffect, useCallback } from 'react';
import { useStore } from '@/store/useStore';
import { CanvasRenderer } from '@/utils/renderer';
import { isPointInShape } from '@/utils/geometry';
import { createPatch } from '@/utils/jsonPatch';
import type { Point } from '@/types';

export function useCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef<Point | null>(null);
  const lastMousePosRef = useRef<Point | null>(null);
  const resizeHandleRef = useRef<string | null>(null);

  const {
    shapes,
    selectedShapeID,
    currentTool,
    isDrawing,
    currentDrawingShape,
    isHistoryMode,
    pendingDeletes,
    selectShape,
    startDrawing,
    updateDrawing,
    finishDrawing,
    cancelDrawing,
    addPathPoint,
    moveShape,
    scaleShape,
    deleteShape,
  } = useStore();

  useEffect(() => {
    if (!canvasRef.current) return;

    const renderer = new CanvasRenderer(canvasRef.current);
    rendererRef.current = renderer;

    const handleResize = () => {
      renderer.resize();
      render();
    };

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  const render = useCallback(() => {
    if (!rendererRef.current) return;
    const pendingDeleteIDs = new Set(pendingDeletes.keys());
    const lockedShapeIDs = new Set(shapes.filter(s => s.locked).map(s => s.id));
    rendererRef.current.drawAll(shapes, selectedShapeID, currentDrawingShape, pendingDeleteIDs, lockedShapeIDs);
  }, [shapes, selectedShapeID, currentDrawingShape, pendingDeletes]);

  useEffect(() => {
    render();
  }, [render]);

  const getMousePos = useCallback((e: React.MouseEvent<HTMLCanvasElement>): Point => {
    if (!rendererRef.current) return { x: 0, y: 0 };
    return rendererRef.current.getMousePos(e);
  }, []);

  const hitTest = useCallback((point: Point): { shapeID: string | null; handle: string | null } => {
    if (!rendererRef.current) return { shapeID: null, handle: null };

    if (selectedShapeID) {
      const selectedShape = shapes.find(s => s.id === selectedShapeID);
      if (selectedShape) {
        const handles = rendererRef.current.getResizeHandles(selectedShape);
        for (const handle of handles) {
          const dx = point.x - handle.x;
          const dy = point.y - handle.y;
          if (Math.sqrt(dx * dx + dy * dy) <= 8) {
            return { shapeID: selectedShapeID, handle: handle.position };
          }
        }
      }
    }

    for (let i = shapes.length - 1; i >= 0; i--) {
      const shape = shapes[i];
      if (shape.locked) continue;
      if (isPointInShape(point, shape)) {
        return { shapeID: shape.id, handle: null };
      }
    }

    return { shapeID: null, handle: null };
  }, [shapes, selectedShapeID]);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isHistoryMode) return;
    
    const point = getMousePos(e);
    lastMousePosRef.current = point;

    if (currentTool === 'select') {
      const hit = hitTest(point);
      
      if (hit.handle) {
        const selectedShape = shapes.find(s => s.id === selectedShapeID);
        if (selectedShape?.locked) {
          return;
        }
        resizeHandleRef.current = hit.handle;
        isDraggingRef.current = true;
        dragStartRef.current = point;
      } else if (hit.shapeID) {
        selectShape(hit.shapeID);
        const hitShape = shapes.find(s => s.id === hit.shapeID);
        if (!hitShape?.locked) {
          isDraggingRef.current = true;
          dragStartRef.current = point;
        }
      } else {
        selectShape(null);
      }
    } else if (currentTool === 'path') {
      if (!isDrawing) {
        startDrawing(point);
      } else {
        addPathPoint(point);
      }
    } else {
      startDrawing(point);
    }
  }, [currentTool, isDrawing, isHistoryMode, getMousePos, hitTest, selectShape, startDrawing, addPathPoint]);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const point = getMousePos(e);
    lastMousePosRef.current = point;

    if (isHistoryMode) {
      updateCursor(point);
      return;
    }

    if (isDraggingRef.current && dragStartRef.current && selectedShapeID) {
      const deltaX = point.x - dragStartRef.current.x;
      const deltaY = point.y - dragStartRef.current.y;

      if (resizeHandleRef.current) {
        const scale = 1 + (deltaY / 200);
        const clampedScale = Math.max(0.1, Math.min(3, scale));
        scaleShape(selectedShapeID, clampedScale, clampedScale);
      } else {
        moveShape(selectedShapeID, deltaX, deltaY);
      }
      dragStartRef.current = point;
    } else if (isDrawing && currentTool !== 'path') {
      updateDrawing(point);
    }

    updateCursor(point);
  }, [isDrawing, isHistoryMode, currentTool, selectedShapeID, getMousePos, moveShape, scaleShape, updateDrawing]);

  const updateCursor = useCallback((point: Point) => {
    if (!canvasRef.current) return;

    if (isHistoryMode) {
      canvasRef.current.style.cursor = 'default';
      return;
    }

    if (currentTool === 'select') {
      const hit = hitTest(point);
      if (hit.handle) {
        const cursors: Record<string, string> = {
          nw: 'nw-resize', n: 'n-resize', ne: 'ne-resize',
          e: 'e-resize', se: 'se-resize', s: 's-resize',
          sw: 'sw-resize', w: 'w-resize',
        };
        canvasRef.current.style.cursor = cursors[hit.handle] || 'default';
      } else if (hit.shapeID) {
        canvasRef.current.style.cursor = 'move';
      } else {
        canvasRef.current.style.cursor = 'default';
      }
    } else {
      canvasRef.current.style.cursor = 'crosshair';
    }
  }, [currentTool, isHistoryMode, hitTest]);

  const handleMouseUp = useCallback(() => {
    if (isHistoryMode) return;

    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      dragStartRef.current = null;
      resizeHandleRef.current = null;
    } else if (isDrawing && currentTool !== 'path') {
      finishDrawing();
    }
  }, [isDrawing, currentTool, isHistoryMode, finishDrawing]);

  const handleDoubleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isHistoryMode) return;

    const point = getMousePos(e);
    const hit = hitTest(point);

    if (hit.shapeID && currentTool === 'select') {
      const shape = shapes.find(s => s.id === hit.shapeID);
      if (shape?.type === 'text' && !shape?.locked) {
        const newContent = prompt('编辑文本:', shape.text?.content || '');
        if (newContent !== null && shape.text) {
          const { crdtDoc, transport, roomID, refreshShapes, canEditShape } = useStore.getState();
          
          if (!canEditShape(hit.shapeID)) {
            return;
          }
          
          const newShape = JSON.parse(JSON.stringify(shape));
          newShape.text.content = newContent;
          const patch = createPatch(shape, newShape);
          const op = crdtDoc?.createPatchOperation(hit.shapeID, patch);
          
          if (op && transport && roomID) {
            transport.sendOperation(roomID, op);
            refreshShapes();
          }
        }
      }
    }
  }, [isHistoryMode, getMousePos, hitTest, currentTool, shapes]);

  const handleContextMenu = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (isHistoryMode) return;

    if (currentTool === 'path' && isDrawing) {
      finishDrawing();
    }
  }, [currentTool, isDrawing, isHistoryMode, finishDrawing]);

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (isHistoryMode) {
      if (e.key === 'Escape') {
        const { exitHistoryMode } = useStore.getState();
        exitHistoryMode();
      }
      return;
    }

    if (selectedShapeID) {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteShape(selectedShapeID);
      } else if (e.key === 'Escape') {
        selectShape(null);
      }
    }

    if (e.key === 'Escape' && isDrawing) {
      cancelDrawing();
    }

    if (e.ctrlKey || e.metaKey) {
      switch (e.key) {
        case 'z':
          e.preventDefault();
          break;
        case 'y':
          e.preventDefault();
          break;
      }
    }
  }, [selectedShapeID, isDrawing, isHistoryMode, deleteShape, selectShape, cancelDrawing]);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleKeyDown]);

  return {
    canvasRef,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    handleDoubleClick,
    handleContextMenu,
  };
}
