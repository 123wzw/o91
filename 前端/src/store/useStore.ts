import { create } from 'zustand';
import type { Shape, DrawingTool, ConnectionStatus, UserInfo, CRDTOperation, OperationLogEntry, PendingOperation, LockResponse, UnlockResponse } from '@/types';
import { CRDTDocument } from '@/utils/crdt';
import { WebTransportClient } from '@/services/webtransport';
import { v4 as uuidv4 } from 'uuid';

interface AppState {
  clientID: string;
  userName: string;
  isAdmin: boolean;
  roomID: string | null;
  users: UserInfo[];
  connectionStatus: ConnectionStatus;
  shapes: Shape[];
  selectedShapeID: string | null;
  currentTool: DrawingTool;
  currentStyle: Shape['style'];
  isDrawing: boolean;
  drawingStartPoint: { x: number; y: number } | null;
  currentDrawingShape: Shape | null;
  crdtDoc: CRDTDocument | null;
  transport: WebTransportClient | null;
  history: OperationLogEntry[];
  historyTotalCount: number;
  isHistoryMode: boolean;
  historyTimestamp: number | null;
  error: string | null;
  pendingDeletes: Map<string, PendingOperation>;
  pendingOps: Map<string, PendingOperation>;
  showLayerPanel: boolean;
}

interface AppActions {
  init: () => void;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  joinRoom: (roomID: string, userName: string) => Promise<void>;
  leaveRoom: () => Promise<void>;
  setTool: (tool: DrawingTool) => void;
  setStyle: (style: Partial<Shape['style']>) => void;
  selectShape: (id: string | null) => void;
  startDrawing: (point: { x: number; y: number }) => void;
  updateDrawing: (point: { x: number; y: number }) => void;
  finishDrawing: () => Promise<void>;
  cancelDrawing: () => void;
  addPathPoint: (point: { x: number; y: number }) => void;
  moveShape: (id: string, deltaX: number, deltaY: number) => Promise<void>;
  scaleShape: (id: string, scaleX: number, scaleY: number) => Promise<void>;
  deleteShape: (id: string) => Promise<void>;
  updateShapeStyle: (id: string, style: Partial<Shape['style']>) => Promise<void>;
  fetchHistory: (page?: number, pageSize?: number) => Promise<void>;
  rollbackTo: (timestamp: number) => Promise<void>;
  enterHistoryMode: (timestamp: number) => void;
  exitHistoryMode: () => void;
  handleServerMessage: (msg: any) => void;
  refreshShapes: () => void;
  clearError: () => void;
  lockShape: (shapeId: string, duration?: number) => Promise<LockResponse>;
  unlockShape: (shapeId: string, force?: boolean) => Promise<UnlockResponse>;
  toggleLayerPanel: () => void;
  setLayerPanelVisible: (visible: boolean) => void;
  isShapeLocked: (shapeId: string) => boolean;
  canEditShape: (shapeId: string) => boolean;
}

export type Store = AppState & AppActions;

const defaultStyle: Shape['style'] = {
  fill: '#3B82F6',
  stroke: '#1E40AF',
  strokeWidth: 2,
  opacity: 1,
};

export const useStore = create<Store>((set, get) => ({
  clientID: '',
  userName: '',
  isAdmin: false,
  roomID: null,
  users: [],
  connectionStatus: 'disconnected',
  shapes: [],
  selectedShapeID: null,
  currentTool: 'select',
  currentStyle: defaultStyle,
  isDrawing: false,
  drawingStartPoint: null,
  currentDrawingShape: null,
  crdtDoc: null,
  transport: null,
  history: [],
  historyTotalCount: 0,
  isHistoryMode: false,
  historyTimestamp: null,
  error: null,
  pendingDeletes: new Map(),
  pendingOps: new Map(),
  showLayerPanel: false,

  init: () => {
    const clientID = localStorage.getItem('collabdraw_client_id') || uuidv4();
    localStorage.setItem('collabdraw_client_id', clientID);
    const userName = localStorage.getItem('collabdraw_user_name') || `用户${Math.floor(Math.random() * 1000)}`;
    
    const transport = new WebTransportClient(clientID);
    transport.onStatusChange((status) => {
      set({ connectionStatus: status });
    });
    transport.onMessage((msg) => {
      get().handleServerMessage(msg);
    });

    set({ 
      clientID, 
      userName,
      transport,
      crdtDoc: new CRDTDocument(clientID),
    });
  },

  connect: async () => {
    const { transport } = get();
    if (!transport) {
      throw new Error('Not initialized');
    }
    await transport.connect();
  },

  disconnect: async () => {
    const { transport, roomID, leaveRoom } = get();
    if (roomID) {
      await leaveRoom();
    }
    if (transport) {
      await transport.disconnect();
    }
    set({ 
      roomID: null, 
      users: [], 
      shapes: [],
      selectedShapeID: null,
    });
  },

  joinRoom: async (roomID: string, userName: string) => {
    const { transport, crdtDoc } = get();
    if (!transport || !crdtDoc) {
      throw new Error('Not initialized');
    }

    if (transport.getStatus() !== 'connected') {
      await transport.connect();
    }

    localStorage.setItem('collabdraw_user_name', userName);
    set({ userName, roomID });
    crdtDoc.clear();
    await transport.joinRoom(roomID, userName);
  },

  leaveRoom: async () => {
    const { transport, roomID } = get();
    if (!transport || !roomID) return;

    await transport.leaveRoom(roomID);
    set({ 
      roomID: null, 
      users: [], 
      shapes: [],
      selectedShapeID: null,
    });
  },

  setTool: (tool) => {
    set({ currentTool: tool, selectedShapeID: null });
  },

  setStyle: (style) => {
    set(state => ({
      currentStyle: { ...state.currentStyle, ...style },
    }));
  },

  selectShape: (id) => {
    set({ selectedShapeID: id, currentTool: 'select' });
  },

  startDrawing: (point) => {
    const { currentTool, currentStyle, clientID, crdtDoc } = get();
    if (currentTool === 'select' || !crdtDoc) return;

    const now = Date.now();
    const zIndex = crdtDoc.getNextZIndex();
    let shape: Shape | null = null;

    switch (currentTool) {
      case 'rectangle':
        shape = {
          id: uuidv4(),
          type: 'rectangle',
          rectangle: {
            x: point.x,
            y: point.y,
            width: 0,
            height: 0,
            rotation: 0,
          },
          style: { ...currentStyle },
          createdAt: now,
          updatedAt: now,
          createdBy: clientID,
          zIndex,
          visible: true,
          locked: false,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
        };
        break;

      case 'circle':
        shape = {
          id: uuidv4(),
          type: 'circle',
          circle: {
            cx: point.x,
            cy: point.y,
            radius: 0,
          },
          style: { ...currentStyle },
          createdAt: now,
          updatedAt: now,
          createdBy: clientID,
          zIndex,
          visible: true,
          locked: false,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
        };
        break;

      case 'path':
        shape = {
          id: uuidv4(),
          type: 'path',
          path: {
            points: [{ x: point.x, y: point.y }],
            closed: false,
          },
          style: { ...currentStyle, fill: 'transparent' },
          createdAt: now,
          updatedAt: now,
          createdBy: clientID,
          zIndex,
          visible: true,
          locked: false,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
        };
        break;

      case 'text':
        shape = {
          id: uuidv4(),
          type: 'text',
          text: {
            x: point.x,
            y: point.y,
            content: '双击编辑',
            fontFamily: 'Arial',
            fontSize: 24,
            fontWeight: 'normal',
          },
          style: { ...currentStyle },
          createdAt: now,
          updatedAt: now,
          createdBy: clientID,
          zIndex,
          visible: true,
          locked: false,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
        };
        break;
    }

    if (shape) {
      set({
        isDrawing: true,
        drawingStartPoint: point,
        currentDrawingShape: shape,
      });
    }
  },

  updateDrawing: (point) => {
    const { isDrawing, drawingStartPoint, currentDrawingShape, currentTool } = get();
    if (!isDrawing || !drawingStartPoint || !currentDrawingShape) return;

    const updated = { ...currentDrawingShape };

    switch (currentTool) {
      case 'rectangle':
        if (updated.rectangle) {
          updated.rectangle = {
            ...updated.rectangle,
            x: Math.min(drawingStartPoint.x, point.x),
            y: Math.min(drawingStartPoint.y, point.y),
            width: Math.abs(point.x - drawingStartPoint.x),
            height: Math.abs(point.y - drawingStartPoint.y),
          };
        }
        break;

      case 'circle':
        if (updated.circle) {
          const radius = Math.sqrt(
            Math.pow(point.x - drawingStartPoint.x, 2) +
            Math.pow(point.y - drawingStartPoint.y, 2)
          );
          updated.circle = {
            ...updated.circle,
            radius,
          };
        }
        break;
    }

    set({ currentDrawingShape: updated });
  },

  addPathPoint: (point) => {
    const { isDrawing, currentDrawingShape, currentTool } = get();
    if (!isDrawing || currentTool !== 'path' || !currentDrawingShape?.path) return;

    const updated = { ...currentDrawingShape };
    if (updated.path) {
      updated.path = {
        ...updated.path,
        points: [...updated.path.points, point],
      };
    }
    set({ currentDrawingShape: updated });
  },

  finishDrawing: async () => {
    const { isDrawing, currentDrawingShape, crdtDoc, transport, roomID, refreshShapes } = get();
    if (!isDrawing || !currentDrawingShape || !crdtDoc || !transport || !roomID) return;

    const minSize = currentDrawingShape.type === 'path' ? 2 : 5;
    let isValid = false;

    switch (currentDrawingShape.type) {
      case 'rectangle':
        isValid = currentDrawingShape.rectangle!.width >= minSize || currentDrawingShape.rectangle!.height >= minSize;
        break;
      case 'circle':
        isValid = currentDrawingShape.circle!.radius >= minSize;
        break;
      case 'path':
        isValid = currentDrawingShape.path!.points.length >= 2;
        break;
      case 'text':
        isValid = true;
        break;
    }

    if (isValid) {
      const op = crdtDoc.createShape({
        type: currentDrawingShape.type,
        rectangle: currentDrawingShape.rectangle,
        circle: currentDrawingShape.circle,
        path: currentDrawingShape.path,
        text: currentDrawingShape.text,
        style: currentDrawingShape.style,
        locked: false,
      });

      await transport.sendOperation(roomID, op);
      refreshShapes();
      set({ selectedShapeID: currentDrawingShape.id });
    }

    set({
      isDrawing: false,
      drawingStartPoint: null,
      currentDrawingShape: null,
    });
  },

  cancelDrawing: () => {
    set({
      isDrawing: false,
      drawingStartPoint: null,
      currentDrawingShape: null,
    });
  },

  moveShape: async (id: string, deltaX: number, deltaY: number) => {
    const { crdtDoc, transport, roomID, refreshShapes, canEditShape } = get();
    if (!crdtDoc || !transport || !roomID) return;
    if (!canEditShape(id)) {
      set({ error: 'This shape is locked' });
      return;
    }

    const shape = crdtDoc.getShape(id);
    if (!shape) return;

    const { generateMovePatch } = await import('@/utils/jsonPatch');
    const patch = generateMovePatch(shape, deltaX, deltaY);
    const op = crdtDoc.createMoveOperation(id, patch);
    
    if (op) {
      await transport.sendOperation(roomID, op);
      refreshShapes();
    }
  },

  scaleShape: async (id: string, scaleX: number, scaleY: number) => {
    const { crdtDoc, transport, roomID, refreshShapes, canEditShape } = get();
    if (!crdtDoc || !transport || !roomID) return;
    if (!canEditShape(id)) {
      set({ error: 'This shape is locked' });
      return;
    }

    const shape = crdtDoc.getShape(id);
    if (!shape) return;

    const { generateScalePatch } = await import('@/utils/jsonPatch');
    const patch = generateScalePatch(shape, scaleX, scaleY);
    const op = crdtDoc.createScaleOperation(id, patch);
    
    if (op) {
      await transport.sendOperation(roomID, op);
      refreshShapes();
    }
  },

  deleteShape: async (id: string) => {
    const { crdtDoc, transport, roomID, refreshShapes, selectedShapeID, pendingDeletes, canEditShape } = get();
    if (!crdtDoc || !transport || !roomID) return;
    if (pendingDeletes.has(id)) return;
    if (!canEditShape(id)) {
      set({ error: 'This shape is locked' });
      return;
    }

    const requestId = uuidv4();
    const op = crdtDoc.createDeleteOperation(id, requestId);
    if (!op) return;

    const pending: PendingOperation = {
      operation: op,
      requestId: 0,
      sentAt: Date.now(),
      retries: 0,
      status: 'pending',
    };

    const newPendingDeletes = new Map(pendingDeletes);
    newPendingDeletes.set(id, pending);
    set({ 
      pendingDeletes: newPendingDeletes,
      selectedShapeID: selectedShapeID === id ? null : selectedShapeID,
    });

    refreshShapes();

    try {
      const ack = await transport.sendOperation(roomID, op);
      
      if (ack.success) {
        crdtDoc.confirmDelete(id);
      } else {
        crdtDoc.cancelDelete(id);
        set({ error: ack.errorMessage || 'Delete failed' });
      }
    } catch (e: any) {
      crdtDoc.cancelDelete(id);
      set({ error: e.message || 'Delete failed' });
    } finally {
      const currentPending = get().pendingDeletes;
      const updatedPending = new Map(currentPending);
      updatedPending.delete(id);
      set({ pendingDeletes: updatedPending });
      refreshShapes();
    }
  },

  updateShapeStyle: async (id: string, style: Partial<Shape['style']>) => {
    const { crdtDoc, transport, roomID, refreshShapes, canEditShape } = get();
    if (!crdtDoc || !transport || !roomID) return;
    if (!canEditShape(id)) {
      set({ error: 'This shape is locked' });
      return;
    }

    const shape = crdtDoc.getShape(id);
    if (!shape) return;

    const { generateStylePatch } = await import('@/utils/jsonPatch');
    const patch = generateStylePatch(shape, style);
    const op = crdtDoc.createPatchOperation(id, patch);
    
    if (op) {
      await transport.sendOperation(roomID, op);
      refreshShapes();
    }
  },

  fetchHistory: async (page = 1, pageSize = 50) => {
    const { transport, roomID } = get();
    if (!transport || !roomID) return;
    await transport.getHistory(roomID, 0, Date.now(), page, pageSize);
  },

  rollbackTo: async (timestamp: number) => {
    const { transport, roomID, exitHistoryMode } = get();
    if (!transport || !roomID) return;
    await transport.rollback(roomID, timestamp);
    exitHistoryMode();
  },

  enterHistoryMode: (timestamp: number) => {
    const { crdtDoc } = get();
    if (!crdtDoc) return;

    crdtDoc.rollbackTo(timestamp);
    set({
      isHistoryMode: true,
      historyTimestamp: timestamp,
    });
    get().refreshShapes();
  },

  exitHistoryMode: () => {
    const { transport, roomID } = get();
    set({
      isHistoryMode: false,
      historyTimestamp: null,
    });
    if (transport && roomID) {
      transport.sync(roomID, 0).catch(console.error);
    }
  },

  handleServerMessage: (msg: any) => {
    const { crdtDoc, clientID, refreshShapes } = get();
    if (!crdtDoc) return;

    switch (msg.type) {
      case 'roomJoined':
        if (msg.roomJoined) {
          const users = msg.roomJoined.users || [];
          const currentUser = users.find((u: UserInfo) => u.clientId === clientID);
          set({ 
            users,
            isAdmin: currentUser?.isAdmin ?? false,
          });
        }
        break;

      case 'userList':
        if (msg.userList) {
          const users = msg.userList.users || [];
          const currentUser = users.find((u: UserInfo) => u.clientId === clientID);
          set({ 
            users,
            isAdmin: currentUser?.isAdmin ?? false,
          });
        }
        break;

      case 'lockUpdate':
        if (msg.lockUpdate) {
          const { shapeId, locked, lockedBy, lockedAt, lockExpiresAt } = msg.lockUpdate;
          if (locked && lockedBy && lockedAt && lockExpiresAt) {
            crdtDoc.lockShape(shapeId, lockedBy, lockedAt, lockExpiresAt);
          } else {
            crdtDoc.unlockShape(shapeId);
          }
          refreshShapes();
        }
        break;

      case 'syncResponse':
        if (msg.syncResponse) {
          if (msg.syncResponse.currentState) {
            crdtDoc.setShapesFromMap(msg.syncResponse.currentState);
          }
          if (msg.syncResponse.operations) {
            msg.syncResponse.operations.forEach((op: CRDTOperation) => {
              crdtDoc.applyOperation(op, true);
            });
          }
          refreshShapes();
        }
        break;

      case 'broadcast':
        if (msg.broadcast?.operation) {
          crdtDoc.applyOperation(msg.broadcast.operation, true);
          refreshShapes();
        }
        break;

      case 'rollbackResponse':
        if (msg.rollbackResponse?.rolledBackState) {
          crdtDoc.setShapesFromMap(msg.rollbackResponse.rolledBackState);
          refreshShapes();
        }
        break;

      case 'historyResponse':
        if (msg.historyResponse) {
          set({
            history: msg.historyResponse.entries || [],
            historyTotalCount: msg.historyResponse.totalCount || 0,
          });
        }
        break;

      case 'error':
        if (msg.error) {
          set({ error: msg.error.message });
        }
        break;
    }
  },

  refreshShapes: () => {
    const { crdtDoc } = get();
    if (!crdtDoc) return;
    set({ shapes: crdtDoc.getAllShapes() });
  },

  clearError: () => {
    set({ error: null });
  },

  lockShape: async (shapeId: string, duration?: number): Promise<LockResponse> => {
    const { transport, roomID, isAdmin } = get();
    if (!transport || !roomID) {
      throw new Error('Not connected to room');
    }
    if (!isAdmin) {
      throw new Error('Only admins can lock shapes');
    }
    return await transport.lockShape(roomID, shapeId, duration);
  },

  unlockShape: async (shapeId: string, force: boolean = false): Promise<UnlockResponse> => {
    const { transport, roomID, isAdmin } = get();
    if (!transport || !roomID) {
      throw new Error('Not connected to room');
    }
    if (!isAdmin && !force) {
      throw new Error('Only admins can unlock shapes');
    }
    return await transport.unlockShape(roomID, shapeId, force);
  },

  toggleLayerPanel: () => {
    const { showLayerPanel } = get();
    set({ showLayerPanel: !showLayerPanel });
  },

  setLayerPanelVisible: (visible: boolean) => {
    set({ showLayerPanel: visible });
  },

  isShapeLocked: (shapeId: string): boolean => {
    const { crdtDoc } = get();
    if (!crdtDoc) return false;
    return crdtDoc.isLocked(shapeId);
  },

  canEditShape: (shapeId: string): boolean => {
    const { crdtDoc, clientID, isAdmin } = get();
    if (!crdtDoc) return true;
    
    const lockInfo = crdtDoc.getLockInfo(shapeId);
    if (!lockInfo.locked) return true;
    if (isAdmin) return true;
    if (lockInfo.lockedBy === clientID) return true;
    
    return false;
  },
}));
