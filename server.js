const express = require("express");
const http = require("http");
const crypto = require("crypto");
const { WebSocketServer, WebSocket } = require("ws");
const path = require("path");

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, maxPayload: 5 * 1024 * 1024 });
const rooms = new Map();
const PORT = process.env.PORT || 3000;
const ROOM_IDLE_MS = 15 * 60 * 1000;

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.post("/api/rooms", (_req, res) => {
  const id = crypto.randomBytes(16).toString("hex");
  rooms.set(id, { clients: new Set(), lastActive: Date.now() });
  res.json({ id });
});

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const id = url.searchParams.get("room");
  const room = rooms.get(id);

  if (!room) {
    ws.close(4004, "聊天室不存在或已过期");
    return;
  }
  if (room.clients.size >= 2) {
    ws.close(4005, "聊天室已满");
    return;
  }

  room.clients.add(ws);
  room.lastActive = Date.now();
  ws.roomId = id;

  const send = (client, payload) => {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(payload));
  };

  send(ws, { type: "system", text: room.clients.size === 1 ? "你已进入秘密空间，正在等待对方加入。" : "对方已加入，可以开始聊天了。" });
  if (room.clients.size === 2) {
    for (const client of room.clients) send(client, { type: "system", text: "对方已上线。" });
  }

  ws.on("message", raw => {
    const current = rooms.get(id);
    if (!current) return;
    let data;
    try { data = JSON.parse(raw.toString()); } catch { return; }
    if (!["text", "image"].includes(data.type)) return;
    if (data.type === "text" && (typeof data.text !== "string" || !data.text.trim() || data.text.length > 3000)) return;
    if (data.type === "image" && (typeof data.data !== "string" || !data.data.startsWith("data:image/") || data.data.length > 4 * 1024 * 1024)) return;

    current.lastActive = Date.now();
    const payload = data.type === "text"
      ? { type: "message", kind: "text", text: data.text.trim(), time: Date.now() }
      : { type: "message", kind: "image", data: data.data, time: Date.now() };
    for (const client of current.clients) send(client, payload);
  });

  ws.on("close", () => {
    const current = rooms.get(id);
    if (!current) return;
    current.clients.delete(ws);
    current.lastActive = Date.now();
    for (const client of current.clients) send(client, { type: "system", text: "对方已离开或断开连接。" });
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms) {
    if (room.clients.size === 0 && now - room.lastActive > ROOM_IDLE_MS) rooms.delete(id);
  }
}, 60_000).unref();

server.listen(PORT, () => console.log(`Secret Space is running on port ${PORT}`));
