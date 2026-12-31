// Game Royale – Live-Server
// Eine Gruppe = ein Durable Object. Es hält den aktuellen Spielstand des Abends
// und die Bestenliste aller Abende und verteilt Änderungen per WebSocket an
// alle verbundenen Handys und Fernseher.
import { DurableObject } from "cloudflare:workers";

const CODE = /^[A-Z0-9]{4,12}$/;
const MAX_MSG = 256 * 1024;
const MAX_EVENINGS = 300;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/ping") {
      return Response.json({ ok: true, app: "game-royale" }, { headers: { "cache-control": "no-store" } });
    }

    const m = url.pathname.match(/^\/api\/g\/([^/]+)\/ws$/);
    if (m) {
      const code = m[1].toUpperCase();
      if (!CODE.test(code)) return new Response("Ungültiger Gruppencode", { status: 400 });
      if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket erwartet", { status: 426 });
      const stub = env.GROUPS.get(env.GROUPS.idFromName(code));
      return stub.fetch(request);
    }

    if (url.pathname.startsWith("/api/")) return new Response("Nicht gefunden", { status: 404 });
    return env.ASSETS.fetch(request);
  },
};

export class Group extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    const role = url.searchParams.get("role") === "tv" ? "tv" : "phone";
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    // Hibernation-API: das Objekt darf schlafen, die Verbindungen bleiben offen
    this.ctx.acceptWebSocket(server, [role]);

    const [state, version, board] = await Promise.all([
      this.ctx.storage.get("state"),
      this.ctx.storage.get("version"),
      this.ctx.storage.get("board"),
    ]);
    server.send(JSON.stringify({ type: "hello", state: state ?? null, version: version ?? 0, board: board ?? [] }));
    this.presence();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MSG) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    switch (msg.type) {
      case "set": {
        // Optimistische Versionierung: nur annehmen, wenn der Absender den aktuellen Stand kannte
        const version = (await this.ctx.storage.get("version")) ?? 0;
        if (msg.version !== version || !msg.state || typeof msg.state !== "object") {
          const state = (await this.ctx.storage.get("state")) ?? null;
          ws.send(JSON.stringify({ type: "state", state, version, rejected: true, id: msg.id }));
          return;
        }
        const next = version + 1;
        await this.ctx.storage.put({ state: msg.state, version: next });
        ws.send(JSON.stringify({ type: "ack", version: next, id: msg.id }));
        this.broadcast({ type: "state", state: msg.state, version: next }, ws);
        return;
      }
      case "board-upsert": {
        const e = msg.evening;
        if (!e || typeof e.id !== "string") return;
        let board = (await this.ctx.storage.get("board")) ?? [];
        board = board.filter((x) => x.id !== e.id);
        board.push(e);
        board.sort((a, b) => (a.date || 0) - (b.date || 0));
        if (board.length > MAX_EVENINGS) board = board.slice(-MAX_EVENINGS);
        await this.ctx.storage.put("board", board);
        this.broadcast({ type: "board", board });
        return;
      }
      case "board-remove": {
        let board = (await this.ctx.storage.get("board")) ?? [];
        board = board.filter((x) => x.id !== msg.id);
        await this.ctx.storage.put("board", board);
        this.broadcast({ type: "board", board });
        return;
      }
      case "ping":
        ws.send('{"type":"pong"}');
        return;
    }
  }

  webSocketClose(ws) {
    try { ws.close(1000, "bye"); } catch {}
    this.presence(ws);
  }

  webSocketError(ws) {
    this.presence(ws);
  }

  presence(except) {
    const open = this.ctx.getWebSockets().filter((w) => w !== except && w.readyState === 1);
    const tv = this.ctx.getWebSockets("tv").filter((w) => w !== except && w.readyState === 1).length;
    this.broadcast({ type: "presence", tv, phones: open.length - tv }, except);
  }

  broadcast(msg, except) {
    const s = JSON.stringify(msg);
    for (const w of this.ctx.getWebSockets()) {
      if (w === except) continue;
      try { w.send(s); } catch {}
    }
  }
}
