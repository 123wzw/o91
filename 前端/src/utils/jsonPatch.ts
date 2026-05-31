import { compare, applyPatch, deepClone, type Operation } from 'fast-json-patch';
import type { Shape, JSONPatch, JSONPatchOperation, Point } from '@/types';

export function createPatch(oldShape: Shape, newShape: Shape): JSONPatch {
  const operations = compare(oldShape, newShape);
  return {
    operations: operations.map(op => ({
      op: op.op as JSONPatchOperation['op'],
      path: op.path,
      from: (op as any).from,
      value: (op as any).value,
    })),
  };
}

export function applyPatchToShape(shape: Shape, patch: JSONPatch): Shape {
  const operations: Operation[] = patch.operations.map(op => ({
    op: op.op as Operation['op'],
    path: op.path,
    from: op.from,
    value: op.value,
  })) as Operation[];
  
  const result = applyPatch(deepClone(shape), operations);
  return result.newDocument as Shape;
}

export function generateMovePatch(shape: Shape, deltaX: number, deltaY: number): JSONPatch {
  const newShape = deepClone(shape);
  
  switch (shape.type) {
    case 'rectangle':
      if (newShape.rectangle) {
        newShape.rectangle.x += deltaX;
        newShape.rectangle.y += deltaY;
      }
      break;
    case 'circle':
      if (newShape.circle) {
        newShape.circle.cx += deltaX;
        newShape.circle.cy += deltaY;
      }
      break;
    case 'text':
      if (newShape.text) {
        newShape.text.x += deltaX;
        newShape.text.y += deltaY;
      }
      break;
    case 'path':
      if (newShape.path) {
        newShape.path.points = newShape.path.points.map((p: Point) => ({
          x: p.x + deltaX,
          y: p.y + deltaY,
        }));
      }
      break;
  }
  
  return createPatch(shape, newShape);
}

export function generateScalePatch(shape: Shape, scaleX: number, scaleY: number): JSONPatch {
  const newShape = deepClone(shape);
  newShape.scaleX *= scaleX;
  newShape.scaleY *= scaleY;
  return createPatch(shape, newShape);
}

export function generateStylePatch(shape: Shape, styleUpdates: Partial<Shape['style']>): JSONPatch {
  const newShape = deepClone(shape);
  newShape.style = { ...newShape.style, ...styleUpdates };
  return createPatch(shape, newShape);
}
