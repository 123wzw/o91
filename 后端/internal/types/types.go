package types

import (
	"encoding/json"
	"time"
)

type Point struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

type Rectangle struct {
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Width    float64 `json:"width"`
	Height   float64 `json:"height"`
	Rotation float64 `json:"rotation"`
}

type Circle struct {
	CX     float64 `json:"cx"`
	CY     float64 `json:"cy"`
	Radius float64 `json:"radius"`
}

type Path struct {
	Points []Point `json:"points"`
	Closed bool    `json:"closed"`
}

type Text struct {
	X          float64 `json:"x"`
	Y          float64 `json:"y"`
	Content    string  `json:"content"`
	FontFamily string  `json:"fontFamily"`
	FontSize   float64 `json:"fontSize"`
	FontWeight string  `json:"fontWeight"`
}

type ShapeType string

const (
	ShapeTypeRectangle ShapeType = "rectangle"
	ShapeTypeCircle    ShapeType = "circle"
	ShapeTypePath      ShapeType = "path"
	ShapeTypeText      ShapeType = "text"
)

type Style struct {
	Fill        string  `json:"fill"`
	Stroke      string  `json:"stroke"`
	StrokeWidth float64 `json:"strokeWidth"`
	Opacity     float64 `json:"opacity"`
}

type Shape struct {
	ID            string      `json:"id"`
	Type          ShapeType   `json:"type"`
	Rectangle     *Rectangle  `json:"rectangle,omitempty"`
	Circle        *Circle     `json:"circle,omitempty"`
	Path          *Path       `json:"path,omitempty"`
	Text          *Text       `json:"text,omitempty"`
	Style         Style       `json:"style"`
	CreatedAt     int64       `json:"createdAt"`
	UpdatedAt     int64       `json:"updatedAt"`
	CreatedBy     string      `json:"createdBy"`
	ZIndex        int32       `json:"zIndex"`
	Visible       bool        `json:"visible"`
	Locked        bool        `json:"locked"`
	LockedBy      *string     `json:"lockedBy,omitempty"`
	LockedAt      *int64      `json:"lockedAt,omitempty"`
	LockExpiresAt *int64      `json:"lockExpiresAt,omitempty"`
	ScaleX        float64     `json:"scaleX"`
	ScaleY        float64     `json:"scaleY"`
	Rotation      float64     `json:"rotation"`
	Deleted       bool        `json:"-"`
	DeletedAt     *int64      `json:"-"`
}

type OperationType string

const (
	OpTypeCreate  OperationType = "create"
	OpTypeUpdate  OperationType = "update"
	OpTypeDelete  OperationType = "delete"
	OpTypeMove    OperationType = "move"
	OpTypeScale   OperationType = "scale"
	OpTypeRotate  OperationType = "rotate"
	OpTypeStyle   OperationType = "style"
	OpTypeZIndex  OperationType = "zIndex"
)

type JSONPatchOperation struct {
	Op    string          `json:"op"`
	Path  string          `json:"path"`
	From  string          `json:"from,omitempty"`
	Value json.RawMessage `json:"value,omitempty"`
}

type JSONPatch struct {
	Operations []JSONPatchOperation `json:"operations"`
}

type DeleteOperation struct {
	DeletedAt int64  `json:"deletedAt"`
	RequestID string `json:"requestId"`
}

type CRDTOperation struct {
	ID              string           `json:"id"`
	LamportTimestamp int64           `json:"lamportTimestamp"`
	ClientID        string           `json:"clientId"`
	Type            OperationType    `json:"type"`
	ShapeID         string           `json:"shapeId"`
	Shape           *Shape           `json:"shape,omitempty"`
	Patch           *JSONPatch       `json:"patch,omitempty"`
	Delete          *DeleteOperation `json:"delete,omitempty"`
}

type OperationLogEntry struct {
	ID             string         `json:"id"`
	RoomID         string         `json:"roomId"`
	Timestamp      int64          `json:"timestamp"`
	ClientID       string         `json:"clientId"`
	Operation      CRDTOperation  `json:"operation"`
	StateSnapshot  map[string]Shape `json:"stateSnapshot"`
}

type MessageType string

const (
	MsgTypeJoinRoom        MessageType = "joinRoom"
	MsgTypeLeaveRoom       MessageType = "leaveRoom"
	MsgTypeRoomJoined      MessageType = "roomJoined"
	MsgTypeRoomLeft        MessageType = "roomLeft"
	MsgTypeOperation       MessageType = "operation"
	MsgTypeOperationAck    MessageType = "operationAck"
	MsgTypeSyncRequest     MessageType = "syncRequest"
	MsgTypeSyncResponse    MessageType = "syncResponse"
	MsgTypeBroadcast       MessageType = "broadcast"
	MsgTypeHistoryRequest  MessageType = "historyRequest"
	MsgTypeHistoryResponse MessageType = "historyResponse"
	MsgTypeRollbackRequest MessageType = "rollbackRequest"
	MsgTypeRollbackResponse MessageType = "rollbackResponse"
	MsgTypeLockRequest     MessageType = "lockRequest"
	MsgTypeLockResponse    MessageType = "lockResponse"
	MsgTypeUnlockRequest   MessageType = "unlockRequest"
	MsgTypeUnlockResponse  MessageType = "unlockResponse"
	MsgTypeLockUpdate      MessageType = "lockUpdate"
	MsgTypeError           MessageType = "error"
	MsgTypePing            MessageType = "ping"
	MsgTypePong            MessageType = "pong"
	MsgTypeUserList        MessageType = "userList"
)

type ClientMessage struct {
	Type            MessageType       `json:"type"`
	RequestID       int64             `json:"requestId"`
	JoinRoom        *JoinRoomRequest  `json:"joinRoom,omitempty"`
	LeaveRoom       *LeaveRoomRequest `json:"leaveRoom,omitempty"`
	Operation       *OperationMessage `json:"operation,omitempty"`
	SyncRequest     *SyncRequest      `json:"syncRequest,omitempty"`
	HistoryRequest  *HistoryRequest   `json:"historyRequest,omitempty"`
	RollbackRequest *RollbackRequest  `json:"rollbackRequest,omitempty"`
	LockRequest     *LockRequest      `json:"lockRequest,omitempty"`
	UnlockRequest   *UnlockRequest    `json:"unlockRequest,omitempty"`
	Ping            *Ping             `json:"ping,omitempty"`
}

type ServerMessage struct {
	Type             MessageType        `json:"type"`
	RequestID        int64              `json:"requestId"`
	RoomJoined       *RoomJoinedResponse `json:"roomJoined,omitempty"`
	RoomLeft         *RoomLeftResponse  `json:"roomLeft,omitempty"`
	OperationAck     *OperationAck      `json:"operationAck,omitempty"`
	SyncResponse     *SyncResponse      `json:"syncResponse,omitempty"`
	Broadcast        *BroadcastMessage  `json:"broadcast,omitempty"`
	HistoryResponse  *HistoryResponse   `json:"historyResponse,omitempty"`
	RollbackResponse *RollbackResponse  `json:"rollbackResponse,omitempty"`
	LockResponse     *LockResponse      `json:"lockResponse,omitempty"`
	UnlockResponse   *UnlockResponse    `json:"unlockResponse,omitempty"`
	LockUpdate       *LockUpdate        `json:"lockUpdate,omitempty"`
	Error            *ErrorResponse     `json:"error,omitempty"`
	Pong             *Pong              `json:"pong,omitempty"`
	UserList         *UserList          `json:"userList,omitempty"`
}

type JoinRoomRequest struct {
	RoomID    string `json:"roomId"`
	ClientID  string `json:"clientId"`
	UserName  string `json:"userName"`
	AuthToken string `json:"authToken,omitempty"`
}

type LeaveRoomRequest struct {
	RoomID   string `json:"roomId"`
	ClientID string `json:"clientId"`
}

type RoomJoinedResponse struct {
	RoomID          string     `json:"roomId"`
	ClientID        string     `json:"clientId"`
	UserCount       int32      `json:"userCount"`
	Users           []UserInfo `json:"users"`
	ServerTimestamp int64      `json:"serverTimestamp"`
}

type RoomLeftResponse struct {
	RoomID   string `json:"roomId"`
	ClientID string `json:"clientId"`
}

type OperationMessage struct {
	RoomID    string        `json:"roomId"`
	Operation CRDTOperation `json:"operation"`
}

type OperationAck struct {
	OperationID     string      `json:"operationId"`
	DedupToken      string      `json:"dedupToken"`
	RequestID       int64       `json:"requestId"`
	Success         bool        `json:"success"`
	ServerTimestamp int64       `json:"serverTimestamp"`
	ServerClock     int64       `json:"serverClock"`
	ServerVectorClock VectorClock `json:"serverVectorClock"`
	ErrorMessage    string      `json:"errorMessage,omitempty"`
}

type SyncRequest struct {
	RoomID        string `json:"roomId"`
	FromTimestamp int64  `json:"fromTimestamp"`
	MaxOperations int32  `json:"maxOperations"`
}

type SyncResponse struct {
	RoomID          string            `json:"roomId"`
	Operations      []CRDTOperation   `json:"operations"`
	LatestTimestamp int64             `json:"latestTimestamp"`
	HasMore         bool              `json:"hasMore"`
	CurrentState    map[string]Shape  `json:"currentState"`
}

type BroadcastMessage struct {
	RoomID          string        `json:"roomId"`
	FromClientID    string        `json:"fromClientId"`
	Operation       CRDTOperation `json:"operation"`
	ServerTimestamp int64         `json:"serverTimestamp"`
}

type HistoryRequest struct {
	RoomID         string `json:"roomId"`
	StartTimestamp int64  `json:"startTimestamp"`
	EndTimestamp   int64  `json:"endTimestamp"`
	PageSize       int32  `json:"pageSize"`
	Page           int32  `json:"page"`
}

type HistoryResponse struct {
	RoomID     string              `json:"roomId"`
	Entries    []OperationLogEntry `json:"entries"`
	TotalCount int32               `json:"totalCount"`
	Page       int32               `json:"page"`
	PageSize   int32               `json:"pageSize"`
}

type RollbackRequest struct {
	RoomID          string `json:"roomId"`
	TargetTimestamp int64  `json:"targetTimestamp"`
}

type RollbackResponse struct {
	RoomID           string            `json:"roomId"`
	TargetTimestamp  int64             `json:"targetTimestamp"`
	Success          bool              `json:"success"`
	RolledBackState  map[string]Shape  `json:"rolledBackState"`
	ErrorMessage     string            `json:"errorMessage,omitempty"`
}

type ErrorResponse struct {
	Code    int32  `json:"code"`
	Message string `json:"message"`
	Details string `json:"details,omitempty"`
}

type Ping struct {
	Timestamp int64 `json:"timestamp"`
}

type Pong struct {
	ClientTimestamp int64 `json:"clientTimestamp"`
	ServerTimestamp int64 `json:"serverTimestamp"`
}

type UserInfo struct {
	ClientID  string `json:"clientId"`
	UserName  string `json:"userName"`
	JoinedAt  int64  `json:"joinedAt"`
	Color     string `json:"color"`
	IsAdmin   bool   `json:"isAdmin"`
}

type LockRequest struct {
	RoomID   string `json:"roomId"`
	ShapeID  string `json:"shapeId"`
	Duration *int64 `json:"duration,omitempty"`
}

type LockResponse struct {
	RoomID        string `json:"roomId"`
	ShapeID       string `json:"shapeId"`
	Success       bool   `json:"success"`
	LockedBy      string `json:"lockedBy,omitempty"`
	LockedAt      int64  `json:"lockedAt,omitempty"`
	LockExpiresAt int64  `json:"lockExpiresAt,omitempty"`
	ErrorMessage  string `json:"errorMessage,omitempty"`
}

type UnlockRequest struct {
	RoomID  string `json:"roomId"`
	ShapeID string `json:"shapeId"`
	Force   bool   `json:"force,omitempty"`
}

type UnlockResponse struct {
	RoomID       string `json:"roomId"`
	ShapeID      string `json:"shapeId"`
	Success      bool   `json:"success"`
	ErrorMessage string `json:"errorMessage,omitempty"`
}

type LockUpdate struct {
	RoomID        string `json:"roomId"`
	ShapeID       string `json:"shapeId"`
	Locked        bool   `json:"locked"`
	LockedBy      string `json:"lockedBy,omitempty"`
	LockedAt      int64  `json:"lockedAt,omitempty"`
	LockExpiresAt int64  `json:"lockExpiresAt,omitempty"`
}

const (
	DefaultLockDuration int64 = 30 * 60 * 1000 // 30分钟默认锁时长
	MaxLockDuration     int64 = 24 * 60 * 60 * 1000 // 最长24小时
)

type UserList struct {
	RoomID string     `json:"roomId"`
	Users  []UserInfo `json:"users"`
}

func NowUnixMilli() int64 {
	return time.Now().UnixMilli()
}
