import type { Point, Shape, BoundingBox } from '@/types';

export function getShapeBoundingBox(shape: Shape): BoundingBox {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  
  const scaleX = shape.scaleX || 1;
  const scaleY = shape.scaleY || 1;
  
  switch (shape.type) {
    case 'rectangle':
      if (shape.rectangle) {
        const { x, y, width, height } = shape.rectangle;
        const scaledWidth = width * scaleX;
        const scaledHeight = height * scaleY;
        minX = x;
        minY = y;
        maxX = x + scaledWidth;
        maxY = y + scaledHeight;
      }
      break;
      
    case 'circle':
      if (shape.circle) {
        const { cx, cy, radius } = shape.circle;
        const scaledRadius = radius * Math.max(scaleX, scaleY);
        minX = cx - scaledRadius;
        minY = cy - scaledRadius;
        maxX = cx + scaledRadius;
        maxY = cy + scaledRadius;
      }
      break;
      
    case 'path':
      if (shape.path && shape.path.points.length > 0) {
        shape.path.points.forEach(p => {
          const px = p.x * scaleX;
          const py = p.y * scaleY;
          minX = Math.min(minX, px);
          minY = Math.min(minY, py);
          maxX = Math.max(maxX, px);
          maxY = Math.max(maxY, py);
        });
      }
      break;
      
    case 'text':
      if (shape.text) {
        const { x, y, content, fontSize } = shape.text;
        const scaledFontSize = fontSize * scaleY;
        const textWidth = content.length * scaledFontSize * 0.6;
        minX = x;
        minY = y - scaledFontSize;
        maxX = x + textWidth;
        maxY = y;
      }
      break;
  }
  
  return { minX, minY, maxX, maxY };
}

export function isPointInShape(point: Point, shape: Shape): boolean {
  const { x, y } = point;
  
  switch (shape.type) {
    case 'rectangle':
      return isPointInRectangle(x, y, shape);
    case 'circle':
      return isPointInCircle(x, y, shape);
    case 'path':
      return isPointInPath(x, y, shape);
    case 'text':
      return isPointInText(x, y, shape);
    default:
      return false;
  }
}

function isPointInRectangle(x: number, y: number, shape: Shape): boolean {
  if (!shape.rectangle) return false;
  const { x: rx, y: ry, width, height } = shape.rectangle;
  const scaleX = shape.scaleX || 1;
  const scaleY = shape.scaleY || 1;
  const scaledWidth = width * scaleX;
  const scaledHeight = height * scaleY;
  
  return x >= rx && x <= rx + scaledWidth && y >= ry && y <= ry + scaledHeight;
}

function isPointInCircle(x: number, y: number, shape: Shape): boolean {
  if (!shape.circle) return false;
  const { cx, cy, radius } = shape.circle;
  const scale = Math.max(shape.scaleX || 1, shape.scaleY || 1);
  const scaledRadius = radius * scale;
  
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= scaledRadius * scaledRadius;
}

function isPointInPath(x: number, y: number, shape: Shape): boolean {
  if (!shape.path || shape.path.points.length < 2) return false;
  
  const scaleX = shape.scaleX || 1;
  const scaleY = shape.scaleY || 1;
  const points = shape.path.points.map(p => ({
    x: p.x * scaleX,
    y: p.y * scaleY,
  }));
  
  const hitRadius = 8;
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    if (pointToLineDistance(x, y, p1.x, p1.y, p2.x, p2.y) <= hitRadius) {
      return true;
    }
  }
  
  return false;
}

function isPointInText(x: number, y: number, shape: Shape): boolean {
  if (!shape.text) return false;
  const { x: tx, y: ty, content, fontSize } = shape.text;
  const scaleY = shape.scaleY || 1;
  const scaledFontSize = fontSize * scaleY;
  const textWidth = content.length * scaledFontSize * 0.6;
  
  return x >= tx && x <= tx + textWidth && y >= ty - scaledFontSize && y <= ty;
}

function pointToLineDistance(
  px: number, py: number,
  x1: number, y1: number,
  x2: number, y2: number
): number {
  const A = px - x1;
  const B = py - y1;
  const C = x2 - x1;
  const D = y2 - y1;
  
  const dot = A * C + B * D;
  const lenSq = C * C + D * D;
  let param = lenSq !== 0 ? dot / lenSq : -1;
  
  let xx, yy;
  if (param < 0) {
    xx = x1;
    yy = y1;
  } else if (param > 1) {
    xx = x2;
    yy = y2;
  } else {
    xx = x1 + param * C;
    yy = y1 + param * D;
  }
  
  const dx = px - xx;
  const dy = py - yy;
  return Math.sqrt(dx * dx + dy * dy);
}

export function distance(p1: Point, p2: Point): number {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  return Math.sqrt(dx * dx + dy * dy);
}
