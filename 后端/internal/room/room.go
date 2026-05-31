package room

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"time"

	"github.com/collab-draw/backend/internal/crdt"
	"github.com/collab-draw/backend/internal/storage"
	"github.com/collab-draw/backend/internal/types"
)

const (
	MaxUsersPerRoom     = 20
	SnapshotInterval    = 100
	LockCheckInterval   = 10 * time.Second
)

type ClientSession struct {
	ClientID   string
	UserName   string
	Color      string
	JoinedAt   int64
	IsAdmin    bool
	SendChan   chan types.ServerMessage
}

type Room struct {
	mu           sync.RWMutex
	roomID       string
	clients      map[string]*ClientSession
	doc          *crdt.CRDTDocument
	storage      *storage.PostgresStorage
	opCount      int64
	maxUsers     int32
	done         chan struct{}
	adminClient  string
}

func NewRoom(roomID string, store *storage.PostgresStorage) *Room {
	r := &Room{
		roomID:      roomID,
		clients:     make(map[string]*ClientSession),
		doc:         crdt.NewCRDTDocument("server"),
		storage:     store,
		maxUsers:    MaxUsersPerRoom,
		done:        make(chan struct{}),
		adminClient: "",
	}

	go r.lockExpiryChecker()

	return r
}

func (r *Room) ID() string {
	return r.roomID
}

func (r *Room) Join(ctx context.Context, clientID, userName string, sendChan chan types.ServerMessage) (*types.RoomJoinedResponse, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if len(r.clients) >= int(r.maxUsers) {
		return nil, fmt.Errorf("room is full (max %d users)", r.maxUsers)
	}

	if _, exists := r.clients[clientID]; exists {
		return nil, fmt.Errorf("client %s already in room", clientID)
	}

	color := generateColor(clientID)
	isAdmin := len(r.clients) == 0
	if isAdmin {
		r.adminClient = clientID
	}

	session := &ClientSession{
		ClientID: clientID,
		UserName: userName,
		Color:    color,
		JoinedAt: types.NowUnixMilli(),
		IsAdmin:  isAdmin,
		SendChan: sendChan,
	}

	r.clients[clientID] = session

	users := make([]types.UserInfo, 0, len(r.clients))
	for _, c := range r.clients {
		users = append(users, types.UserInfo{
			ClientID: c.ClientID,
			UserName: c.UserName,
			JoinedAt: c.JoinedAt,
			Color:    c.Color,
			IsAdmin:  c.IsAdmin,
		})
	}

	resp := &types.RoomJoinedResponse{
		RoomID:          r.roomID,
		ClientID:        clientID,
		UserCount:       int32(len(r.clients)),
		Users:           users,
		ServerTimestamp: types.NowUnixMilli(),
	}

	r.broadcastUserListLocked(clientID)

	return resp, nil
}

func (r *Room) Leave(clientID string) (*types.RoomLeftResponse, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if _, exists := r.clients[clientID]; !exists {
		return nil, fmt.Errorf("client %s not in room", clientID)
	}

	isAdmin := r.clients[clientID].IsAdmin

	r.releaseClientLocksLocked(clientID)

	delete(r.clients, clientID)

	if isAdmin && len(r.clients) > 0 {
		var earliestClient *ClientSession
		for _, c := range r.clients {
			if earliestClient == nil || c.JoinedAt < earliestClient.JoinedAt {
				earliestClient = c
			}
		}
		if earliestClient != nil {
			earliestClient.IsAdmin = true
			r.adminClient = earliestClient.ClientID
		}
	}

	r.broadcastUserListLocked("")

	return &types.RoomLeftResponse{
		RoomID:   r.roomID,
		ClientID: clientID,
	}, nil
}

func (r *Room) HandleOperation(ctx context.Context, op *types.CRDTOperation, fromClientID string) (*types.OperationAck, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if _, exists := r.clients[fromClientID]; !exists {
		return nil, fmt.Errorf("client %s not in room", fromClientID)
	}

	if err := r.doc.ApplyOperation(op, true); err != nil {
		return &types.OperationAck{
			OperationID:     op.ID,
			DedupToken:      op.DedupToken,
			RequestID:       0,
			Success:         false,
			ServerTimestamp: types.NowUnixMilli(),
			ServerClock:     r.doc.GetLamportTimestamp(),
			ServerVectorClock: r.doc.GetVectorClock(),
			ErrorMessage:    err.Error(),
		}, err
	}

	state := r.doc.GetShapesMap()
	if err := r.storage.SaveOperation(ctx, r.roomID, op, state); err != nil {
		fmt.Printf("ERROR: Failed to save operation: %v\n", err)
	}

	r.opCount++
	if r.opCount%SnapshotInterval == 0 {
		go func() {
			if err := r.storage.SaveSnapshot(context.Background(), r.roomID, op.LamportTimestamp, state); err != nil {
				fmt.Printf("ERROR: Failed to save snapshot: %v\n", err)
			}
		}()
	}

	ack := &types.OperationAck{
		OperationID:     op.ID,
		DedupToken:      op.DedupToken,
		RequestID:       0,
		Success:         true,
		ServerTimestamp: types.NowUnixMilli(),
		ServerClock:     r.doc.GetLamportTimestamp(),
		ServerVectorClock: r.doc.GetVectorClock(),
	}

	broadcast := &types.ServerMessage{
		Type:      types.MsgTypeBroadcast,
		RequestID: 0,
		Broadcast: &types.BroadcastMessage{
			RoomID:          r.roomID,
			FromClientID:    fromClientID,
			Operation:       *op,
			ServerTimestamp: types.NowUnixMilli(),
		},
	}
	r.broadcastLocked(broadcast, fromClientID)

	return ack, nil
}

func (r *Room) Sync(ctx context.Context, fromTimestamp int64, maxOps int32) (*types.SyncResponse, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	ops := r.doc.GetOperationsSince(fromTimestamp)
	if maxOps > 0 && int32(len(ops)) > maxOps {
		ops = ops[:maxOps]
	}

	return &types.SyncResponse{
		RoomID:          r.roomID,
		Operations:      ops,
		LatestTimestamp: r.doc.GetLamportTimestamp(),
		HasMore:         false,
		CurrentState:    r.doc.GetShapesMap(),
	}, nil
}

func (r *Room) GetHistory(ctx context.Context, req *types.HistoryRequest) (*types.HistoryResponse, error) {
	if req.EndTimestamp == 0 {
		req.EndTimestamp = types.NowUnixMilli()
	}
	if req.PageSize <= 0 {
		req.PageSize = 50
	}
	if req.Page <= 0 {
		req.Page = 1
	}

	entries, total, err := r.storage.GetHistory(ctx, r.roomID, req.StartTimestamp, req.EndTimestamp, req.Page, req.PageSize)
	if err != nil {
		return nil, err
	}

	return &types.HistoryResponse{
		RoomID:     r.roomID,
		Entries:    entries,
		TotalCount: total,
		Page:       req.Page,
		PageSize:   req.PageSize,
	}, nil
}

func (r *Room) Rollback(ctx context.Context, req *types.RollbackRequest) (*types.RollbackResponse, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	state, err := r.storage.RollbackToTimestamp(ctx, r.roomID, req.TargetTimestamp)
	if err != nil {
		return &types.RollbackResponse{
			RoomID:          r.roomID,
			TargetTimestamp: req.TargetTimestamp,
			Success:         false,
			RolledBackState: nil,
			ErrorMessage:    err.Error(),
		}, err
	}

	if err := r.doc.RollbackTo(req.TargetTimestamp); err != nil {
		return &types.RollbackResponse{
			RoomID:          r.roomID,
			TargetTimestamp: req.TargetTimestamp,
			Success:         false,
			RolledBackState: nil,
			ErrorMessage:    err.Error(),
		}, err
	}

	rollbackOp := &types.ServerMessage{
		Type:      types.MsgTypeRollbackResponse,
		RequestID: 0,
		RollbackResponse: &types.RollbackResponse{
			RoomID:          r.roomID,
			TargetTimestamp: req.TargetTimestamp,
			Success:         true,
			RolledBackState: state,
		},
	}
	r.broadcastLocked(rollbackOp, "")

	return &types.RollbackResponse{
		RoomID:          r.roomID,
		TargetTimestamp: req.TargetTimestamp,
		Success:         true,
		RolledBackState: state,
	}, nil
}

func (r *Room) SendTo(clientID string, msg types.ServerMessage) error {
	r.mu.RLock()
	session, exists := r.clients[clientID]
	r.mu.RUnlock()

	if !exists {
		return fmt.Errorf("client %s not found", clientID)
	}

	select {
	case session.SendChan <- msg:
		return nil
	case <-time.After(5 * time.Second):
		return fmt.Errorf("send timeout for client %s", clientID)
	}
}

func (r *Room) broadcastLocked(msg *types.ServerMessage, excludeClientID string) {
	for clientID, session := range r.clients {
		if clientID == excludeClientID {
			continue
		}
		select {
		case session.SendChan <- *msg:
		default:
			fmt.Printf("WARN: channel full for client %s, dropping message\n", clientID)
		}
	}
}

func (r *Room) broadcastUserListLocked(excludeClientID string) {
	users := make([]types.UserInfo, 0, len(r.clients))
	for _, c := range r.clients {
		users = append(users, types.UserInfo{
			ClientID: c.ClientID,
			UserName: c.UserName,
			JoinedAt: c.JoinedAt,
			Color:    c.Color,
		})
	}

	msg := &types.ServerMessage{
		Type:      types.MsgTypeUserList,
		RequestID: 0,
		UserList: &types.UserList{
			RoomID: r.roomID,
			Users:  users,
		},
	}

	r.broadcastLocked(msg, excludeClientID)
}

func (r *Room) UserCount() int32 {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return int32(len(r.clients))
}

func (r *Room) GetUsers() []types.UserInfo {
	r.mu.RLock()
	defer r.mu.RUnlock()

	users := make([]types.UserInfo, 0, len(r.clients))
	for _, c := range r.clients {
		users = append(users, types.UserInfo{
			ClientID: c.ClientID,
			UserName: c.UserName,
			JoinedAt: c.JoinedAt,
			Color:    c.Color,
		})
	}
	return users
}

func (r *Room) LoadStateFromStorage(ctx context.Context) error {
	latestTS, err := r.storage.GetLatestTimestamp(ctx, r.roomID)
	if err != nil {
		return fmt.Errorf("get latest timestamp: %w", err)
	}

	if latestTS == 0 {
		return nil
	}

	state, err := r.storage.GetStateAtTimestamp(ctx, r.roomID, latestTS)
	if err != nil {
		return fmt.Errorf("get state at timestamp: %w", err)
	}

	for _, shape := range state {
		shapeCopy := shape
		op := &types.CRDTOperation{
			ID:               fmt.Sprintf("load_%s", shape.ID),
			LamportTimestamp: shape.UpdatedAt,
			ClientID:         shape.CreatedBy,
			Type:             types.OpTypeCreate,
			ShapeID:          shape.ID,
			Shape:            &shapeCopy,
		}
		if err := r.doc.ApplyOperation(op, true); err != nil {
			fmt.Printf("WARN: failed to load shape %s: %v\n", shape.ID, err)
		}
	}

	return nil
}

func (r *Room) Close() {
	close(r.done)
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, session := range r.clients {
		close(session.SendChan)
	}
	r.clients = make(map[string]*ClientSession)
}

func (r *Room) HandleLockRequest(ctx context.Context, req *types.LockRequest, fromClientID string) (*types.LockResponse, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	session, exists := r.clients[fromClientID]
	if !exists {
		return &types.LockResponse{
			RoomID:       req.RoomID,
			ShapeID:      req.ShapeID,
			Success:      false,
			ErrorMessage: "client not in room",
		}, fmt.Errorf("client %s not in room", fromClientID)
	}

	if !session.IsAdmin {
		return &types.LockResponse{
			RoomID:       req.RoomID,
			ShapeID:      req.ShapeID,
			Success:      false,
			ErrorMessage: "only admins can lock shapes",
		}, fmt.Errorf("client %s is not admin", fromClientID)
	}

	duration := types.DefaultLockDuration
	if req.Duration != nil {
		if *req.Duration > 0 && *req.Duration <= types.MaxLockDuration {
			duration = *req.Duration
		} else if *req.Duration > types.MaxLockDuration {
			duration = types.MaxLockDuration
		}
	}

	shape, err := r.doc.LockShape(req.ShapeID, fromClientID, duration)
	if err != nil {
		return &types.LockResponse{
			RoomID:       req.RoomID,
			ShapeID:      req.ShapeID,
			Success:      false,
			ErrorMessage: err.Error(),
		}, err
	}

	state := r.doc.GetShapesMap()
	go func() {
		if err := r.storage.SaveState(ctx, r.roomID, shape.UpdatedAt, state); err != nil {
			fmt.Printf("ERROR: Failed to save state after lock: %v\n", err)
		}
	}()

	resp := &types.LockResponse{
		RoomID:        req.RoomID,
		ShapeID:       req.ShapeID,
		Success:       true,
		LockedBy:      *shape.LockedBy,
		LockedAt:      *shape.LockedAt,
		LockExpiresAt: *shape.LockExpiresAt,
	}

	broadcast := &types.ServerMessage{
		Type:      types.MsgTypeLockUpdate,
		RequestID: 0,
		LockUpdate: &types.LockUpdate{
			RoomID:        req.RoomID,
			ShapeID:       req.ShapeID,
			Locked:        true,
			LockedBy:      *shape.LockedBy,
			LockedAt:      *shape.LockedAt,
			LockExpiresAt: *shape.LockExpiresAt,
		},
	}
	r.broadcastLocked(broadcast, "")

	return resp, nil
}

func (r *Room) HandleUnlockRequest(ctx context.Context, req *types.UnlockRequest, fromClientID string) (*types.UnlockResponse, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	session, exists := r.clients[fromClientID]
	if !exists {
		return &types.UnlockResponse{
			RoomID:       req.RoomID,
			ShapeID:      req.ShapeID,
			Success:      false,
			ErrorMessage: "client not in room",
		}, fmt.Errorf("client %s not in room", fromClientID)
	}

	if !session.IsAdmin && !req.Force {
		return &types.UnlockResponse{
			RoomID:       req.RoomID,
			ShapeID:      req.ShapeID,
			Success:      false,
			ErrorMessage: "only admins can unlock shapes",
		}, fmt.Errorf("client %s is not admin", fromClientID)
	}

	err := r.doc.UnlockShape(req.ShapeID, fromClientID, session.IsAdmin, req.Force)
	if err != nil {
		return &types.UnlockResponse{
			RoomID:       req.RoomID,
			ShapeID:      req.ShapeID,
			Success:      false,
			ErrorMessage: err.Error(),
		}, err
	}

	now := types.NowUnixMilli()
	state := r.doc.GetShapesMap()
	go func() {
		if err := r.storage.SaveState(ctx, r.roomID, now, state); err != nil {
			fmt.Printf("ERROR: Failed to save state after unlock: %v\n", err)
		}
	}()

	broadcast := &types.ServerMessage{
		Type:      types.MsgTypeLockUpdate,
		RequestID: 0,
		LockUpdate: &types.LockUpdate{
			RoomID:  req.RoomID,
			ShapeID: req.ShapeID,
			Locked:  false,
		},
	}
	r.broadcastLocked(broadcast, "")

	return &types.UnlockResponse{
		RoomID:  req.RoomID,
		ShapeID: req.ShapeID,
		Success: true,
	}, nil
}

func (r *Room) lockExpiryChecker() {
	ticker := time.NewTicker(LockCheckInterval)
	defer ticker.Stop()

	for {
		select {
		case <-r.done:
			return
		case <-ticker.C:
			expired := r.doc.CheckLockExpirations()
			if len(expired) > 0 {
				r.mu.Lock()
				for _, lu := range expired {
					lu.RoomID = r.roomID
					msg := &types.ServerMessage{
						Type:       types.MsgTypeLockUpdate,
						RequestID:  0,
						LockUpdate: lu,
					}
					r.broadcastLocked(msg, "")
				}
				r.mu.Unlock()

				now := types.NowUnixMilli()
				r.mu.RLock()
				state := r.doc.GetShapesMap()
				r.mu.RUnlock()

				go func() {
					if err := r.storage.SaveState(context.Background(), r.roomID, now, state); err != nil {
						fmt.Printf("ERROR: Failed to save state after lock expiry: %v\n", err)
					}
				}()
			}
		}
	}
}

func (r *Room) releaseClientLocksLocked(clientID string) {
	shapes := r.doc.GetAllShapes()
	now := types.NowUnixMilli()
	var updates []*types.LockUpdate

	for _, shape := range shapes {
		if shape.Locked && shape.LockedBy != nil && *shape.LockedBy == clientID {
			err := r.doc.UnlockShape(shape.ID, clientID, true, true)
			if err == nil {
				updates = append(updates, &types.LockUpdate{
					RoomID:  r.roomID,
					ShapeID: shape.ID,
					Locked:  false,
				})
			}
		}
	}

	for _, lu := range updates {
		msg := &types.ServerMessage{
			Type:       types.MsgTypeLockUpdate,
			RequestID:  0,
			LockUpdate: lu,
		}
		r.broadcastLocked(msg, "")
	}

	if len(updates) > 0 {
		state := r.doc.GetShapesMap()
		go func() {
			if err := r.storage.SaveState(context.Background(), r.roomID, now, state); err != nil {
				fmt.Printf("ERROR: Failed to save state after client leave unlock: %v\n", err)
			}
		}()
	}
}

func generateColor(clientID string) string {
	colors := []string{
		"#FF6B6B", "#4ECDC4", "#45B7D1", "#96CEB4", "#FFEAA7",
		"#DDA0DD", "#98D8C8", "#F7DC6F", "#BB8FCE", "#85C1E9",
		"#F8B500", "#FF6F61", "#6B5B95", "#88B04B", "#F7CAC9",
		"#92A8D1", "#955251", "#B565A7", "#009B77", "#DD4124",
	}

	sum := 0
	for _, c := range clientID {
		sum += int(c)
	}
	return colors[sum%len(colors)]
}

func EncodeMessage(msg interface{}) ([]byte, error) {
	return json.Marshal(msg)
}

func DecodeMessage(data []byte, msg *types.ClientMessage) error {
	return json.Unmarshal(data, msg)
}
