# CollabDraw - 实时协作矢量图形编辑器

基于 **CRDT + WebTransport** 的实时协作矢量图形编辑器，支持多人同时绘制、移动、缩放图形，并可回溯到任意历史版本。

## 技术架构

```
┌─────────────────────────────────────────────────────────────────┐
│                        前端 (React + TypeScript)                │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌────────────────┐  │
│  │  Canvas  │  │ Toolbar  │  │UserList  │  │  HistoryPanel  │  │
│  │ Renderer │  │  (Tools) │  │ (Online) │  │  (TimeTravel) │  │
│  └──────────┘  └──────────┘  └──────────┘  └────────────────┘  │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │                    Zustand State Store                     │ │
│  └────────────────────────────────────────────────────────────┘ │
│  ┌────────────────┐  ┌──────────┐  ┌────────────────────────┐  │
│  │ WebTransport   │  │  CRDT    │  │   JSON Patch (RFC6902)  │  │
│  │   Client       │  │ Document │  │   generate / apply     │  │
│  └────────────────┘  └──────────┘  └────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
                              │
                              │  WebTransport (QUIC/HTTP3)
                              │  JSON Patch (增量更新)
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                       后端 (Go + WebTransport)                  │
│  ┌────────────────┐  ┌──────────┐  ┌────────────────────────┐  │
│  │  WebTransport  │  │  Room    │  │   Broadcast (20人/房)  │  │
│  │    Server      │  │  Manager │  │   (exclude sender)     │  │
│  └────────────────┘  └──────────┘  └────────────────────────┘  │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │                    CRDT Document (Go)                      │ │
│  │  Lamport Clock + Vector Clock + Content Hash 冲突解决       │ │
│  └────────────────────────────────────────────────────────────┘ │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │                  PostgreSQL Event Sourcing                  │ │
│  │  operation_logs + room_snapshots + 时间戳回溯                │ │
│  └────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
```

## 核心特性

### 🎨 绘图功能
- **矢量图形**: 矩形、圆形、路径、文本
- **图形操作**: 选择、移动、缩放、删除
- **样式编辑**: 填充色、描边色、线宽
- **Canvas 渲染**: HiDPI 支持、变换矩阵、命中检测

### 🔗 实时协作
- **WebTransport**: 基于 QUIC/HTTP3 的双向实时通信
- **房间管理**: 每个房间最多支持 20 人同时在线
- **实时广播**: 操作毫秒级同步到所有客户端
- **用户列表**: 实时显示在线成员及状态

### ⚡ 一致性保证
- **CRDT**: 无冲突复制数据类型，自动合并并发操作
  - Lamport 逻辑时钟
  - Vector Clock 向量时钟
  - 内容哈希兜底冲突解决
- **JSON Patch**: RFC 6902 标准增量更新，减少带宽

### 📜 历史回溯
- **事件溯源**: 所有操作不可变存储到 PostgreSQL
- **时间旅行**: 点击历史记录查看任意时间点状态
- **版本回滚**: 支持回滚到任意历史版本
- **快照机制**: 每 100 次操作自动创建快照，加速状态重建

## 项目结构

```
o91/
├── 前端/                          # React + TypeScript 前端
│   ├── src/
│   │   ├── components/            # UI 组件
│   │   │   ├── Canvas.tsx        # 画布组件
│   │   │   ├── Toolbar.tsx       # 工具栏
│   │   │   ├── UserList.tsx      # 用户列表
│   │   │   ├── HistoryPanel.tsx  # 历史记录面板
│   │   │   ├── JoinRoomDialog.tsx # 加入房间对话框
│   │   │   └── ErrorToast.tsx    # 错误提示
│   │   ├── hooks/
│   │   │   └── useCanvas.ts      # Canvas 交互 Hook
│   │   ├── services/
│   │   │   └── webtransport.ts   # WebTransport 客户端
│   │   ├── store/
│   │   │   └── useStore.ts       # Zustand 状态管理
│   │   ├── utils/
│   │   │   ├── crdt.ts           # CRDT 文档 (TypeScript)
│   │   │   ├── renderer.ts       # Canvas 渲染引擎
│   │   │   ├── jsonPatch.ts      # JSON Patch 工具
│   │   │   └── geometry.ts       # 几何计算/命中检测
│   │   ├── types/
│   │   │   └── index.ts          # 类型定义
│   │   ├── App.tsx
│   │   ├── main.tsx
│   │   └── index.css
│   ├── package.json
│   ├── vite.config.ts
│   ├── tailwind.config.js
│   └── tsconfig.json
│
├── 后端/                          # Go 后端
│   ├── cmd/
│   │   └── server/
│   │       └── main.go           # 服务入口
│   ├── internal/
│   │   ├── types/
│   │   │   └── types.go          # Go 类型定义
│   │   ├── transport/
│   │   │   └── webtransport.go   # WebTransport 服务器
│   │   ├── room/
│   │   │   └── room.go           # 房间管理
│   │   ├── crdt/
│   │   │   └── crdt.go           # CRDT 文档 (Go)
│   │   ├── storage/
│   │   │   └── postgres.go       # PostgreSQL 事件溯源存储
│   │   └── jsonpatch/
│   │       └── patch.go          # JSON Patch 实现
│   ├── scripts/
│   │   ├── init.sql              # 数据库初始化脚本
│   │   ├── generate-certs.sh     # Linux/Mac 证书生成
│   │   └── generate-certs.ps1    # Windows 证书生成
│   ├── go.mod
│   └── go.sum
│
├── protos/                        # 消息格式定义
│   ├── shapes.proto              # 图形数据结构
│   ├── operations.proto          # 操作/CRDT 定义
│   ├── messages.proto            # 客户端-服务器消息
│   └── types.ts                  # TypeScript 类型镜像
│
├── docker-compose.yml             # PostgreSQL 服务
└── README.md
```

## 快速开始

### 环境要求

- **Node.js**: >= 18 (前端)
- **Go**: >= 1.21 (后端)
- **Docker**: >= 24 (PostgreSQL)
- **浏览器**: Chrome 110+ / Edge 110+ / Firefox 114+ (WebTransport 支持)

### 1. 生成 SSL 证书 (WebTransport 必需)

WebTransport 要求 HTTPS 连接，需要先生成证书。

**Windows (PowerShell):**
```powershell
cd 后端/scripts
.\generate-certs.ps1
```

**Linux/Mac (Bash):**
```bash
cd 后端/scripts
chmod +x generate-certs.sh
./generate-certs.sh
```

### 2. 启动 PostgreSQL

```bash
docker-compose up -d
```

数据库将在 `localhost:5432` 启动，自动初始化表结构。

### 3. 启动后端服务

```bash
cd 后端
go mod download
go run cmd/server/main.go
```

后端服务将在 `https://localhost:4433` 启动。

### 4. 启动前端开发服务器

```bash
cd 前端
npm install
npm run dev
```

前端将在 `https://localhost:5173` 启动。

### 5. 使用

1. 打开浏览器访问 `https://localhost:5173`
2. 输入用户名和房间号（或点击"生成"创建新房间）
3. 点击"加入房间"开始协作
4. 分享房间号给其他人，最多支持 20 人同时在线

## 数据协议

### JSON Patch 操作格式 (RFC 6902)

```json
{
  "operations": [
    {
      "op": "replace",
      "path": "/rectangle/x",
      "value": 100
    },
    {
      "op": "replace",
      "path": "/style/fill",
      "value": "#EF4444"
    }
  ]
}
```

### CRDT 操作格式

```json
{
  "id": "uuid",
  "lamportTimestamp": 1234567890,
  "clientId": "client-uuid",
  "type": "move",
  "shapeId": "shape-uuid",
  "patch": {
    "operations": [...]
  }
}
```

### WebTransport 消息格式

```json
{
  "type": "operation",
  "requestId": 1,
  "operation": {
    "roomId": "room123",
    "operation": {...}
  }
}
```

## 快捷键

| 快捷键 | 功能 |
|--------|------|
| `Delete` / `Backspace` | 删除选中图形 |
| `Escape` | 取消选择 / 退出历史模式 |
| 双击文本图形 | 编辑文本内容 |
| 右键点击 (路径模式) | 完成路径绘制 |

## 核心算法

### CRDT 冲突解决

1. **Lamport 时钟**: 保证全局偏序
2. **Vector Clock**: 检测并发操作
3. **内容哈希**: 时钟相同时使用内容哈希确定性比较

```go
func (d *CRDTDocument) shouldApply(op *CRDTOperation) bool {
    existing := d.operations[op.ID]
    if existing == nil {
        return true
    }
    
    // 1. Lamport 时钟比较
    if op.LamportTimestamp != existing.LamportTimestamp {
        return op.LamportTimestamp > existing.LamportTimestamp
    }
    
    // 2. 客户端 ID 比较 (确定性)
    if op.ClientID != existing.ClientID {
        return op.ClientID > existing.ClientID
    }
    
    // 3. 内容哈希兜底
    return hash(op) > hash(existing)
}
```

### 时间戳回溯

```go
func (s *PostgresStorage) GetStateAtTimestamp(roomID string, targetTS int64) {
    // 1. 找到目标时间戳之前的最新快照
    snapshot := s.getLatestSnapshotBefore(roomID, targetTS)
    
    // 2. 获取快照时间到目标时间之间的所有操作
    operations := s.getOperationsBetween(roomID, snapshot.Timestamp, targetTS)
    
    // 3. 从重放操作构建状态
    state := snapshot.State
    for _, op := range operations {
        applyOperation(state, op)
    }
    
    return state
}
```

## 性能优化

- **增量更新**: 只发送 JSON Patch，减少网络传输
- **操作合并**: 连续移动操作合并为单次更新
- **快照机制**: 每 100 次操作创建快照，加速历史回溯
- **索引优化**: PostgreSQL `(room_id, timestamp)` 复合索引
- **HiDPI 渲染**: Canvas 设备像素比适配，图形清晰

## 浏览器兼容性

WebTransport 浏览器支持情况：

| 浏览器 | 最低版本 |
|--------|----------|
| Chrome | 110 |
| Edge | 110 |
| Firefox | 114 |
| Safari | 18.0 |

## 开发说明

### 类型生成

Proto 文件定义了完整的消息格式，使用时：
- Go: 使用 `protoc --go_out` 生成
- TypeScript: 已在 `protos/types.ts` 中手动镜像

### 证书说明

- 开发环境使用自签名证书
- 浏览器首次访问时需要信任证书
- 生产环境请使用正式 CA 签发的证书

## 常见问题

**Q: 浏览器提示证书不安全？**
A: 这是正常的，因为使用了自签名证书。点击"高级" -> "继续访问"即可。

**Q: 无法连接到后端？**
A: 1. 确认证书已生成；2. 确认后端服务已启动；3. 确认浏览器支持 WebTransport。

**Q: 多人操作时图形闪烁？**
A: CRDT 会自动合并操作，闪烁是因为操作正在应用，通常 1-2 帧后会稳定。

**Q: 历史记录加载慢？**
A: 系统使用快照机制优化，通常 1000 次操作内可在 100ms 内完成回溯。

## License

MIT
