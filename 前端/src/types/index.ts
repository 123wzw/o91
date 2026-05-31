export * from '../../../protos/types';

export type DrawingTool = 'select' | 'rectangle' | 'circle' | 'path' | 'text';

export interface DrawingState {
  tool: DrawingTool;
  currentShape: import('../../../protos/types').Shape | null;
  isDrawing: boolean;
  startPoint: import('../../../protos/types').Point | null;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';
