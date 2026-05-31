package storage

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/collab-draw/backend/internal/types"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type PostgresStorage struct {
	pool *pgxpool.Pool
}

func NewPostgresStorage(ctx context.Context, connString string) (*PostgresStorage, error) {
	config, err := pgxpool.ParseConfig(connString)
	if err != nil {
		return nil, fmt.Errorf("parse config: %w", err)
	}

	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, fmt.Errorf("create pool: %w", err)
	}

	if err := pool.Ping(ctx); err != nil {
		return nil, fmt.Errorf("ping: %w", err)
	}

	s := &PostgresStorage{pool: pool}
	if err := s.initSchema(ctx); err != nil {
		return nil, fmt.Errorf("init schema: %w", err)
	}

	return s, nil
}

func (s *PostgresStorage) initSchema(ctx context.Context) error {
	schema := `
	CREATE TABLE IF NOT EXISTS rooms (
		id VARCHAR(64) PRIMARY KEY,
		name VARCHAR(255) NOT NULL,
		created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
		max_users INTEGER NOT NULL DEFAULT 20
	);

	CREATE TABLE IF NOT EXISTS operation_logs (
		id VARCHAR(64) PRIMARY KEY,
		room_id VARCHAR(64) NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
		timestamp BIGINT NOT NULL,
		client_id VARCHAR(64) NOT NULL,
		operation JSONB NOT NULL,
		state_snapshot JSONB NOT NULL,
		created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
	);

	CREATE TABLE IF NOT EXISTS room_snapshots (
		id SERIAL PRIMARY KEY,
		room_id VARCHAR(64) NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
		timestamp BIGINT NOT NULL,
		state JSONB NOT NULL,
		created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
	);

	CREATE INDEX IF NOT EXISTS idx_operation_logs_room_time ON operation_logs(room_id, timestamp);
	CREATE INDEX IF NOT EXISTS idx_room_snapshots_room_time ON room_snapshots(room_id, timestamp);
	`

	_, err := s.pool.Exec(ctx, schema)
	return err
}

func (s *PostgresStorage) Close() {
	s.pool.Close()
}

func (s *PostgresStorage) SaveOperation(ctx context.Context, roomID string, op *types.CRDTOperation, state map[string]types.Shape) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	opJSON, err := json.Marshal(op)
	if err != nil {
		return fmt.Errorf("marshal operation: %w", err)
	}

	stateJSON, err := json.Marshal(state)
	if err != nil {
		return fmt.Errorf("marshal state: %w", err)
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO operation_logs (id, room_id, timestamp, client_id, operation, state_snapshot)
		VALUES ($1, $2, $3, $4, $5, $6)
	`, op.ID, roomID, op.LamportTimestamp, op.ClientID, opJSON, stateJSON)
	if err != nil {
		return fmt.Errorf("insert operation: %w", err)
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO rooms (id, name, created_at, updated_at)
		VALUES ($1, $1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
		ON CONFLICT (id) DO UPDATE SET updated_at = CURRENT_TIMESTAMP
	`, roomID)
	if err != nil {
		return fmt.Errorf("upsert room: %w", err)
	}

	return tx.Commit(ctx)
}

func (s *PostgresStorage) GetOperations(ctx context.Context, roomID string, fromTimestamp, toTimestamp int64, limit int) ([]types.OperationLogEntry, error) {
	query := `
		SELECT id, room_id, timestamp, client_id, operation, state_snapshot
		FROM operation_logs
		WHERE room_id = $1 AND timestamp > $2
	`
	args := []interface{}{roomID, fromTimestamp}

	if toTimestamp > 0 {
		query += " AND timestamp <= $3"
		args = append(args, toTimestamp)
	}

	query += " ORDER BY timestamp ASC"
	if limit > 0 {
		query += fmt.Sprintf(" LIMIT %d", limit)
	}

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("query operations: %w", err)
	}
	defer rows.Close()

	var entries []types.OperationLogEntry
	for rows.Next() {
		var entry types.OperationLogEntry
		var opJSON, stateJSON []byte

		err := rows.Scan(&entry.ID, &entry.RoomID, &entry.Timestamp, &entry.ClientID, &opJSON, &stateJSON)
		if err != nil {
			return nil, fmt.Errorf("scan row: %w", err)
		}

		if err := json.Unmarshal(opJSON, &entry.Operation); err != nil {
			return nil, fmt.Errorf("unmarshal operation: %w", err)
		}

		if err := json.Unmarshal(stateJSON, &entry.StateSnapshot); err != nil {
			return nil, fmt.Errorf("unmarshal state: %w", err)
		}

		entries = append(entries, entry)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("rows err: %w", err)
	}

	return entries, nil
}

func (s *PostgresStorage) GetHistory(ctx context.Context, roomID string, startTimestamp, endTimestamp int64, page, pageSize int32) ([]types.OperationLogEntry, int32, error) {
	countQuery := `
		SELECT COUNT(*) FROM operation_logs
		WHERE room_id = $1 AND timestamp >= $2 AND timestamp <= $3
	`
	var totalCount int32
	err := s.pool.QueryRow(ctx, countQuery, roomID, startTimestamp, endTimestamp).Scan(&totalCount)
	if err != nil {
		return nil, 0, fmt.Errorf("count operations: %w", err)
	}

	offset := (page - 1) * pageSize
	dataQuery := `
		SELECT id, room_id, timestamp, client_id, operation, state_snapshot
		FROM operation_logs
		WHERE room_id = $1 AND timestamp >= $2 AND timestamp <= $3
		ORDER BY timestamp DESC
		LIMIT $4 OFFSET $5
	`

	rows, err := s.pool.Query(ctx, dataQuery, roomID, startTimestamp, endTimestamp, pageSize, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("query history: %w", err)
	}
	defer rows.Close()

	var entries []types.OperationLogEntry
	for rows.Next() {
		var entry types.OperationLogEntry
		var opJSON, stateJSON []byte

		err := rows.Scan(&entry.ID, &entry.RoomID, &entry.Timestamp, &entry.ClientID, &opJSON, &stateJSON)
		if err != nil {
			return nil, 0, fmt.Errorf("scan row: %w", err)
		}

		if err := json.Unmarshal(opJSON, &entry.Operation); err != nil {
			return nil, 0, fmt.Errorf("unmarshal operation: %w", err)
		}

		if err := json.Unmarshal(stateJSON, &entry.StateSnapshot); err != nil {
			return nil, 0, fmt.Errorf("unmarshal state: %w", err)
		}

		entries = append(entries, entry)
	}

	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("rows err: %w", err)
	}

	return entries, totalCount, nil
}

func (s *PostgresStorage) GetStateAtTimestamp(ctx context.Context, roomID string, targetTimestamp int64) (map[string]types.Shape, error) {
	snapshotQuery := `
		SELECT state FROM room_snapshots
		WHERE room_id = $1 AND timestamp <= $2
		ORDER BY timestamp DESC
		LIMIT 1
	`

	var stateJSON []byte
	err := s.pool.QueryRow(ctx, snapshotQuery, roomID, targetTimestamp).Scan(&stateJSON)
	if err != nil && err != pgx.ErrNoRows {
		return nil, fmt.Errorf("get snapshot: %w", err)
	}

	var state map[string]types.Shape
	if err == nil && len(stateJSON) > 0 {
		if err := json.Unmarshal(stateJSON, &state); err != nil {
			return nil, fmt.Errorf("unmarshal snapshot: %w", err)
		}
	} else {
		state = make(map[string]types.Shape)
	}

	var snapshotTimestamp int64
	if len(stateJSON) > 0 {
		var snapshot struct {
			Timestamp int64 `json:"timestamp"`
		}
		if err := json.Unmarshal(stateJSON, &snapshot); err == nil {
			snapshotTimestamp = snapshot.Timestamp
		}
	}

	ops, err := s.GetOperations(ctx, roomID, snapshotTimestamp, targetTimestamp, 0)
	if err != nil {
		return nil, fmt.Errorf("get operations after snapshot: %w", err)
	}

	for _, entry := range ops {
		applyOperationToState(state, &entry.Operation)
	}

	return state, nil
}

func applyOperationToState(state map[string]types.Shape, op *types.CRDTOperation) {
	switch op.Type {
	case types.OpTypeCreate:
		if op.Shape != nil {
			state[op.ShapeID] = *op.Shape
		}
	case types.OpTypeDelete:
		delete(state, op.ShapeID)
	}
}

func (s *PostgresStorage) SaveSnapshot(ctx context.Context, roomID string, timestamp int64, state map[string]types.Shape) error {
	stateWithMeta := map[string]interface{}{
		"timestamp": timestamp,
		"state":     state,
	}

	stateJSON, err := json.Marshal(stateWithMeta)
	if err != nil {
		return fmt.Errorf("marshal state: %w", err)
	}

	_, err = s.pool.Exec(ctx, `
		INSERT INTO room_snapshots (room_id, timestamp, state)
		VALUES ($1, $2, $3)
	`, roomID, timestamp, stateJSON)
	if err != nil {
		return fmt.Errorf("insert snapshot: %w", err)
	}

	return nil
}

func (s *PostgresStorage) CreateRoom(ctx context.Context, roomID string, maxUsers int32) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO rooms (id, name, max_users, created_at, updated_at)
		VALUES ($1, $1, $2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
		ON CONFLICT (id) DO NOTHING
	`, roomID, maxUsers)
	return err
}

func (s *PostgresStorage) GetRoomMaxUsers(ctx context.Context, roomID string) (int32, error) {
	var maxUsers int32
	err := s.pool.QueryRow(ctx, `
		SELECT max_users FROM rooms WHERE id = $1
	`, roomID).Scan(&maxUsers)
	if err != nil {
		if err == pgx.ErrNoRows {
			return 20, nil
		}
		return 0, err
	}
	return maxUsers, nil
}

func (s *PostgresStorage) RollbackToTimestamp(ctx context.Context, roomID string, targetTimestamp int64) (map[string]types.Shape, error) {
	state, err := s.GetStateAtTimestamp(ctx, roomID, targetTimestamp)
	if err != nil {
		return nil, fmt.Errorf("get state at timestamp: %w", err)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	_, err = tx.Exec(ctx, `
		DELETE FROM operation_logs
		WHERE room_id = $1 AND timestamp > $2
	`, roomID, targetTimestamp)
	if err != nil {
		return nil, fmt.Errorf("delete operations: %w", err)
	}

	_, err = tx.Exec(ctx, `
		DELETE FROM room_snapshots
		WHERE room_id = $1 AND timestamp > $2
	`, roomID, targetTimestamp)
	if err != nil {
		return nil, fmt.Errorf("delete snapshots: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit tx: %w", err)
	}

	return state, nil
}

func (s *PostgresStorage) GetLatestTimestamp(ctx context.Context, roomID string) (int64, error) {
	var timestamp int64
	err := s.pool.QueryRow(ctx, `
		SELECT COALESCE(MAX(timestamp), 0) FROM operation_logs WHERE room_id = $1
	`, roomID).Scan(&timestamp)
	if err != nil && err != pgx.ErrNoRows {
		return 0, err
	}
	return timestamp, nil
}
