import type { Shape, Point } from '@/types';

export class CanvasRenderer {
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private dpr: number;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to get 2D context');
    }
    this.ctx = ctx;
    this.dpr = window.devicePixelRatio || 1;
    this.resize();
  }

  resize(): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.canvas.width = width * this.dpr;
    this.canvas.height = height * this.dpr;
    this.ctx.scale(this.dpr, this.dpr);
  }

  clear(): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.ctx.clearRect(0, 0, width, height);
  }

  drawGrid(gridSize: number = 20): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.ctx.strokeStyle = '#e5e7eb';
    this.ctx.lineWidth = 0.5;

    for (let x = 0; x <= width; x += gridSize) {
      this.ctx.beginPath();
      this.ctx.moveTo(x, 0);
      this.ctx.lineTo(x, height);
      this.ctx.stroke();
    }

    for (let y = 0; y <= height; y += gridSize) {
      this.ctx.beginPath();
      this.ctx.moveTo(0, y);
      this.ctx.lineTo(width, y);
      this.ctx.stroke();
    }
  }

  drawShape(shape: Shape, isSelected: boolean = false, isGhost: boolean = false, isDeletePending: boolean = false, isLocked: boolean = false): void {
    if (!shape.visible) return;

    this.ctx.save();
    
    if (isDeletePending) {
      this.ctx.globalAlpha = 0.3;
      this.ctx.setLineDash([5, 5]);
    } else if (isLocked) {
      this.ctx.globalAlpha = Math.min(shape.style.opacity, 0.6);
    } else if (isGhost) {
      this.ctx.globalAlpha = 0.5;
    } else {
      this.ctx.globalAlpha = shape.style.opacity;
    }

    this.applyTransform(shape);

    switch (shape.type) {
      case 'rectangle':
        this.drawRectangle(shape, isSelected, isLocked);
        break;
      case 'circle':
        this.drawCircle(shape, isSelected, isLocked);
        break;
      case 'path':
        this.drawPath(shape, isSelected, isLocked);
        break;
      case 'text':
        this.drawText(shape, isSelected, isLocked);
        break;
    }

    if (isDeletePending) {
      this.ctx.setLineDash([]);
    }

    this.ctx.restore();

    if (isSelected && !isGhost) {
      this.drawSelectionHandles(shape);
    }
  }

  private applyTransform(shape: Shape): void {
    let centerX = 0, centerY = 0;

    switch (shape.type) {
      case 'rectangle':
        if (shape.rectangle) {
          centerX = shape.rectangle.x + shape.rectangle.width / 2;
          centerY = shape.rectangle.y + shape.rectangle.height / 2;
        }
        break;
      case 'circle':
        if (shape.circle) {
          centerX = shape.circle.cx;
          centerY = shape.circle.cy;
        }
        break;
      case 'text':
        if (shape.text) {
          centerX = shape.text.x;
          centerY = shape.text.y - shape.text.fontSize / 2;
        }
        break;
      case 'path':
        if (shape.path && shape.path.points.length > 0) {
          const bounds = this.getPathBounds(shape.path.points);
          centerX = (bounds.minX + bounds.maxX) / 2;
          centerY = (bounds.minY + bounds.maxY) / 2;
        }
        break;
    }

    this.ctx.translate(centerX, centerY);
    this.ctx.rotate((shape.rotation * Math.PI) / 180);
    this.ctx.scale(shape.scaleX, shape.scaleY);
    this.ctx.translate(-centerX, -centerY);
  }

  private getPathBounds(points: Point[]): { minX: number; minY: number; maxX: number; maxY: number } {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    points.forEach(p => {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    });
    return { minX, minY, maxX, maxY };
  }

  private applyStyle(shape: Shape): void {
    if (shape.style.fill && shape.style.fill !== 'transparent' && shape.style.fill !== 'none') {
      this.ctx.fillStyle = shape.style.fill;
    }
    if (shape.style.stroke && shape.style.strokeWidth > 0) {
      this.ctx.strokeStyle = shape.style.stroke;
      this.ctx.lineWidth = shape.style.strokeWidth;
    }
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
  }

  private drawRectangle(shape: Shape, isSelected: boolean, isLocked: boolean = false): void {
    if (!shape.rectangle) return;

    const { x, y, width, height } = shape.rectangle;
    
    this.ctx.beginPath();
    this.ctx.rect(x, y, width, height);
    
    this.applyStyle(shape);
    
    if (shape.style.fill && shape.style.fill !== 'transparent') {
      this.ctx.fill();
    }
    if (shape.style.stroke && shape.style.strokeWidth > 0) {
      this.ctx.stroke();
    }

    if (isLocked) {
      this.ctx.save();
      this.ctx.strokeStyle = '#EF4444';
      this.ctx.lineWidth = 3;
      this.ctx.setLineDash([8, 4]);
      this.ctx.strokeRect(x - 2, y - 2, width + 4, height + 4);
      this.ctx.restore();
    }

    if (isSelected) {
      this.ctx.save();
      this.ctx.strokeStyle = isLocked ? '#EF4444' : '#3B82F6';
      this.ctx.lineWidth = 2;
      this.ctx.setLineDash([5, 5]);
      this.ctx.strokeRect(x - 4, y - 4, width + 8, height + 8);
      this.ctx.restore();
    }
  }

  private drawCircle(shape: Shape, isSelected: boolean, isLocked: boolean = false): void {
    if (!shape.circle) return;

    const { cx, cy, radius } = shape.circle;
    
    this.ctx.beginPath();
    this.ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    
    this.applyStyle(shape);
    
    if (shape.style.fill && shape.style.fill !== 'transparent') {
      this.ctx.fill();
    }
    if (shape.style.stroke && shape.style.strokeWidth > 0) {
      this.ctx.stroke();
    }

    if (isLocked) {
      this.ctx.save();
      this.ctx.strokeStyle = '#EF4444';
      this.ctx.lineWidth = 3;
      this.ctx.setLineDash([8, 4]);
      this.ctx.strokeRect(cx - radius - 2, cy - radius - 2, radius * 2 + 4, radius * 2 + 4);
      this.ctx.restore();
    }

    if (isSelected) {
      this.ctx.save();
      this.ctx.strokeStyle = isLocked ? '#EF4444' : '#3B82F6';
      this.ctx.lineWidth = 2;
      this.ctx.setLineDash([5, 5]);
      this.ctx.strokeRect(cx - radius - 4, cy - radius - 4, radius * 2 + 8, radius * 2 + 8);
      this.ctx.restore();
    }
  }

  private drawPath(shape: Shape, isSelected: boolean, isLocked: boolean = false): void {
    if (!shape.path || shape.path.points.length < 2) return;

    const { points, closed } = shape.path;
    
    this.ctx.beginPath();
    this.ctx.moveTo(points[0].x, points[0].y);
    
    for (let i = 1; i < points.length; i++) {
      this.ctx.lineTo(points[i].x, points[i].y);
    }
    
    if (closed) {
      this.ctx.closePath();
    }
    
    this.applyStyle(shape);
    
    if (shape.style.fill && shape.style.fill !== 'transparent' && closed) {
      this.ctx.fill();
    }
    if (shape.style.stroke && shape.style.strokeWidth > 0) {
      this.ctx.stroke();
    }

    if (isLocked) {
      const bounds = this.getPathBounds(points);
      this.ctx.save();
      this.ctx.strokeStyle = '#EF4444';
      this.ctx.lineWidth = 3;
      this.ctx.setLineDash([8, 4]);
      this.ctx.strokeRect(bounds.minX - 2, bounds.minY - 2, bounds.maxX - bounds.minX + 4, bounds.maxY - bounds.minY + 4);
      this.ctx.restore();
    }

    if (isSelected) {
      const bounds = this.getPathBounds(points);
      this.ctx.save();
      this.ctx.strokeStyle = isLocked ? '#EF4444' : '#3B82F6';
      this.ctx.lineWidth = 2;
      this.ctx.setLineDash([5, 5]);
      this.ctx.strokeRect(bounds.minX - 4, bounds.minY - 4, bounds.maxX - bounds.minX + 8, bounds.maxY - bounds.minY + 8);
      this.ctx.restore();
    }
  }

  private drawText(shape: Shape, isSelected: boolean, isLocked: boolean = false): void {
    if (!shape.text) return;

    const { x, y, content, fontFamily, fontSize, fontWeight } = shape.text;
    
    this.ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    this.ctx.textBaseline = 'bottom';
    
    if (shape.style.fill && shape.style.fill !== 'transparent') {
      this.ctx.fillStyle = shape.style.fill;
      this.ctx.fillText(content, x, y);
    }
    
    if (shape.style.stroke && shape.style.strokeWidth > 0) {
      this.ctx.strokeStyle = shape.style.stroke;
      this.ctx.lineWidth = shape.style.strokeWidth;
      this.ctx.strokeText(content, x, y);
    }

    if (isLocked) {
      const metrics = this.ctx.measureText(content);
      const textWidth = metrics.width;
      this.ctx.save();
      this.ctx.strokeStyle = '#EF4444';
      this.ctx.lineWidth = 3;
      this.ctx.setLineDash([8, 4]);
      this.ctx.strokeRect(x - 2, y - fontSize - 2, textWidth + 4, fontSize + 4);
      this.ctx.restore();
    }

    if (isSelected) {
      const metrics = this.ctx.measureText(content);
      const textWidth = metrics.width;
      this.ctx.save();
      this.ctx.strokeStyle = isLocked ? '#EF4444' : '#3B82F6';
      this.ctx.lineWidth = 2;
      this.ctx.setLineDash([5, 5]);
      this.ctx.strokeRect(x - 4, y - fontSize - 4, textWidth + 8, fontSize + 8);
      this.ctx.restore();
    }
  }

  private drawSelectionHandles(shape: Shape): void {
    const handles = this.getResizeHandles(shape);
    
    this.ctx.save();
    this.ctx.fillStyle = '#ffffff';
    this.ctx.strokeStyle = '#3B82F6';
    this.ctx.lineWidth = 2;

    handles.forEach(handle => {
      this.ctx.beginPath();
      this.ctx.rect(handle.x - 4, handle.y - 4, 8, 8);
      this.ctx.fill();
      this.ctx.stroke();
    });

    this.ctx.restore();
  }

  getResizeHandles(shape: Shape): Array<{ x: number; y: number; position: string }> {
    const handles: Array<{ x: number; y: number; position: string }> = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    switch (shape.type) {
      case 'rectangle':
        if (shape.rectangle) {
          minX = shape.rectangle.x;
          minY = shape.rectangle.y;
          maxX = shape.rectangle.x + shape.rectangle.width * shape.scaleX;
          maxY = shape.rectangle.y + shape.rectangle.height * shape.scaleY;
        }
        break;
      case 'circle':
        if (shape.circle) {
          const r = shape.circle.radius * Math.max(shape.scaleX, shape.scaleY);
          minX = shape.circle.cx - r;
          minY = shape.circle.cy - r;
          maxX = shape.circle.cx + r;
          maxY = shape.circle.cy + r;
        }
        break;
      case 'path':
        if (shape.path) {
          const bounds = this.getPathBounds(shape.path.points);
          minX = bounds.minX * shape.scaleX;
          minY = bounds.minY * shape.scaleY;
          maxX = bounds.maxX * shape.scaleX;
          maxY = bounds.maxY * shape.scaleY;
        }
        break;
      case 'text':
        if (shape.text) {
          const metrics = this.ctx.measureText(shape.text.content);
          minX = shape.text.x;
          minY = shape.text.y - shape.text.fontSize * shape.scaleY;
          maxX = shape.text.x + metrics.width * shape.scaleX;
          maxY = shape.text.y;
        }
        break;
    }

    const padding = 6;
    handles.push({ x: minX - padding, y: minY - padding, position: 'nw' });
    handles.push({ x: (minX + maxX) / 2, y: minY - padding, position: 'n' });
    handles.push({ x: maxX + padding, y: minY - padding, position: 'ne' });
    handles.push({ x: maxX + padding, y: (minY + maxY) / 2, position: 'e' });
    handles.push({ x: maxX + padding, y: maxY + padding, position: 'se' });
    handles.push({ x: (minX + maxX) / 2, y: maxY + padding, position: 's' });
    handles.push({ x: minX - padding, y: maxY + padding, position: 'sw' });
    handles.push({ x: minX - padding, y: (minY + maxY) / 2, position: 'w' });

    return handles;
  }

  drawAll(shapes: Shape[], selectedID: string | null, drawingShape: Shape | null, pendingDeleteIDs: Set<string> = new Set(), lockedShapeIDs: Set<string> = new Set()): void {
    this.clear();
    this.drawGrid();

    shapes.forEach(shape => {
      const isDeletePending = pendingDeleteIDs.has(shape.id);
      const isLocked = lockedShapeIDs.has(shape.id);
      this.drawShape(shape, shape.id === selectedID, false, isDeletePending, isLocked);
    });

    if (drawingShape) {
      this.drawShape(drawingShape, false, true, false, false);
    }
  }

  getMousePos(e: React.MouseEvent<HTMLCanvasElement>): Point {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left),
      y: (e.clientY - rect.top),
    };
  }
}
