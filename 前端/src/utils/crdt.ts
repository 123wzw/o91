import { v4 as uuidv4 } from 'uuid';
import type { Shape, CRDTOperation, JSONPatch, VectorClock } from '@/types';
import { applyPatchToShape } from '@/utils/jsonPatch';

export class CRDTDocument {
  private shapes: Map<string, Shape> = new Map();
  private deletedShapes: Map<string, number> = new Map();
  private pendingDeletes: Map<string, CRDTOperation> = new Map();
  private operations: CRDTOperation[] = [];
  private processedOps: Set<string> = new Set();
  private dedupTokens: Set<string> = new Set();
  private lamportClock: number = 0;
  private clientID: string;
  private vectorClocks: Map<string, number> = new Map();
  private zIndexCounter: number = 0;

  constructor(clientID: string) {
    this.clientID = clientID;
  }

  getClientID(): string {
    return this.clientID;
  }

  nextLamport(remoteTS: number = 0): number {
    this.lamportClock = Math.max(this.lamportClock, remoteTS) + 1;
    return this.lamportClock;
  }

  updateVectorClock(clientID: string, ts: number): void {
    const current = this.vectorClocks.get(clientID) || 0;
    if (ts > current) {
      this.vectorClocks.set(clientID, ts);
    }
  }

  getVectorClock(): VectorClock {
    const vc: VectorClock = {};
    this.vectorClocks.forEach((v, k) => {
      vc[k] = v;
    });
    return vc;
  }

  checkVectorClock(op: CRDTOperation): boolean {
    if (!op.vectorClock) return true;
    for (const [clientID, opTS] of Object.entries(op.vectorClock)) {
      const currentTS = this.vectorClocks.get(clientID) || 0;
      if (currentTS > opTS) {
        return false;
      }
    }
    return true;
  }

  isDuplicate(op: CRDTOperation): boolean {
    if (op.dedupToken && this.dedupTokens.has(op.dedupToken)) {
      return true;
    }
    return this.processedOps.has(op.id);
  }

  markProcessed(op: CRDTOperation): void {
    this.processedOps.add(op.id);
    if (op.dedupToken) {
      this.dedupTokens.add(op.dedupToken);
    }
  }

  private generateDedupToken(): string {
    return `dedup_${Date.now()}_${Math.random().toString(36).substr(2, 16)}`;
  }

  getNextZIndex(): number {
    return ++this.zIndexCounter;
  }

  createShape(shape: Omit<Shape, 'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'zIndex' | 'visible' | 'scaleX' | 'scaleY' | 'rotation'>): CRDTOperation {
    const now = Date.now();
    const fullShape: Shape = {
      ...shape,
      id: uuidv4(),
      createdAt: now,
      updatedAt: now,
      createdBy: this.clientID,
      zIndex: this.getNextZIndex(),
      visible: true,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
    };

    const op: CRDTOperation = {
      id: uuidv4(),
      dedupToken: this.generateDedupToken(),
      lamportTimestamp: this.nextLamport(),
      clientId: this.clientID,
      vectorClock: this.getVectorClock(),
      type: 'create',
      shapeId: fullShape.id,
      shape: fullShape,
    };

    this.applyOperation(op, false);
    return op;
  }

  createPatchOperation(shapeId: string, patch: JSONPatch): CRDTOperation | null {
    const shape = this.shapes.get(shapeId);
    if (!shape || shape.locked) return null;
    if (this.pendingDeletes.has(shapeId)) return null;

    const op: CRDTOperation = {
      id: uuidv4(),
      dedupToken: this.generateDedupToken(),
      lamportTimestamp: this.nextLamport(),
      clientId: this.clientID,
      vectorClock: this.getVectorClock(),
      type: 'update',
      shapeId,
      patch,
    };

    this.applyOperation(op, false);
    return op;
  }

  createDeleteOperation(shapeId: string, requestId: string = uuidv4()): CRDTOperation | null {
    if (!this.shapes.has(shapeId)) return null;
    if (this.pendingDeletes.has(shapeId)) return null;

    const op: CRDTOperation = {
      id: uuidv4(),
      dedupToken: this.generateDedupToken(),
      lamportTimestamp: this.nextLamport(),
      clientId: this.clientID,
      vectorClock: this.getVectorClock(),
      type: 'delete',
      shapeId,
      delete: { deletedAt: Date.now(), requestId },
    };

    this.pendingDeletes.set(shapeId, op);
    return op;
  }

  confirmDelete(shapeId: string): void {
    const op = this.pendingDeletes.get(shapeId);
    if (op) {
      this.applyOperation(op, false);
      this.pendingDeletes.delete(shapeId);
    }
  }

  cancelDelete(shapeId: string): void {
    this.pendingDeletes.delete(shapeId);
  }

  isDeletePending(shapeId: string): boolean {
    return this.pendingDeletes.has(shapeId);
  }

  createMoveOperation(shapeId: string, patch: JSONPatch): CRDTOperation | null {
    const shape = this.shapes.get(shapeId);
    if (!shape || shape.locked) return null;
    if (this.pendingDeletes.has(shapeId)) return null;

    const op: CRDTOperation = {
      id: uuidv4(),
      dedupToken: this.generateDedupToken(),
      lamportTimestamp: this.nextLamport(),
      clientId: this.clientID,
      vectorClock: this.getVectorClock(),
      type: 'move',
      shapeId,
      patch,
    };

    this.applyOperation(op, false);
    return op;
  }

  createScaleOperation(shapeId: string, patch: JSONPatch): CRDTOperation | null {
    const shape = this.shapes.get(shapeId);
    if (!shape || shape.locked) return null;
    if (this.pendingDeletes.has(shapeId)) return null;

    const op: CRDTOperation = {
      id: uuidv4(),
      dedupToken: this.generateDedupToken(),
      lamportTimestamp: this.nextLamport(),
      clientId: this.clientID,
      vectorClock: this.getVectorClock(),
      type: 'scale',
      shapeId,
      patch,
    };

    this.applyOperation(op, false);
    return op;
  }

  applyOperation(op: CRDTOperation, fromRemote: boolean): boolean {
    if (this.isDuplicate(op)) {
      return false;
    }

    if (fromRemote && !this.checkVectorClock(op)) {
      return false;
    }

    if (fromRemote) {
      this.nextLamport(op.lamportTimestamp);
      this.updateVectorClock(op.clientId, op.lamportTimestamp);
      if (op.vectorClock) {
        for (const [clientID, ts] of Object.entries(op.vectorClock)) {
          this.updateVectorClock(clientID, ts);
        }
      }
    }

    if (op.lamportTimestamp > this.lamportClock) {
      this.lamportClock = op.lamportTimestamp;
    }

    this.markProcessed(op);

    const success = this.validateAndApply(op);
    if (success) {
      this.operations.push(op);
    }
    return success;
  }

  private validateAndApply(op: CRDTOperation): boolean {
    switch (op.type) {
      case 'create':
        return this.applyCreate(op);
      case 'delete':
        return this.applyDelete(op);
      case 'update':
      case 'move':
      case 'scale':
      case 'rotate':
      case 'style':
      case 'zIndex':
        return this.applyPatch(op);
      default:
        return false;
    }
  }

  private applyCreate(op: CRDTOperation): boolean {
    if (!op.shape) return false;

    const existing = this.shapes.get(op.shapeId);
    if (existing) {
      return this.resolveCreateConflict(existing, op);
    }

    const deletedAt = this.deletedShapes.get(op.shapeId);
    if (deletedAt !== undefined && op.lamportTimestamp <= deletedAt) {
      return false;
    }

    this.deletedShapes.delete(op.shapeId);
    this.shapes.set(op.shapeId, { ...op.shape, updatedAt: Date.now() });
    return true;
  }

  private applyDelete(op: CRDTOperation): boolean {
    const existingDelete = this.pendingDeletes.get(op.shapeId);
    if (existingDelete && existingDelete.lamportTimestamp >= op.lamportTimestamp) {
      return false;
    }

    const deletedAt = this.deletedShapes.get(op.shapeId);
    if (deletedAt !== undefined && deletedAt >= op.lamportTimestamp) {
      return false;
    }

    const shape = this.shapes.get(op.shapeId);
    if (shape && shape.locked) return false;

    this.shapes.delete(op.shapeId);
    this.deletedShapes.set(op.shapeId, op.lamportTimestamp);
    this.pendingDeletes.delete(op.shapeId);
    return true;
  }

  private applyPatch(op: CRDTOperation): boolean {
    if (!op.patch) return false;

    const shape = this.shapes.get(op.shapeId);
    if (!shape) {
      const deletedAt = this.deletedShapes.get(op.shapeId);
      if (deletedAt !== undefined && op.lamportTimestamp > deletedAt) {
        return false;
      }
      return false;
    }

    if (shape.locked) return false;

    try {
      const updated = applyPatchToShape(shape, op.patch);
      updated.updatedAt = Date.now();
      this.shapes.set(op.shapeId, updated);
      return true;
    } catch (e) {
      console.error('Failed to apply patch:', e);
      return false;
    }
  }

  private resolveCreateConflict(existing: Shape, op: CRDTOperation): boolean {
    if (existing.updatedAt > op.lamportTimestamp) {
      return false;
    } else if (existing.updatedAt < op.lamportTimestamp) {
      if (op.shape) {
        this.shapes.set(op.shapeId, { ...op.shape, updatedAt: Date.now() });
        return true;
      }
      return false;
    }

    const existingHash = this.hashShape(existing);
    const newHash = op.shape ? this.hashShape(op.shape) : '';
    if (newHash > existingHash && op.shape) {
      this.shapes.set(op.shapeId, { ...op.shape, updatedAt: Date.now() });
      return true;
    }
    return false;
  }

  private hashShape(shape: Shape): string {
    return btoa(JSON.stringify(shape));
  }

  getShape(id: string): Shape | undefined {
    return this.shapes.get(id);
  }

  getAllShapes(): Shape[] {
    const shapes = Array.from(this.shapes.values())
      .filter(s => s.visible)
      .sort((a, b) => a.zIndex - b.zIndex);
    return shapes;
  }

  getShapesMap(): Record<string, Shape> {
    const result: Record<string, Shape> = {};
    this.shapes.forEach((shape, id) => {
      result[id] = { ...shape };
    });
    return result;
  }

  setShapesFromMap(shapes: Record<string, Shape>): void {
    this.shapes.clear();
    Object.entries(shapes).forEach(([id, shape]) => {
      this.shapes.set(id, { ...shape });
    });
    this.zIndexCounter = Math.max(...Object.values(shapes).map(s => s.zIndex), 0);
  }

  getOperationsSince(timestamp: number): CRDTOperation[] {
    return this.operations.filter(op => op.lamportTimestamp > timestamp);
  }

  getLamportTimestamp(): number {
    return this.lamportClock;
  }

  rollbackTo(timestamp: number): void {
    this.shapes.clear();
    this.deletedShapes.clear();
    this.lamportClock = 0;
    this.vectorClocks.clear();

    const remainingOps: CRDTOperation[] = [];
    for (const op of this.operations) {
      if (op.lamportTimestamp <= timestamp) {
        this.validateAndApply(op);
        remainingOps.push(op);
        if (op.lamportTimestamp > this.lamportClock) {
          this.lamportClock = op.lamportTimestamp;
        }
      }
    }
    this.operations = remainingOps;
  }

  clear(): void {
    this.shapes.clear();
    this.deletedShapes.clear();
    this.operations = [];
    this.lamportClock = 0;
    this.vectorClocks.clear();
    this.zIndexCounter = 0;
  }

  lockShape(shapeId: string, lockedBy: string, lockedAt: number, lockExpiresAt: number): void {
    const shape = this.shapes.get(shapeId);
    if (!shape) return;
    
    const updated = {
      ...shape,
      locked: true,
      lockedBy,
      lockedAt,
      lockExpiresAt,
      updatedAt: lockedAt,
    };
    this.shapes.set(shapeId, updated);
  }

  unlockShape(shapeId: string): void {
    const shape = this.shapes.get(shapeId);
    if (!shape) return;
    
    const updated = {
      ...shape,
      locked: false,
      lockedBy: undefined,
      lockedAt: undefined,
      lockExpiresAt: undefined,
      updatedAt: Date.now(),
    };
    this.shapes.set(shapeId, updated);
  }

  isLocked(shapeId: string): boolean {
    const shape = this.shapes.get(shapeId);
    return shape?.locked ?? false;
  }

  getLockInfo(shapeId: string): { locked: boolean; lockedBy?: string; lockedAt?: number; lockExpiresAt?: number } {
    const shape = this.shapes.get(shapeId);
    if (!shape || !shape.locked) {
      return { locked: false };
    }
    return {
      locked: true,
      lockedBy: shape.lockedBy,
      lockedAt: shape.lockedAt,
      lockExpiresAt: shape.lockExpiresAt,
    };
  }

  checkLockExpirations(): string[] {
    const now = Date.now();
    const expired: string[] = [];
    
    this.shapes.forEach((shape, id) => {
      if (shape.locked && shape.lockExpiresAt && shape.lockExpiresAt <= now) {
        expired.push(id);
        this.unlockShape(id);
      }
    });
    
    return expired;
  }
}
