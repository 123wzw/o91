import type {
  ClientMessage,
  ServerMessage,
  JoinRoomRequest,
  LeaveRoomRequest,
  OperationMessage,
  SyncRequest,
  HistoryRequest,
  RollbackRequest,
  LockRequest,
  LockResponse,
  UnlockRequest,
  UnlockResponse,
  CRDTOperation,
  OperationAck,
  PendingOperation,
} from '@/types';

type MessageHandler = (msg: ServerMessage) => void;
type AckHandler = (ack: OperationAck) => void;
type LockResponseHandler = (resp: LockResponse) => void;
type UnlockResponseHandler = (resp: UnlockResponse) => void;

const OP_TIMEOUT = 10000;
const MAX_RETRIES = 3;

export class WebTransportClient {
  private session: WebTransport | null = null;
  private clientID: string;
  private requestID: number = 0;
  private handlers: Set<MessageHandler> = new Set();
  private connectionStatus: 'disconnected' | 'connecting' | 'connected' | 'error' = 'disconnected';
  private statusHandlers: Set<(status: typeof this.connectionStatus) => void> = new Set();
  private serverURL: string;
  private pendingOps: Map<string, PendingOperation> = new Map();
  private ackHandlers: Map<number, AckHandler> = new Map();
  private lockHandlers: Map<number, LockResponseHandler> = new Map();
  private unlockHandlers: Map<number, UnlockResponseHandler> = new Map();
  private timeoutTimer: number | null = null;

  constructor(clientID: string, serverURL: string = 'https://localhost:4433/webtransport') {
    this.clientID = clientID;
    this.serverURL = serverURL;
  }

  getClientID(): string {
    return this.clientID;
  }

  getStatus(): typeof this.connectionStatus {
    return this.connectionStatus;
  }

  onMessage(handler: MessageHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  onStatusChange(handler: (status: typeof this.connectionStatus) => void): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  private setStatus(status: typeof this.connectionStatus): void {
    this.connectionStatus = status;
    this.statusHandlers.forEach(h => h(status));
  }

  async connect(): Promise<void> {
    if (this.session) {
      return;
    }

    this.setStatus('connecting');
    
    try {
      const url = `${this.serverURL}?clientId=${encodeURIComponent(this.clientID)}`;
      this.session = new WebTransport(url, {
        requireUnreliable: false,
        serverCertificateHashes: [],
      } as any);

      await this.session.ready;
      this.setStatus('connected');
      this.startReceiving();
      this.startHeartbeat();
      this.startOpTimeoutChecker();
    } catch (error) {
      console.error('Failed to connect:', error);
      this.setStatus('error');
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    this.stopOpTimeoutChecker();
    this.pendingOps.clear();
    this.ackHandlers.clear();
    
    if (this.session) {
      try {
        await this.session.close();
      } catch (e) {
        console.error('Error closing session:', e);
      }
      this.session = null;
    }
    this.setStatus('disconnected');
  }

  private async startReceiving(): Promise<void> {
    if (!this.session) return;

    try {
      const reader = this.session.incomingBidirectionalStreams.getReader();
      while (true) {
        const { done, value: stream } = await reader.read();
        if (done) break;

        this.handleStream(stream);
      }
    } catch (error) {
      console.error('Receive error:', error);
      if (this.connectionStatus === 'connected') {
        this.setStatus('error');
      }
    }
  }

  private async handleStream(stream: WebTransportBidirectionalStream): Promise<void> {
    try {
      const reader = stream.readable.getReader();
      const decoder = new TextDecoder();
      let data = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        data += decoder.decode(value, { stream: true });
      }
      data += decoder.decode();

      if (data) {
        const msg = JSON.parse(data) as ServerMessage;
        
        if (msg.type === 'operationAck' && msg.operationAck) {
          this.handleOperationAck(msg.operationAck, msg.requestId);
        } else if (msg.type === 'lockResponse' && msg.lockResponse) {
          this.handleLockResponse(msg.lockResponse, msg.requestId);
        } else if (msg.type === 'unlockResponse' && msg.unlockResponse) {
          this.handleUnlockResponse(msg.unlockResponse, msg.requestId);
        }
        
        this.handlers.forEach(h => h(msg));
      }
    } catch (error) {
      console.error('Stream handle error:', error);
    }
  }

  private handleOperationAck(ack: OperationAck, requestId: number): void {
    const pending = this.pendingOps.get(ack.operationId);
    if (pending) {
      pending.status = ack.success ? 'confirmed' : 'failed';
      this.pendingOps.delete(ack.operationId);
    }

    const ackHandler = this.ackHandlers.get(requestId);
    if (ackHandler) {
      ackHandler(ack);
      this.ackHandlers.delete(requestId);
    }
  }

  private startOpTimeoutChecker(): void {
    this.timeoutTimer = window.setInterval(() => {
      this.checkOpTimeouts();
    }, 1000);
  }

  private stopOpTimeoutChecker(): void {
    if (this.timeoutTimer !== null) {
      clearInterval(this.timeoutTimer);
      this.timeoutTimer = null;
    }
  }

  private checkOpTimeouts(): void {
    const now = Date.now();
    const timedOutOps: string[] = [];

    this.pendingOps.forEach((pending, opId) => {
      if (now - pending.sentAt > OP_TIMEOUT) {
        if (pending.retries >= MAX_RETRIES) {
          console.error(`Operation ${opId} timed out after ${MAX_RETRIES} retries`);
          pending.status = 'failed';
          timedOutOps.push(opId);
          
          const ackHandler = this.ackHandlers.get(pending.requestId);
          if (ackHandler) {
            ackHandler({
              operationId: opId,
              dedupToken: pending.operation.dedupToken,
              requestId: pending.requestId,
              success: false,
              serverTimestamp: now,
              serverClock: 0,
              serverVectorClock: {},
              errorMessage: 'Operation timed out',
            });
            this.ackHandlers.delete(pending.requestId);
          }
        } else {
          pending.retries++;
          pending.sentAt = now;
          console.log(`Retrying operation ${opId} (attempt ${pending.retries + 1})`);
          this.sendMessage({
            type: 'operation',
            requestId: pending.requestId,
            operation: {
              roomId: '',
              operation: pending.operation,
            },
          }).catch(console.error);
        }
      }
    });

    timedOutOps.forEach(opId => this.pendingOps.delete(opId));
  }

  private async sendMessage(msg: ClientMessage): Promise<void> {
    if (!this.session) {
      throw new Error('Not connected');
    }

    const stream = await this.session.createBidirectionalStream();
    const writer = stream.writable.getWriter();
    const encoder = new TextEncoder();
    
    try {
      await writer.write(encoder.encode(JSON.stringify(msg)));
      await writer.close();
    } finally {
      writer.releaseLock();
    }
  }

  private nextRequestID(): number {
    return ++this.requestID;
  }

  async joinRoom(roomID: string, userName: string): Promise<void> {
    const req: JoinRoomRequest = {
      roomId: roomID,
      clientId: this.clientID,
      userName,
    };

    const msg: ClientMessage = {
      type: 'joinRoom',
      requestId: this.nextRequestID(),
      joinRoom: req,
    };

    await this.sendMessage(msg);
  }

  async leaveRoom(roomID: string): Promise<void> {
    const req: LeaveRoomRequest = {
      roomId: roomID,
      clientId: this.clientID,
    };

    const msg: ClientMessage = {
      type: 'leaveRoom',
      requestId: this.nextRequestID(),
      leaveRoom: req,
    };

    await this.sendMessage(msg);
  }

  async sendOperation(roomID: string, operation: CRDTOperation): Promise<OperationAck> {
    const requestId = this.nextRequestID();
    
    return new Promise((resolve, reject) => {
      const pending: PendingOperation = {
        operation,
        requestId,
        sentAt: Date.now(),
        retries: 0,
        status: 'pending',
      };
      
      this.pendingOps.set(operation.id, pending);
      
      this.ackHandlers.set(requestId, (ack) => {
        if (ack.success) {
          resolve(ack);
        } else {
          reject(new Error(ack.errorMessage || 'Operation failed'));
        }
      });

      const req: OperationMessage = {
        roomId: roomID,
        operation,
      };

      const msg: ClientMessage = {
        type: 'operation',
        requestId,
        operation: req,
      };

      this.sendMessage(msg).catch(reject);
    });
  }

  getPendingOperations(): Map<string, PendingOperation> {
    return new Map(this.pendingOps);
  }

  isOperationPending(operationId: string): boolean {
    return this.pendingOps.has(operationId);
  }

  cancelPendingOperation(operationId: string): void {
    const pending = this.pendingOps.get(operationId);
    if (pending) {
      this.ackHandlers.delete(pending.requestId);
      this.pendingOps.delete(operationId);
    }
  }

  async sync(roomID: string, fromTimestamp: number = 0, maxOperations: number = 1000): Promise<void> {
    const req: SyncRequest = {
      roomId: roomID,
      fromTimestamp,
      maxOperations,
    };

    const msg: ClientMessage = {
      type: 'syncRequest',
      requestId: this.nextRequestID(),
      syncRequest: req,
    };

    await this.sendMessage(msg);
  }

  async getHistory(
    roomID: string,
    startTimestamp: number = 0,
    endTimestamp: number = Date.now(),
    page: number = 1,
    pageSize: number = 50
  ): Promise<void> {
    const req: HistoryRequest = {
      roomId: roomID,
      startTimestamp,
      endTimestamp,
      page,
      pageSize,
    };

    const msg: ClientMessage = {
      type: 'historyRequest',
      requestId: this.nextRequestID(),
      historyRequest: req,
    };

    await this.sendMessage(msg);
  }

  async rollback(roomID: string, targetTimestamp: number): Promise<void> {
    const req: RollbackRequest = {
      roomId: roomID,
      targetTimestamp,
    };

    const msg: ClientMessage = {
      type: 'rollbackRequest',
      requestId: this.nextRequestID(),
      rollbackRequest: req,
    };

    await this.sendMessage(msg);
  }

  async ping(): Promise<void> {
    const msg: ClientMessage = {
      type: 'ping',
      requestId: this.nextRequestID(),
      ping: { timestamp: Date.now() },
    };

    await this.sendMessage(msg);
  }

  async lockShape(roomID: string, shapeId: string, duration?: number): Promise<LockResponse> {
    const requestId = this.nextRequestID();
    
    return new Promise((resolve, reject) => {
      const req: LockRequest = {
        roomId: roomID,
        shapeId,
        duration,
      };

      const msg: ClientMessage = {
        type: 'lockRequest',
        requestId,
        lockRequest: req,
      };

      this.lockHandlers.set(requestId, (resp) => {
        if (resp.success) {
          resolve(resp);
        } else {
          reject(new Error(resp.errorMessage || 'Lock failed'));
        }
        this.lockHandlers.delete(requestId);
      });

      this.sendMessage(msg).catch((err) => {
        this.lockHandlers.delete(requestId);
        reject(err);
      });
    });
  }

  async unlockShape(roomID: string, shapeId: string, force: boolean = false): Promise<UnlockResponse> {
    const requestId = this.nextRequestID();
    
    return new Promise((resolve, reject) => {
      const req: UnlockRequest = {
        roomId: roomID,
        shapeId,
        force,
      };

      const msg: ClientMessage = {
        type: 'unlockRequest',
        requestId,
        unlockRequest: req,
      };

      this.unlockHandlers.set(requestId, (resp) => {
        if (resp.success) {
          resolve(resp);
        } else {
          reject(new Error(resp.errorMessage || 'Unlock failed'));
        }
        this.unlockHandlers.delete(requestId);
      });

      this.sendMessage(msg).catch((err) => {
        this.unlockHandlers.delete(requestId);
        reject(err);
      });
    });
  }

  private handleLockResponse(resp: LockResponse, requestId: number): void {
    const handler = this.lockHandlers.get(requestId);
    if (handler) {
      handler(resp);
    }
  }

  private handleUnlockResponse(resp: UnlockResponse, requestId: number): void {
    const handler = this.unlockHandlers.get(requestId);
    if (handler) {
      handler(resp);
    }
  }

  private startHeartbeat(): void {
    const interval = setInterval(() => {
      if (this.connectionStatus === 'connected') {
        this.ping().catch(() => {});
      } else {
        clearInterval(interval);
      }
    }, 30000);
  }
}
