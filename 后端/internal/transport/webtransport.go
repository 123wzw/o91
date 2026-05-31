package transport

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/collab-draw/backend/internal/room"
	"github.com/collab-draw/backend/internal/storage"
	"github.com/collab-draw/backend/internal/types"
	"github.com/quic-go/quic-go"
	"github.com/quic-go/quic-go/http3"
	"github.com/quic-go/webtransport-go"
)

const (
	WriteTimeout = 10 * time.Second
	ReadTimeout  = 30 * time.Second
	MaxMessageSize = 1024 * 1024
)

type Server struct {
	mu           sync.RWMutex
	rooms        map[string]*room.Room
	storage      *storage.PostgresStorage
	wtServer     *webtransport.Server
	httpServer   *http3.Server
	tlsConfig    *tls.Config
	addr         string
	certFile     string
	keyFile      string
}

func NewServer(addr, certFile, keyFile string, store *storage.PostgresStorage) (*Server, error) {
	tlsConfig, err := generateTLSConfig(certFile, keyFile)
	if err != nil {
		return nil, fmt.Errorf("generate TLS config: %w", err)
	}

	s := &Server{
		rooms:    make(map[string]*room.Room),
		storage:  store,
		addr:     addr,
		certFile: certFile,
		keyFile:  keyFile,
		tlsConfig: tlsConfig,
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/webtransport", s.handleWebTransport)
	mux.HandleFunc("/health", s.handleHealth)

	s.wtServer = &webtransport.Server{
		H3: http3.Server{
			Addr:      addr,
			TLSConfig: tlsConfig,
			Handler:   mux,
			QUICConfig: &quic.Config{
				KeepAlivePeriod: 15 * time.Second,
				MaxIdleTimeout:  60 * time.Second,
			},
		},
		CheckOrigin: func(r *http.Request) bool {
			return true
		},
	}

	return s, nil
}

func generateTLSConfig(certFile, keyFile string) (*tls.Config, error) {
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		return nil, fmt.Errorf("load keypair: %w", err)
	}

	return &tls.Config{
		Certificates: []tls.Certificate{cert},
		NextProtos:   []string{"h3", "http/1.1"},
		MinVersion:   tls.VersionTLS13,
	}, nil
}

func (s *Server) Start(ctx context.Context) error {
	log.Printf("Starting WebTransport server on %s", s.addr)
	return s.wtServer.ListenAndServe()
}

func (s *Server) Close() error {
	return s.wtServer.Close()
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
}

func (s *Server) handleWebTransport(w http.ResponseWriter, r *http.Request) {
	session, err := s.wtServer.Upgrade(w, r)
	if err != nil {
		log.Printf("Upgrade error: %v", err)
		http.Error(w, "upgrade failed", http.StatusBadRequest)
		return
	}
	defer session.CloseWithError(0, "closing")

	clientID := r.URL.Query().Get("clientId")
	if clientID == "" {
		clientID = generateClientID()
	}

	log.Printf("Client %s connected", clientID)

	sessionCtx := &ClientSession{
		session:            session,
		clientID:           clientID,
		server:             s,
		sendChan:           make(chan types.ServerMessage, 100),
		done:               make(chan struct{}),
		pendingOps:         make(map[string]*PendingOperation),
		opTimeout:          10 * time.Second,
		maxRetries:         3,
	}

	go sessionCtx.handleSend()
	go sessionCtx.handleOpTimeouts()
	sessionCtx.handleReceive(r.Context())
}

type PendingOperation struct {
	op        *types.CRDTOperation
	requestID int64
	sentAt    time.Time
	retries   int
	ackChan   chan *types.OperationAck
}

type ClientSession struct {
	session            *webtransport.Session
	clientID           string
	userName           string
	roomID             string
	server             *Server
	sendChan           chan types.ServerMessage
	done               chan struct{}
	streamMu           sync.Mutex
	pendingOps         map[string]*PendingOperation
	pendingOpsMu       sync.Mutex
	opTimeout          time.Duration
	maxRetries         int
}

func (c *ClientSession) handleReceive(ctx context.Context) {
	defer close(c.done)

	for {
		select {
		case <-ctx.Done():
			return
		default:
		}

		stream, err := c.session.AcceptStream(ctx)
		if err != nil {
			log.Printf("Accept stream error for client %s: %v", c.clientID, err)
			return
		}

		go c.handleStream(ctx, stream)
	}
}

func (c *ClientSession) handleStream(ctx context.Context, stream webtransport.Stream) {
	defer stream.Close()

	buf := make([]byte, MaxMessageSize)
	n, err := stream.Read(buf)
	if err != nil {
		log.Printf("Read error: %v", err)
		return
	}

	if n >= MaxMessageSize {
		log.Printf("Message too large from client %s", c.clientID)
		return
	}

	var msg types.ClientMessage
	if err := json.Unmarshal(buf[:n], &msg); err != nil {
		log.Printf("Unmarshal error from client %s: %v", c.clientID, err)
		c.sendError(msg.RequestID, 400, "invalid message format")
		return
	}

	c.server.handleMessage(ctx, c, &msg)
}

func (c *ClientSession) handleSend() {
	for msg := range c.sendChan {
		data, err := json.Marshal(msg)
		if err != nil {
			log.Printf("Marshal error: %v", err)
			continue
		}

		stream, err := c.session.OpenStream()
		if err != nil {
			log.Printf("Open stream error: %v", err)
			return
		}

		stream.SetWriteDeadline(time.Now().Add(WriteTimeout))
		if _, err := stream.Write(data); err != nil {
			log.Printf("Write error: %v", err)
		}
		stream.Close()
	}
}

func (c *ClientSession) handleOpTimeouts() {
	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-c.done:
			return
		case <-ticker.C:
			c.checkOpTimeouts()
		}
	}
}

func (c *ClientSession) checkOpTimeouts() {
	now := time.Now()

	c.pendingOpsMu.Lock()
	defer c.pendingOpsMu.Unlock()

	for opID, pending := range c.pendingOps {
		if now.Sub(pending.sentAt) > c.opTimeout {
			if pending.retries >= c.maxRetries {
				log.Printf("Operation %s timed out after %d retries", opID, pending.retries)
				if pending.ackChan != nil {
					close(pending.ackChan)
				}
				delete(c.pendingOps, opID)
			} else {
				pending.retries++
				pending.sentAt = now
				log.Printf("Retrying operation %s (attempt %d)", opID, pending.retries)
				c.sendOperation(pending.op, pending.requestID)
			}
		}
	}
}

func (c *ClientSession) sendOperation(op *types.CRDTOperation, requestID int64) {
	msg := types.ServerMessage{
		Type:      types.MsgTypeOperation,
		RequestID: requestID,
		Operation: &types.OperationMessage{
			RoomID:    c.roomID,
			Operation: *op,
		},
	}

	data, err := json.Marshal(msg)
	if err != nil {
		log.Printf("Marshal retry operation error: %v", err)
		return
	}

	stream, err := c.session.OpenStream()
	if err != nil {
		log.Printf("Open retry stream error: %v", err)
		return
	}
	defer stream.Close()

	stream.SetWriteDeadline(time.Now().Add(WriteTimeout))
	if _, err := stream.Write(data); err != nil {
		log.Printf("Retry write error: %v", err)
	}
}

func (c *ClientSession) send(msg types.ServerMessage) {
	select {
	case c.sendChan <- msg:
	case <-time.After(5 * time.Second):
		log.Printf("Send timeout for client %s", c.clientID)
	}
}

func (c *ClientSession) sendError(requestID int64, code int32, message string) {
	c.send(types.ServerMessage{
		Type:      types.MsgTypeError,
		RequestID: requestID,
		Error: &types.ErrorResponse{
			Code:    code,
			Message: message,
		},
	})
}

func (s *Server) handleMessage(ctx context.Context, session *ClientSession, msg *types.ClientMessage) {
	switch msg.Type {
	case types.MsgTypeJoinRoom:
		s.handleJoinRoom(ctx, session, msg)
	case types.MsgTypeLeaveRoom:
		s.handleLeaveRoom(ctx, session, msg)
	case types.MsgTypeOperation:
		s.handleOperation(ctx, session, msg)
	case types.MsgTypeSyncRequest:
		s.handleSync(ctx, session, msg)
	case types.MsgTypeHistoryRequest:
		s.handleHistory(ctx, session, msg)
	case types.MsgTypeRollbackRequest:
		s.handleRollback(ctx, session, msg)
	case types.MsgTypeLockRequest:
		s.handleLockRequest(ctx, session, msg)
	case types.MsgTypeUnlockRequest:
		s.handleUnlockRequest(ctx, session, msg)
	case types.MsgTypePing:
		s.handlePing(session, msg)
	default:
		session.sendError(msg.RequestID, 400, fmt.Sprintf("unknown message type: %s", msg.Type))
	}
}

func (s *Server) handleJoinRoom(ctx context.Context, session *ClientSession, msg *types.ClientMessage) {
	if msg.JoinRoom == nil {
		session.sendError(msg.RequestID, 400, "missing joinRoom payload")
		return
	}

	req := msg.JoinRoom
	if req.RoomID == "" {
		session.sendError(msg.RequestID, 400, "roomId is required")
		return
	}
	if req.UserName == "" {
		session.sendError(msg.RequestID, 400, "userName is required")
	}

	session.roomID = req.RoomID
	session.userName = req.UserName

	r := s.getOrCreateRoom(req.RoomID)

	resp, err := r.Join(ctx, session.clientID, req.UserName, session.sendChan)
	if err != nil {
		session.sendError(msg.RequestID, 400, err.Error())
		return
	}

	log.Printf("Client %s (%s) joined room %s", session.clientID, req.UserName, req.RoomID)

	session.send(types.ServerMessage{
		Type:       types.MsgTypeRoomJoined,
		RequestID:  msg.RequestID,
		RoomJoined: resp,
	})

	syncResp, err := r.Sync(ctx, 0, 1000)
	if err != nil {
		log.Printf("Sync error: %v", err)
	} else {
		session.send(types.ServerMessage{
			Type:         types.MsgTypeSyncResponse,
			RequestID:    0,
			SyncResponse: syncResp,
		})
	}
}

func (s *Server) handleLeaveRoom(ctx context.Context, session *ClientSession, msg *types.ClientMessage) {
	if session.roomID == "" {
		session.sendError(msg.RequestID, 400, "not in any room")
		return
	}

	r := s.getRoom(session.roomID)
	if r == nil {
		session.sendError(msg.RequestID, 404, "room not found")
		return
	}

	resp, err := r.Leave(session.clientID)
	if err != nil {
		session.sendError(msg.RequestID, 400, err.Error())
		return
	}

	log.Printf("Client %s left room %s", session.clientID, session.roomID)

	session.send(types.ServerMessage{
		Type:       types.MsgTypeRoomLeft,
		RequestID:  msg.RequestID,
		RoomLeft:   resp,
	})

	session.roomID = ""
	session.userName = ""

	session.pendingOpsMu.Lock()
	for _, pending := range session.pendingOps {
		if pending.ackChan != nil {
			close(pending.ackChan)
		}
	}
	session.pendingOps = make(map[string]*PendingOperation)
	session.pendingOpsMu.Unlock()

	s.cleanupRoomIfEmpty(r)
}

func (s *Server) handleOperation(ctx context.Context, session *ClientSession, msg *types.ClientMessage) {
	if session.roomID == "" {
		session.sendError(msg.RequestID, 400, "not in any room")
		return
	}
	if msg.Operation == nil {
		session.sendError(msg.RequestID, 400, "missing operation payload")
		return
	}

	r := s.getRoom(session.roomID)
	if r == nil {
		session.sendError(msg.RequestID, 404, "room not found")
		return
	}

	ack, err := r.HandleOperation(ctx, &msg.Operation.Operation, session.clientID)
	if err != nil {
		log.Printf("Handle operation error: %v", err)
	}

	if ack != nil {
		ack.RequestID = msg.RequestID

		session.pendingOpsMu.Lock()
		if pending, exists := session.pendingOps[ack.OperationID]; exists {
			if pending.ackChan != nil {
				select {
				case pending.ackChan <- ack:
				default:
				}
				close(pending.ackChan)
			}
			delete(session.pendingOps, ack.OperationID)
		}
		session.pendingOpsMu.Unlock()
	}

	session.send(types.ServerMessage{
		Type:         types.MsgTypeOperationAck,
		RequestID:    msg.RequestID,
		OperationAck: ack,
	})
}

func (s *Server) handleSync(ctx context.Context, session *ClientSession, msg *types.ClientMessage) {
	if session.roomID == "" {
		session.sendError(msg.RequestID, 400, "not in any room")
		return
	}
	if msg.SyncRequest == nil {
		session.sendError(msg.RequestID, 400, "missing syncRequest payload")
		return
	}

	r := s.getRoom(session.roomID)
	if r == nil {
		session.sendError(msg.RequestID, 404, "room not found")
		return
	}

	resp, err := r.Sync(ctx, msg.SyncRequest.FromTimestamp, msg.SyncRequest.MaxOperations)
	if err != nil {
		session.sendError(msg.RequestID, 500, err.Error())
		return
	}

	session.send(types.ServerMessage{
		Type:         types.MsgTypeSyncResponse,
		RequestID:    msg.RequestID,
		SyncResponse: resp,
	})
}

func (s *Server) handleHistory(ctx context.Context, session *ClientSession, msg *types.ClientMessage) {
	if session.roomID == "" {
		session.sendError(msg.RequestID, 400, "not in any room")
		return
	}
	if msg.HistoryRequest == nil {
		session.sendError(msg.RequestID, 400, "missing historyRequest payload")
		return
	}

	r := s.getRoom(session.roomID)
	if r == nil {
		session.sendError(msg.RequestID, 404, "room not found")
		return
	}

	resp, err := r.GetHistory(ctx, msg.HistoryRequest)
	if err != nil {
		session.sendError(msg.RequestID, 500, err.Error())
		return
	}

	session.send(types.ServerMessage{
		Type:            types.MsgTypeHistoryResponse,
		RequestID:       msg.RequestID,
		HistoryResponse: resp,
	})
}

func (s *Server) handleRollback(ctx context.Context, session *ClientSession, msg *types.ClientMessage) {
	if session.roomID == "" {
		session.sendError(msg.RequestID, 400, "not in any room")
		return
	}
	if msg.RollbackRequest == nil {
		session.sendError(msg.RequestID, 400, "missing rollbackRequest payload")
		return
	}

	r := s.getRoom(session.roomID)
	if r == nil {
		session.sendError(msg.RequestID, 404, "room not found")
		return
	}

	resp, err := r.Rollback(ctx, msg.RollbackRequest)
	if err != nil {
		session.sendError(msg.RequestID, 500, err.Error())
		return
	}

	session.send(types.ServerMessage{
		Type:             types.MsgTypeRollbackResponse,
		RequestID:        msg.RequestID,
		RollbackResponse: resp,
	})
}

func (s *Server) handlePing(session *ClientSession, msg *types.ClientMessage) {
	if msg.Ping == nil {
		return
	}

	session.send(types.ServerMessage{
		Type:      types.MsgTypePong,
		RequestID: msg.RequestID,
		Pong: &types.Pong{
			ClientTimestamp: msg.Ping.Timestamp,
			ServerTimestamp: types.NowUnixMilli(),
		},
	})
}

func (s *Server) handleLockRequest(ctx context.Context, session *ClientSession, msg *types.ClientMessage) {
	if session.roomID == "" {
		session.sendError(msg.RequestID, 400, "not in any room")
		return
	}
	if msg.LockRequest == nil {
		session.sendError(msg.RequestID, 400, "missing lockRequest payload")
		return
	}

	r := s.getRoom(session.roomID)
	if r == nil {
		session.sendError(msg.RequestID, 404, "room not found")
		return
	}

	resp, err := r.HandleLockRequest(ctx, msg.LockRequest, session.clientID)
	if err != nil {
		log.Printf("Lock request error: %v", err)
		session.send(types.ServerMessage{
			Type:         types.MsgTypeLockResponse,
			RequestID:    msg.RequestID,
			LockResponse: resp,
		})
		return
	}

	session.send(types.ServerMessage{
		Type:         types.MsgTypeLockResponse,
		RequestID:    msg.RequestID,
		LockResponse: resp,
	})
}

func (s *Server) handleUnlockRequest(ctx context.Context, session *ClientSession, msg *types.ClientMessage) {
	if session.roomID == "" {
		session.sendError(msg.RequestID, 400, "not in any room")
		return
	}
	if msg.UnlockRequest == nil {
		session.sendError(msg.RequestID, 400, "missing unlockRequest payload")
		return
	}

	r := s.getRoom(session.roomID)
	if r == nil {
		session.sendError(msg.RequestID, 404, "room not found")
		return
	}

	resp, err := r.HandleUnlockRequest(ctx, msg.UnlockRequest, session.clientID)
	if err != nil {
		log.Printf("Unlock request error: %v", err)
		session.send(types.ServerMessage{
			Type:           types.MsgTypeUnlockResponse,
			RequestID:      msg.RequestID,
			UnlockResponse: resp,
		})
		return
	}

	session.send(types.ServerMessage{
		Type:           types.MsgTypeUnlockResponse,
		RequestID:      msg.RequestID,
		UnlockResponse: resp,
	})
}

func (s *Server) getOrCreateRoom(roomID string) *room.Room {
	s.mu.Lock()
	defer s.mu.Unlock()

	if r, exists := s.rooms[roomID]; exists {
		return r
	}

	r := room.NewRoom(roomID, s.storage)
	s.rooms[roomID] = r

	if err := s.storage.CreateRoom(context.Background(), roomID, 20); err != nil {
		log.Printf("Create room in DB error: %v", err)
	}

	go func() {
		if err := r.LoadStateFromStorage(context.Background()); err != nil {
			log.Printf("Load room state error: %v", err)
		}
	}()

	return r
}

func (s *Server) getRoom(roomID string) *room.Room {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.rooms[roomID]
}

func (s *Server) cleanupRoomIfEmpty(r *room.Room) {
	if r.UserCount() == 0 {
		s.mu.Lock()
		defer s.mu.Unlock()
		if r.UserCount() == 0 {
			delete(s.rooms, r.ID())
			r.Close()
			log.Printf("Room %s closed (empty)", r.ID())
		}
	}
}

func generateClientID() string {
	return fmt.Sprintf("client_%d", time.Now().UnixNano())
}
