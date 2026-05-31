export interface Point {
  x: number;
  y: number;
}

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export interface Circle {
  cx: number;
  cy: number;
  radius: number;
}

export interface Path {
  points: Point[];
  closed: boolean;
}

export interface Text {
  x: number;
  y: number;
  content: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
}

export type ShapeType = 'rectangle' | 'circle' | 'path' | 'text';

export interface Style {
  fill: string;
  stroke: string;
  strokeWidth: number;
  opacity: number;
}

export interface Shape {
  id: string;
  type: ShapeType;
  rectangle?: Rectangle;
  circle?: Circle;
  path?: Path;
  text?: Text;
  style: Style;
  createdAt: number;
  updatedAt: number;
  createdBy: string;
  zIndex: number;
  visible: boolean;
  locked: boolean;
  lockedBy?: string;
  lockedAt?: number;
  lockExpiresAt?: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
}

export type OperationType =
  | 'create'
  | 'update'
  | 'delete'
  | 'move'
  | 'scale'
  | 'rotate'
  | 'style'
  | 'zIndex';

export type VectorClock = Record<string, number>;

export interface JSONPatchOperation {
  op: 'add' | 'remove' | 'replace' | 'move' | 'copy' | 'test';
  path: string;
  from?: string;
  value?: any;
}

export interface JSONPatch {
  operations: JSONPatchOperation[];
}

export interface DeleteOperation {
  deletedAt: number;
  requestId: string;
}

export interface CRDTOperation {
  id: string;
  dedupToken: string;
  lamportTimestamp: number;
  clientId: string;
  vectorClock: VectorClock;
  type: OperationType;
  shapeId: string;
  shape?: Shape;
  patch?: JSONPatch;
  delete?: DeleteOperation;
}

export interface PendingOperation {
  operation: CRDTOperation;
  requestId: number;
  sentAt: number;
  retries: number;
  status: 'pending' | 'confirmed' | 'failed';
}

export interface OperationLogEntry {
  id: string;
  roomId: string;
  timestamp: number;
  clientId: string;
  operation: CRDTOperation;
  stateSnapshot: Shape[];
}

export type MessageType =
  | 'joinRoom'
  | 'leaveRoom'
  | 'roomJoined'
  | 'roomLeft'
  | 'operation'
  | 'operationAck'
  | 'syncRequest'
  | 'syncResponse'
  | 'broadcast'
  | 'historyRequest'
  | 'historyResponse'
  | 'rollbackRequest'
  | 'rollbackResponse'
  | 'lockRequest'
  | 'lockResponse'
  | 'unlockRequest'
  | 'unlockResponse'
  | 'lockUpdate'
  | 'error'
  | 'ping'
  | 'pong'
  | 'userList';

export interface ClientMessage {
  type: MessageType;
  requestId: number;
  joinRoom?: JoinRoomRequest;
  leaveRoom?: LeaveRoomRequest;
  operation?: OperationMessage;
  syncRequest?: SyncRequest;
  historyRequest?: HistoryRequest;
  rollbackRequest?: RollbackRequest;
  lockRequest?: LockRequest;
  unlockRequest?: UnlockRequest;
  ping?: Ping;
}

export interface ServerMessage {
  type: MessageType;
  requestId: number;
  roomJoined?: RoomJoinedResponse;
  roomLeft?: RoomLeftResponse;
  operationAck?: OperationAck;
  syncResponse?: SyncResponse;
  broadcast?: BroadcastMessage;
  historyResponse?: HistoryResponse;
  rollbackResponse?: RollbackResponse;
  lockResponse?: LockResponse;
  unlockResponse?: UnlockResponse;
  lockUpdate?: LockUpdate;
  error?: ErrorResponse;
  pong?: Pong;
  userList?: UserList;
}

export interface JoinRoomRequest {
  roomId: string;
  clientId: string;
  userName: string;
  authToken?: string;
}

export interface LeaveRoomRequest {
  roomId: string;
  clientId: string;
}

export interface RoomJoinedResponse {
  roomId: string;
  clientId: string;
  userCount: number;
  users: UserInfo[];
  serverTimestamp: number;
}

export interface RoomLeftResponse {
  roomId: string;
  clientId: string;
}

export interface OperationMessage {
  roomId: string;
  operation: CRDTOperation;
}

export interface OperationAck {
  operationId: string;
  dedupToken: string;
  requestId: number;
  success: boolean;
  serverTimestamp: number;
  serverClock: number;
  serverVectorClock: VectorClock;
  errorMessage?: string;
}

export interface SyncRequest {
  roomId: string;
  fromTimestamp: number;
  maxOperations: number;
}

export interface SyncResponse {
  roomId: string;
  operations: CRDTOperation[];
  latestTimestamp: number;
  hasMore: boolean;
  currentState: Record<string, Shape>;
}

export interface BroadcastMessage {
  roomId: string;
  fromClientId: string;
  operation: CRDTOperation;
  serverTimestamp: number;
}

export interface HistoryRequest {
  roomId: string;
  startTimestamp: number;
  endTimestamp: number;
  pageSize: number;
  page: number;
}

export interface HistoryResponse {
  roomId: string;
  entries: OperationLogEntry[];
  totalCount: number;
  page: number;
  pageSize: number;
}

export interface RollbackRequest {
  roomId: string;
  targetTimestamp: number;
}

export interface RollbackResponse {
  roomId: string;
  targetTimestamp: number;
  success: boolean;
  rolledBackState: Record<string, Shape>;
  errorMessage?: string;
}

export interface ErrorResponse {
  code: number;
  message: string;
  details?: string;
}

export interface Ping {
  timestamp: number;
}

export interface Pong {
  clientTimestamp: number;
  serverTimestamp: number;
}

export interface UserInfo {
  clientId: string;
  userName: string;
  joinedAt: number;
  color: string;
  isAdmin: boolean;
}

export interface LockRequest {
  roomId: string;
  shapeId: string;
  duration?: number;
}

export interface LockResponse {
  roomId: string;
  shapeId: string;
  success: boolean;
  lockedBy?: string;
  lockedAt?: number;
  lockExpiresAt?: number;
  errorMessage?: string;
}

export interface UnlockRequest {
  roomId: string;
  shapeId: string;
  force?: boolean;
}

export interface UnlockResponse {
  roomId: string;
  shapeId: string;
  success: boolean;
  errorMessage?: string;
}

export interface LockUpdate {
  roomId: string;
  shapeId: string;
  locked: boolean;
  lockedBy?: string;
  lockedAt?: number;
  lockExpiresAt?: number;
}

export interface UserList {
  roomId: string;
  users: UserInfo[];
}
