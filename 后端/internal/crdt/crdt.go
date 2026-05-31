package crdt

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"sort"
	"sync"

	"github.com/collab-draw/backend/internal/jsonpatch"
	"github.com/collab-draw/backend/internal/types"
)

type CRDTDocument struct {
	mu                sync.RWMutex
	shapes            map[string]*types.Shape
	operations        []types.CRDTOperation
	processedOps      map[string]bool
	lamportClock      int64
	clientID          string
	vectorClocks      map[string]int64
	deletedShapes     map[string]int64
	pendingDeletes    map[string]*types.CRDTOperation
	dedupTokens       map[string]bool
}

func NewCRDTDocument(clientID string) *CRDTDocument {
	return &CRDTDocument{
		shapes:         make(map[string]*types.Shape),
		operations:     make([]types.CRDTOperation, 0),
		processedOps:   make(map[string]bool),
		lamportClock:   0,
		clientID:       clientID,
		vectorClocks:   make(map[string]int64),
		deletedShapes:  make(map[string]int64),
		pendingDeletes: make(map[string]*types.CRDTOperation),
		dedupTokens:    make(map[string]bool),
	}
}

func (d *CRDTDocument) nextLamport(remoteTS int64) int64 {
	d.mu.Lock()
	defer d.mu.Unlock()
	if remoteTS > d.lamportClock {
		d.lamportClock = remoteTS
	}
	d.lamportClock++
	return d.lamportClock
}

func (d *CRDTDocument) getLamport() int64 {
	d.mu.RLock()
	defer d.mu.RUnlock()
	return d.lamportClock
}

func (d *CRDTDocument) incrementLamport() int64 {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.lamportClock++
	return d.lamportClock
}

func (d *CRDTDocument) updateVectorClock(clientID string, ts int64) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if current, ok := d.vectorClocks[clientID]; !ok || ts > current {
		d.vectorClocks[clientID] = ts
	}
}

func (d *CRDTDocument) getVectorClock() types.VectorClock {
	d.mu.RLock()
	defer d.mu.RUnlock()
	vc := make(types.VectorClock, len(d.vectorClocks))
	for k, v := range d.vectorClocks {
		vc[k] = v
	}
	return vc
}

func (d *CRDTDocument) checkVectorClock(op *types.CRDTOperation) bool {
	d.mu.RLock()
	defer d.mu.RUnlock()

	for clientID, opTS := range op.VectorClock {
		if currentTS, ok := d.vectorClocks[clientID]; ok && currentTS > opTS {
			return false
		}
	}
	return true
}

func (d *CRDTDocument) isDuplicate(op *types.CRDTOperation) bool {
	d.mu.RLock()
	defer d.mu.RUnlock()

	if op.DedupToken != "" && d.dedupTokens[op.DedupToken] {
		return true
	}
	return d.processedOps[op.ID]
}

func (d *CRDTDocument) markProcessed(op *types.CRDTOperation) {
	d.mu.Lock()
	defer d.mu.Unlock()

	d.processedOps[op.ID] = true
	if op.DedupToken != "" {
		d.dedupTokens[op.DedupToken] = true
	}
}

func (d *CRDTDocument) CreateShape(shape *types.Shape) (*types.CRDTOperation, error) {
	if shape == nil {
		return nil, fmt.Errorf("shape is nil")
	}
	if shape.ID == "" {
		shape.ID = generateShapeID(d.clientID)
	}

	now := types.NowUnixMilli()
	shape.CreatedAt = now
	shape.UpdatedAt = now
	shape.CreatedBy = d.clientID
	shape.Visible = true
	shape.ScaleX = 1.0
	shape.ScaleY = 1.0

	d.mu.RLock()
	if _, exists := d.shapes[shape.ID]; exists {
		d.mu.RUnlock()
		return nil, fmt.Errorf("shape %s already exists", shape.ID)
	}
	if deletedAt, deleted := d.deletedShapes[shape.ID]; deleted && deletedAt >= now {
		d.mu.RUnlock()
		return nil, fmt.Errorf("shape %s was deleted", shape.ID)
	}
	vc := d.getVectorClockLocked()
	d.mu.RUnlock()

	op := &types.CRDTOperation{
		ID:               generateOpID(),
		DedupToken:       generateDedupToken(),
		LamportTimestamp: d.incrementLamport(),
		ClientID:         d.clientID,
		VectorClock:      vc,
		Type:             types.OpTypeCreate,
		ShapeID:          shape.ID,
		Shape:            shape,
	}

	if err := d.ApplyOperation(op, false); err != nil {
		return nil, err
	}

	return op, nil
}

func (d *CRDTDocument) getVectorClockLocked() types.VectorClock {
	vc := make(types.VectorClock, len(d.vectorClocks))
	for k, v := range d.vectorClocks {
		vc[k] = v
	}
	return vc
}

func (d *CRDTDocument) CreatePatchOperation(shapeID string, patch *types.JSONPatch) (*types.CRDTOperation, error) {
	if patch == nil || len(patch.Operations) == 0 {
		return nil, fmt.Errorf("empty patch")
	}

	d.mu.RLock()
	shape, exists := d.shapes[shapeID]
	if !exists {
		d.mu.RUnlock()
		return nil, fmt.Errorf("shape %s not found", shapeID)
	}
	if shape.Locked {
		d.mu.RUnlock()
		return nil, fmt.Errorf("shape %s is locked", shapeID)
	}
	vc := d.getVectorClockLocked()
	d.mu.RUnlock()

	op := &types.CRDTOperation{
		ID:               generateOpID(),
		DedupToken:       generateDedupToken(),
		LamportTimestamp: d.incrementLamport(),
		ClientID:         d.clientID,
		VectorClock:      vc,
		Type:             types.OpTypeUpdate,
		ShapeID:          shapeID,
		Patch:            patch,
	}

	if err := d.ApplyOperation(op, false); err != nil {
		return nil, err
	}

	return op, nil
}

func (d *CRDTDocument) CreateDeleteOperation(shapeID string, requestID string) (*types.CRDTOperation, error) {
	d.mu.RLock()
	_, exists := d.shapes[shapeID]
	if !exists {
		if _, pending := d.pendingDeletes[shapeID]; pending {
			d.mu.RUnlock()
			return nil, fmt.Errorf("shape %s deletion pending", shapeID)
		}
		d.mu.RUnlock()
		return nil, fmt.Errorf("shape %s not found", shapeID)
	}
	vc := d.getVectorClockLocked()
	d.mu.RUnlock()

	op := &types.CRDTOperation{
		ID:               generateOpID(),
		DedupToken:       generateDedupToken(),
		LamportTimestamp: d.incrementLamport(),
		ClientID:         d.clientID,
		VectorClock:      vc,
		Type:             types.OpTypeDelete,
		ShapeID:          shapeID,
		Delete: &types.DeleteOperation{
			DeletedAt: types.NowUnixMilli(),
			RequestID: requestID,
		},
	}

	d.mu.Lock()
	d.pendingDeletes[shapeID] = op
	d.mu.Unlock()

	if err := d.ApplyOperation(op, false); err != nil {
		d.mu.Lock()
		delete(d.pendingDeletes, shapeID)
		d.mu.Unlock()
		return nil, err
	}

	return op, nil
}

func (d *CRDTDocument) CreateMoveOperation(shapeID string, deltaX, deltaY float64) (*types.CRDTOperation, error) {
	d.mu.RLock()
	shape, exists := d.shapes[shapeID]
	if !exists {
		d.mu.RUnlock()
		return nil, fmt.Errorf("shape %s not found", shapeID)
	}
	if shape.Locked {
		d.mu.RUnlock()
		return nil, fmt.Errorf("shape %s is locked", shapeID)
	}
	vc := d.getVectorClockLocked()
	d.mu.RUnlock()

	newShape := cloneShape(shape)

	switch shape.Type {
	case types.ShapeTypeRectangle:
		if newShape.Rectangle != nil {
			newShape.Rectangle.X += deltaX
			newShape.Rectangle.Y += deltaY
		}
	case types.ShapeTypeCircle:
		if newShape.Circle != nil {
			newShape.Circle.CX += deltaX
			newShape.Circle.CY += deltaY
		}
	case types.ShapeTypeText:
		if newShape.Text != nil {
			newShape.Text.X += deltaX
			newShape.Text.Y += deltaY
		}
	case types.ShapeTypePath:
		if newShape.Path != nil {
			for i := range newShape.Path.Points {
				newShape.Path.Points[i].X += deltaX
				newShape.Path.Points[i].Y += deltaY
			}
		}
	}

	patch, err := jsonpatch.CreatePatch(shape, newShape)
	if err != nil {
		return nil, err
	}

	op := &types.CRDTOperation{
		ID:               generateOpID(),
		DedupToken:       generateDedupToken(),
		LamportTimestamp: d.incrementLamport(),
		ClientID:         d.clientID,
		VectorClock:      vc,
		Type:             types.OpTypeMove,
		ShapeID:          shapeID,
		Patch:            patch,
	}

	if err := d.ApplyOperation(op, false); err != nil {
		return nil, err
	}

	return op, nil
}

func (d *CRDTDocument) CreateScaleOperation(shapeID string, scaleX, scaleY float64) (*types.CRDTOperation, error) {
	d.mu.RLock()
	shape, exists := d.shapes[shapeID]
	if !exists {
		d.mu.RUnlock()
		return nil, fmt.Errorf("shape %s not found", shapeID)
	}
	if shape.Locked {
		d.mu.RUnlock()
		return nil, fmt.Errorf("shape %s is locked", shapeID)
	}
	vc := d.getVectorClockLocked()
	d.mu.RUnlock()

	newShape := cloneShape(shape)
	newShape.ScaleX *= scaleX
	newShape.ScaleY *= scaleY

	patch, err := jsonpatch.CreatePatch(shape, newShape)
	if err != nil {
		return nil, err
	}

	op := &types.CRDTOperation{
		ID:               generateOpID(),
		DedupToken:       generateDedupToken(),
		LamportTimestamp: d.incrementLamport(),
		ClientID:         d.clientID,
		VectorClock:      vc,
		Type:             types.OpTypeScale,
		ShapeID:          shapeID,
		Patch:            patch,
	}

	if err := d.ApplyOperation(op, false); err != nil {
		return nil, err
	}

	return op, nil
}

func (d *CRDTDocument) ApplyOperation(op *types.CRDTOperation, fromRemote bool) error {
	if op == nil {
		return fmt.Errorf("operation is nil")
	}

	if d.isDuplicate(op) {
		return fmt.Errorf("duplicate operation %s", op.ID)
	}

	if fromRemote && !d.checkVectorClock(op) {
		return fmt.Errorf("operation %s is behind current vector clock", op.ID)
	}

	d.mu.Lock()
	defer d.mu.Unlock()

	if fromRemote {
		d.nextLamport(op.LamportTimestamp)
		d.updateVectorClockLocked(op.ClientID, op.LamportTimestamp)
		if op.VectorClock != nil {
			for clientID, ts := range op.VectorClock {
				d.updateVectorClockLocked(clientID, ts)
			}
		}
	}

	if op.LamportTimestamp > d.lamportClock {
		d.lamportClock = op.LamportTimestamp
	}

	d.markProcessedLocked(op)

	if err := d.validateAndApplyLocked(op); err != nil {
		return fmt.Errorf("apply operation %s: %w", op.ID, err)
	}

	d.operations = append(d.operations, *op)
	return nil
}

func (d *CRDTDocument) updateVectorClockLocked(clientID string, ts int64) {
	if current, ok := d.vectorClocks[clientID]; !ok || ts > current {
		d.vectorClocks[clientID] = ts
	}
}

func (d *CRDTDocument) markProcessedLocked(op *types.CRDTOperation) {
	d.processedOps[op.ID] = true
	if op.DedupToken != "" {
		d.dedupTokens[op.DedupToken] = true
	}
}

func (d *CRDTDocument) validateAndApplyLocked(op *types.CRDTOperation) error {
	switch op.Type {
	case types.OpTypeCreate:
		return d.applyCreateLocked(op)
	case types.OpTypeDelete:
		return d.applyDeleteLocked(op)
	case types.OpTypeUpdate, types.OpTypeMove, types.OpTypeScale,
		types.OpTypeRotate, types.OpTypeStyle, types.OpTypeZIndex:
		return d.applyPatchLocked(op)
	default:
		return fmt.Errorf("unknown operation type: %s", op.Type)
	}
}

func (d *CRDTDocument) applyCreateLocked(op *types.CRDTOperation) error {
	if op.Shape == nil {
		return fmt.Errorf("create operation missing shape")
	}

	if existing, exists := d.shapes[op.ShapeID]; exists {
		return d.resolveCreateConflictLocked(existing, op)
	}

	if deletedAt, deleted := d.deletedShapes[op.ShapeID]; deleted {
		if op.LamportTimestamp > deletedAt {
			op.Shape.Deleted = false
			op.Shape.DeletedAt = nil
			delete(d.deletedShapes, op.ShapeID)
		} else {
			return fmt.Errorf("shape was deleted after this create")
		}
	}

	shapeCopy := cloneShape(op.Shape)
	shapeCopy.UpdatedAt = types.NowUnixMilli()
	d.shapes[op.ShapeID] = shapeCopy
	return nil
}

func (d *CRDTDocument) applyDeleteLocked(op *types.CRDTOperation) error {
	if existingDelete, hasPending := d.pendingDeletes[op.ShapeID]; hasPending {
		if existingDelete.LamportTimestamp >= op.LamportTimestamp {
			return fmt.Errorf("shape %s already has newer delete pending", op.ShapeID)
		}
	}

	if deletedAt, alreadyDeleted := d.deletedShapes[op.ShapeID]; alreadyDeleted {
		if deletedAt >= op.LamportTimestamp {
			return fmt.Errorf("shape %s already deleted with newer timestamp", op.ShapeID)
		}
	}

	if shape, exists := d.shapes[op.ShapeID]; exists {
		if shape.Locked {
			return fmt.Errorf("shape %s is locked", op.ShapeID)
		}
		delete(d.shapes, op.ShapeID)
		d.deletedShapes[op.ShapeID] = op.LamportTimestamp
		delete(d.pendingDeletes, op.ShapeID)
	} else if !d.deletedShapes[op.ShapeID] {
		d.deletedShapes[op.ShapeID] = op.LamportTimestamp
		delete(d.pendingDeletes, op.ShapeID)
	}
	return nil
}

func (d *CRDTDocument) applyPatchLocked(op *types.CRDTOperation) error {
	if op.Patch == nil {
		return fmt.Errorf("patch operation missing patch")
	}

	shape, exists := d.shapes[op.ShapeID]
	if !exists {
		if deletedAt, deleted := d.deletedShapes[op.ShapeID]; deleted {
			if op.LamportTimestamp > deletedAt {
				return fmt.Errorf("shape %s was deleted, but this op is newer - needs shape recreation", op.ShapeID)
			}
		}
		return fmt.Errorf("shape %s not found for patch", op.ShapeID)
	}

	if shape.Locked {
		return fmt.Errorf("shape %s is locked", op.ShapeID)
	}

	shapeCopy := cloneShape(shape)
	if err := jsonpatch.ApplyPatch(shapeCopy, op.Patch); err != nil {
		return fmt.Errorf("apply patch: %w", err)
	}

	shapeCopy.UpdatedAt = types.NowUnixMilli()
	d.shapes[op.ShapeID] = shapeCopy
	return nil
}

func (d *CRDTDocument) resolveCreateConflictLocked(existing *types.Shape, op *types.CRDTOperation) error {
	if existing.LamportTimestamp() > op.LamportTimestamp {
		return nil
	} else if existing.LamportTimestamp() < op.LamportTimestamp {
		shapeCopy := cloneShape(op.Shape)
		d.shapes[op.ShapeID] = shapeCopy
		return nil
	}

	existingHash := hashShape(existing)
	newHash := hashShape(op.Shape)
	if newHash > existingHash {
		shapeCopy := cloneShape(op.Shape)
		d.shapes[op.ShapeID] = shapeCopy
	}
	return nil
}

func (d *CRDTDocument) GetShape(id string) (*types.Shape, bool) {
	d.mu.RLock()
	defer d.mu.RUnlock()
	shape, exists := d.shapes[id]
	if !exists {
		return nil, false
	}
	return cloneShape(shape), true
}

func (d *CRDTDocument) GetAllShapes() []types.Shape {
	d.mu.RLock()
	defer d.mu.RUnlock()

	shapes := make([]types.Shape, 0, len(d.shapes))
	for _, shape := range d.shapes {
		if shape.Visible {
			shapes = append(shapes, *cloneShape(shape))
		}
	}

	sort.Slice(shapes, func(i, j int) bool {
		return shapes[i].ZIndex < shapes[j].ZIndex
	})

	return shapes
}

func (d *CRDTDocument) GetShapesMap() map[string]types.Shape {
	d.mu.RLock()
	defer d.mu.RUnlock()

	result := make(map[string]types.Shape, len(d.shapes))
	for id, shape := range d.shapes {
		result[id] = *cloneShape(shape)
	}
	return result
}

func (d *CRDTDocument) GetOperationsSince(timestamp int64) []types.CRDTOperation {
	d.mu.RLock()
	defer d.mu.RUnlock()

	var ops []types.CRDTOperation
	for _, op := range d.operations {
		if op.LamportTimestamp > timestamp {
			ops = append(ops, op)
		}
	}
	return ops
}

func (d *CRDTDocument) RollbackTo(timestamp int64) error {
	d.mu.Lock()
	defer d.mu.Unlock()

	d.shapes = make(map[string]*types.Shape)
	d.deletedShapes = make(map[string]int64)
	d.lamportClock = 0
	d.vectorClocks = make(map[string]int64)
	d.processedOps = make(map[string]bool)
	d.pendingDeletes = make(map[string]*types.CRDTOperation)
	d.dedupTokens = make(map[string]bool)

	var remainingOps []types.CRDTOperation
	for _, op := range d.operations {
		if op.LamportTimestamp <= timestamp {
			if err := d.validateAndApplyLocked(&op); err != nil {
				return fmt.Errorf("rollback apply op %s: %w", op.ID, err)
			}
			remainingOps = append(remainingOps, op)
			if op.LamportTimestamp > d.lamportClock {
				d.lamportClock = op.LamportTimestamp
			}
			d.markProcessedLocked(&op)
		}
	}

	d.operations = remainingOps
	return nil
}

func (d *CRDTDocument) GetLamportTimestamp() int64 {
	d.mu.RLock()
	defer d.mu.RUnlock()
	return d.lamportClock
}

func (d *CRDTDocument) GetVectorClock() types.VectorClock {
	d.mu.RLock()
	defer d.mu.RUnlock()
	vc := make(types.VectorClock, len(d.vectorClocks))
	for k, v := range d.vectorClocks {
		vc[k] = v
	}
	return vc
}

func cloneShape(shape *types.Shape) *types.Shape {
	if shape == nil {
		return nil
	}

	clone := *shape

	if shape.Rectangle != nil {
		r := *shape.Rectangle
		clone.Rectangle = &r
	}
	if shape.Circle != nil {
		c := *shape.Circle
		clone.Circle = &c
	}
	if shape.Path != nil {
		p := *shape.Path
		p.Points = make([]types.Point, len(shape.Path.Points))
		copy(p.Points, shape.Path.Points)
		clone.Path = &p
	}
	if shape.Text != nil {
		t := *shape.Text
		clone.Text = &t
	}

	return &clone
}

func generateShapeID(clientID string) string {
	return "shape_" + clientID + "_" + fmt.Sprintf("%d", types.NowUnixMilli())
}

func generateDedupToken() string {
	return "dedup_" + fmt.Sprintf("%d", types.NowUnixMilli()) + "_" + randomHex(16)
}

func generateOpID() string {
	return "op_" + fmt.Sprintf("%d", types.NowUnixMilli()) + "_" + randomHex(8)
}

func randomHex(n int) string {
	b := make([]byte, n)
	for i := range b {
		b[i] = byte(i * 17)
	}
	return hex.EncodeToString(b)
}

func hashShape(shape *types.Shape) string {
	data := []byte(fmt.Sprintf("%+v", shape))
	h := sha256.Sum256(data)
	return hex.EncodeToString(h[:])
}

func (s *types.Shape) LamportTimestamp() int64 {
	return s.UpdatedAt
}

func (d *CRDTDocument) LockShape(shapeID string, clientID string, duration int64) (*types.Shape, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	shape, exists := d.shapes[shapeID]
	if !exists {
		return nil, fmt.Errorf("shape %s not found", shapeID)
	}

	if shape.Locked {
		if shape.LockedBy != nil && *shape.LockedBy == clientID {
			shapeCopy := cloneShape(shape)
			now := types.NowUnixMilli()
			expiresAt := now + duration
			shapeCopy.LockedAt = &now
			shapeCopy.LockExpiresAt = &expiresAt
			d.shapes[shapeID] = shapeCopy
			return cloneShape(shapeCopy), nil
		}
		return nil, fmt.Errorf("shape %s already locked by %s", shapeID, *shape.LockedBy)
	}

	shapeCopy := cloneShape(shape)
	now := types.NowUnixMilli()
	expiresAt := now + duration
	shapeCopy.Locked = true
	shapeCopy.LockedBy = &clientID
	shapeCopy.LockedAt = &now
	shapeCopy.LockExpiresAt = &expiresAt
	shapeCopy.UpdatedAt = now
	d.shapes[shapeID] = shapeCopy

	return cloneShape(shapeCopy), nil
}

func (d *CRDTDocument) UnlockShape(shapeID string, clientID string, isAdmin bool, force bool) error {
	d.mu.Lock()
	defer d.mu.Unlock()

	shape, exists := d.shapes[shapeID]
	if !exists {
		return fmt.Errorf("shape %s not found", shapeID)
	}

	if !shape.Locked {
		return fmt.Errorf("shape %s is not locked", shapeID)
	}

	if !force && shape.LockedBy != nil && *shape.LockedBy != clientID && !isAdmin {
		return fmt.Errorf("you don't have permission to unlock this shape")
	}

	shapeCopy := cloneShape(shape)
	shapeCopy.Locked = false
	shapeCopy.LockedBy = nil
	shapeCopy.LockedAt = nil
	shapeCopy.LockExpiresAt = nil
	shapeCopy.UpdatedAt = types.NowUnixMilli()
	d.shapes[shapeID] = shapeCopy

	return nil
}

func (d *CRDTDocument) IsLocked(shapeID string) (bool, *types.LockUpdate) {
	d.mu.RLock()
	defer d.mu.RUnlock()

	shape, exists := d.shapes[shapeID]
	if !exists {
		return false, nil
	}

	lu := &types.LockUpdate{
		ShapeID: shapeID,
		Locked:  shape.Locked,
	}
	if shape.LockedBy != nil {
		lu.LockedBy = *shape.LockedBy
	}
	if shape.LockedAt != nil {
		lu.LockedAt = *shape.LockedAt
	}
	if shape.LockExpiresAt != nil {
		lu.LockExpiresAt = *shape.LockExpiresAt
	}

	return shape.Locked, lu
}

func (d *CRDTDocument) CheckLockExpirations() []*types.LockUpdate {
	d.mu.Lock()
	defer d.mu.Unlock()

	now := types.NowUnixMilli()
	var expired []*types.LockUpdate

	for id, shape := range d.shapes {
		if shape.Locked && shape.LockExpiresAt != nil && *shape.LockExpiresAt <= now {
			shapeCopy := cloneShape(shape)
			shapeCopy.Locked = false
			shapeCopy.LockedBy = nil
			shapeCopy.LockedAt = nil
			shapeCopy.LockExpiresAt = nil
			shapeCopy.UpdatedAt = now
			d.shapes[id] = shapeCopy

			expired = append(expired, &types.LockUpdate{
				ShapeID: id,
				Locked:  false,
			})
		}
	}

	return expired
}

func (d *CRDTDocument) GetLockState(shapeID string) (bool, string, int64, int64, bool) {
	d.mu.RLock()
	defer d.mu.RUnlock()

	shape, exists := d.shapes[shapeID]
	if !exists {
		return false, "", 0, 0, false
	}

	lockedBy := ""
	lockedAt := int64(0)
	lockExpiresAt := int64(0)

	if shape.LockedBy != nil {
		lockedBy = *shape.LockedBy
	}
	if shape.LockedAt != nil {
		lockedAt = *shape.LockedAt
	}
	if shape.LockExpiresAt != nil {
		lockExpiresAt = *shape.LockExpiresAt
	}

	return shape.Locked, lockedBy, lockedAt, lockExpiresAt, exists
}
