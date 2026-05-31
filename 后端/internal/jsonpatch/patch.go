package jsonpatch

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strconv"
	"strings"

	"github.com/collab-draw/backend/internal/types"
)

func ApplyPatch(shape *types.Shape, patch *types.JSONPatch) error {
	if shape == nil {
		return fmt.Errorf("shape is nil")
	}
	if patch == nil {
		return nil
	}

	for _, op := range patch.Operations {
		if err := applyOperation(shape, op); err != nil {
			return fmt.Errorf("apply operation %s at %s: %w", op.Op, op.Path, err)
		}
	}
	return nil
}

func applyOperation(shape *types.Shape, op types.JSONPatchOperation) error {
	pathParts := parsePath(op.Path)
	if len(pathParts) == 0 {
		return fmt.Errorf("empty path")
	}

	switch op.Op {
	case "add":
		return addValue(shape, pathParts, op.Value)
	case "remove":
		return removeValue(shape, pathParts)
	case "replace":
		return replaceValue(shape, pathParts, op.Value)
	case "move":
		return moveValue(shape, op.From, op.Path)
	case "copy":
		return copyValue(shape, op.From, op.Path)
	case "test":
		return testValue(shape, pathParts, op.Value)
	default:
		return fmt.Errorf("unsupported operation: %s", op.Op)
	}
}

func parsePath(path string) []string {
	if path == "" || path == "/" {
		return nil
	}
	parts := strings.Split(strings.TrimPrefix(path, "/"), "/")
	for i, part := range parts {
		parts[i] = unescapePath(part)
	}
	return parts
}

func unescapePath(s string) string {
	s = strings.ReplaceAll(s, "~1", "/")
	s = strings.ReplaceAll(s, "~0", "~")
	return s
}

func getFieldValue(v reflect.Value, fieldName string) (reflect.Value, error) {
	if v.Kind() == reflect.Ptr {
		v = v.Elem()
	}
	if v.Kind() != reflect.Struct {
		return reflect.Value{}, fmt.Errorf("expected struct, got %s", v.Kind())
	}

	jsonTag := fieldName
	for i := 0; i < v.NumField(); i++ {
		field := v.Type().Field(i)
		tag := field.Tag.Get("json")
		if tag == "" {
			continue
		}
		tagParts := strings.Split(tag, ",")
		if tagParts[0] == jsonTag {
			return v.Field(i), nil
		}
	}
	return reflect.Value{}, fmt.Errorf("field not found: %s", fieldName)
}

func addValue(shape *types.Shape, path []string, value json.RawMessage) error {
	return setValueAtPath(shape, path, value)
}

func removeValue(shape *types.Shape, path []string) error {
	if len(path) == 0 {
		return fmt.Errorf("cannot remove root")
	}
	return setValueAtPath(shape, path, json.RawMessage("null"))
}

func replaceValue(shape *types.Shape, path []string, value json.RawMessage) error {
	return setValueAtPath(shape, path, value)
}

func moveValue(shape *types.Shape, fromPath, toPath string) error {
	fromParts := parsePath(fromPath)
	toParts := parsePath(toPath)

	value, err := getValueAtPath(shape, fromParts)
	if err != nil {
		return err
	}

	if err := setValueAtPath(shape, toParts, value); err != nil {
		return err
	}

	return removeValue(shape, fromParts)
}

func copyValue(shape *types.Shape, fromPath, toPath string) error {
	fromParts := parsePath(fromPath)
	value, err := getValueAtPath(shape, fromParts)
	if err != nil {
		return err
	}
	return setValueAtPath(shape, parsePath(toPath), value)
}

func testValue(shape *types.Shape, path []string, expected json.RawMessage) error {
	actual, err := getValueAtPath(shape, path)
	if err != nil {
		return err
	}

	var actualVal, expectedVal interface{}
	if err := json.Unmarshal(actual, &actualVal); err != nil {
		return err
	}
	if err := json.Unmarshal(expected, &expectedVal); err != nil {
		return err
	}

	if !reflect.DeepEqual(actualVal, expectedVal) {
		return fmt.Errorf("test failed: expected %v, got %v", expectedVal, actualVal)
	}
	return nil
}

func getValueAtPath(shape *types.Shape, path []string) (json.RawMessage, error) {
	v := reflect.ValueOf(shape)
	for i, part := range path {
		field, err := getFieldValue(v, part)
		if err != nil {
			return nil, err
		}
		v = field
	}
	return json.Marshal(v.Interface())
}

func setValueAtPath(shape *types.Shape, path []string, value json.RawMessage) error {
	if len(path) == 0 {
		return json.Unmarshal(value, shape)
	}

	v := reflect.ValueOf(shape)
	for i := 0; i < len(path)-1; i++ {
		field, err := getFieldValue(v, path[i])
		if err != nil {
			return err
		}
		if field.Kind() == reflect.Ptr && field.IsNil() {
			field.Set(reflect.New(field.Type().Elem()))
		}
		v = field
	}

	lastPart := path[len(path)-1]
	field, err := getFieldValue(v, lastPart)
	if err != nil {
		return err
	}

	var newValue interface{}
	if err := json.Unmarshal(value, &newValue); err != nil {
		return err
	}

	if newValue == nil {
		field.Set(reflect.Zero(field.Type()))
		return nil
	}

	return setConcreteValue(field, newValue)
}

func setConcreteValue(field reflect.Value, newValue interface{}) error {
	switch field.Kind() {
	case reflect.String:
		if s, ok := newValue.(string); ok {
			field.SetString(s)
		} else {
			return fmt.Errorf("expected string, got %T", newValue)
		}
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		switch v := newValue.(type) {
		case float64:
			field.SetInt(int64(v))
		case int:
			field.SetInt(int64(v))
		case int32:
			field.SetInt(int64(v))
		case int64:
			field.SetInt(v)
		default:
			return fmt.Errorf("expected int, got %T", newValue)
		}
	case reflect.Float32, reflect.Float64:
		switch v := newValue.(type) {
		case float64:
			field.SetFloat(v)
		case int:
			field.SetFloat(float64(v))
		case int64:
			field.SetFloat(float64(v))
		default:
			return fmt.Errorf("expected float, got %T", newValue)
		}
	case reflect.Bool:
		if b, ok := newValue.(bool); ok {
			field.SetBool(b)
		} else {
			return fmt.Errorf("expected bool, got %T", newValue)
		}
	case reflect.Ptr:
		if field.IsNil() {
			field.Set(reflect.New(field.Type().Elem()))
		}
		data, err := json.Marshal(newValue)
		if err != nil {
			return err
		}
		return json.Unmarshal(data, field.Interface())
	case reflect.Struct:
		data, err := json.Marshal(newValue)
		if err != nil {
			return err
		}
		return json.Unmarshal(data, field.Addr().Interface())
	case reflect.Slice:
		data, err := json.Marshal(newValue)
		if err != nil {
			return err
		}
		return json.Unmarshal(data, field.Addr().Interface())
	default:
		data, err := json.Marshal(newValue)
		if err != nil {
			return err
		}
		return json.Unmarshal(data, field.Addr().Interface())
	}
	return nil
}

func CreatePatch(oldShape, newShape *types.Shape) (*types.JSONPatch, error) {
	oldData, err := json.Marshal(oldShape)
	if err != nil {
		return nil, err
	}
	newData, err := json.Marshal(newShape)
	if err != nil {
		return nil, err
	}

	var oldMap, newMap map[string]interface{}
	if err := json.Unmarshal(oldData, &oldMap); err != nil {
		return nil, err
	}
	if err := json.Unmarshal(newData, &newMap); err != nil {
		return nil, err
	}

	var operations []types.JSONPatchOperation
	operations = append(operations, diffMap("/", oldMap, newMap)...)

	return &types.JSONPatch{Operations: operations}, nil
}

func diffMap(path string, oldMap, newMap map[string]interface{}) []types.JSONPatchOperation {
	var ops []types.JSONPatchOperation

	for key, oldVal := range oldMap {
		newVal, exists := newMap[key]
		currentPath := path + escapePath(key)

		if !exists {
			ops = append(ops, types.JSONPatchOperation{
				Op:   "remove",
				Path: currentPath,
			})
			continue
		}

		if !reflect.DeepEqual(oldVal, newVal) {
			childOps := diffValue(currentPath, oldVal, newVal)
			ops = append(ops, childOps...)
		}
	}

	for key, newVal := range newMap {
		if _, exists := oldMap[key]; !exists {
			currentPath := path + escapePath(key)
			value, _ := json.Marshal(newVal)
			ops = append(ops, types.JSONPatchOperation{
				Op:    "add",
				Path:  currentPath,
				Value: value,
			})
		}
	}

	return ops
}

func diffValue(path string, oldVal, newVal interface{}) []types.JSONPatchOperation {
	switch oldTyped := oldVal.(type) {
	case map[string]interface{}:
		if newTyped, ok := newVal.(map[string]interface{}); ok {
			return diffMap(path+"/", oldTyped, newTyped)
		}
	case []interface{}:
		if newTyped, ok := newVal.([]interface{}); ok {
			return diffSlice(path, oldTyped, newTyped)
		}
	}

	value, _ := json.Marshal(newVal)
	return []types.JSONPatchOperation{{
		Op:    "replace",
		Path:  path,
		Value: value,
	}}
}

func diffSlice(path string, oldSlice, newSlice []interface{}) []types.JSONPatchOperation {
	var ops []types.JSONPatchOperation
	minLen := len(oldSlice)
	if len(newSlice) < minLen {
		minLen = len(newSlice)
	}

	for i := 0; i < minLen; i++ {
		currentPath := path + "/" + strconv.Itoa(i)
		if !reflect.DeepEqual(oldSlice[i], newSlice[i]) {
			childOps := diffValue(currentPath, oldSlice[i], newSlice[i])
			ops = append(ops, childOps...)
		}
	}

	for i := len(newSlice); i < len(oldSlice); i++ {
		ops = append(ops, types.JSONPatchOperation{
			Op:   "remove",
			Path: path + "/" + strconv.Itoa(i),
		})
	}

	for i := len(oldSlice); i < len(newSlice); i++ {
		value, _ := json.Marshal(newSlice[i])
		ops = append(ops, types.JSONPatchOperation{
			Op:    "add",
			Path:  path + "/" + strconv.Itoa(i),
			Value: value,
		})
	}

	return ops
}

func escapePath(s string) string {
	s = strings.ReplaceAll(s, "~", "~0")
	s = strings.ReplaceAll(s, "/", "~1")
	return s
}
