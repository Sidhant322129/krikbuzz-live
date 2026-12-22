# Realtime WebSocket Architecture (`ws` on `/ws`)

## 1. Endpoint Contract

- Local: `ws://localhost:3001/ws?matchId=demo&since=0`
- Production (single origin): `wss://<domain>/ws?matchId=demo&since=0`
- Every delivery message matches `ballWsMessageSchema` (`@krikbuzz/shared`):
  ```json
  { "type": "ball", "matchId": "demo", "seq": 123, "replayed": false, "...": "..." }
  ```

## 2. Race-Free Replay-to-Live Sequence Diagram

```mermaid
sequenceDiagram
    participant C as Client (ws)
    participant WS as WebSocketServer
    participant R as ConnectionRegistry
    participant DB as PostgreSQL
    participant B as MatchBroadcaster

    C->>WS: Upgrade /ws?matchId=demo&since=10
    WS->>R: Register conn (syncState = 'replaying')
    Note over R: Any live ball arriving NOW is pushed to conn.buffer
    WS->>DB: SELECT last_seq FROM matches WHERE id = 'demo'
    DB-->>WS: watermark = 14
    B-->>R: Live ball seq=15 arrives during replay -> buffered!
    WS->>DB: Keyset page: 10 < seq <= 14 (LIMIT 200)
    DB-->>WS: [11, 12, 13, 14]
    WS-->>C: Send [11, 12, 13, 14] (replayed: true)
    Note over WS: Discard buffered <= 14, sort & send [15]
    WS-->>C: Send [15] (replayed: false)
    WS->>R: Flip conn.syncState = 'live' (sync, no race window)
    B-->>C: Live ball seq=16 pushed immediately
```

## 3. Core Reliability Guarantees

- **Zero DB queries per fan on live path:** `MatchBroadcaster` serializes the JSON payload **once** per delivery and fans out to `Map<matchId, Set<ClientConnection>>`.
- **No silent replay cap:** Keyset pagination (`seq > cursor AND seq <= watermark LIMIT 200`) replays arbitrarily large histories (verified at 1,000 balls).
- **Slow-client protection:** Sockets exceeding `1 MiB` `bufferedAmount` or `500` buffered replay frames are closed cleanly with code `1013` so they reconnect from their last received `seq` without blocking other fans.
- **Centralized heartbeats:** One 20-second ping/pong sweep terminates unresponsive connections.
- **Multi-instance path (G1):** `MatchBroadcaster.broadcastBall()` sits behind a clean interface ready for Redis Pub/Sub fan-out across instances.
