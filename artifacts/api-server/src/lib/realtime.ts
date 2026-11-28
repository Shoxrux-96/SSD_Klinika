import type { Server } from "node:http";
import type { Socket } from "node:net";
import { createHash } from "node:crypto";
import { logger } from "./logger";

// Tashqi kutubxonasiz (ws kerak emas) minimal WebSocket server.
// Faqat broadcast uchun: serverдан mijozларга "ma'lumot o'zgardi" signalini yuboradi.
// Signal ichida maxfiy ma'lumot yo'q — mijoz REST orqali (autentifikatsiya bilan) qayta yuklaydi.

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const clients = new Set<Socket>();

// Server → mijoz matn freymi (maskasiz).
function encodeTextFrame(data: string): Buffer {
  const payload = Buffer.from(data, "utf8");
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; // FIN + text opcode
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  return Buffer.concat([header, payload]);
}

export function initRealtime(server: Server): void {
  server.on("upgrade", (req, socket: Socket) => {
    const path = (req.url ?? "").split("?")[0];
    if (path !== "/api/ws") {
      // Bu server uchun boshqa WS endpoint yo'q — ulanishni rad etamiz.
      try { socket.destroy(); } catch { /* ignore */ }
      return;
    }
    const key = req.headers["sec-websocket-key"];
    if (!key) { try { socket.destroy(); } catch { /* ignore */ } return; }

    const accept = createHash("sha1").update(key + WS_GUID).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
      "Upgrade: websocket\r\n" +
      "Connection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.setKeepAlive(true);
    clients.add(socket);

    const drop = () => { clients.delete(socket); };
    socket.on("data", (buf: Buffer) => {
      // close freymi (opcode 0x8) — ulanishni yopamiz. Qolgan freymlar (ping/pong) e'tiborsiz.
      if (buf.length > 0 && (buf[0] & 0x0f) === 0x8) {
        clients.delete(socket);
        try { socket.end(); } catch { /* ignore */ }
      }
    });
    socket.on("close", drop);
    socket.on("error", drop);
    socket.on("end", drop);
  });
  logger.info("Realtime WebSocket /api/ws ishga tushdi");
}

// Har bir muvaffaqiyatli mutatsiyadan keyin chaqiriladi — barcha ulangan mijozларга yuboradi.
export function broadcastChange(info: { path: string; method: string }): void {
  if (clients.size === 0) return;
  const frame = encodeTextFrame(JSON.stringify({ type: "changed", ...info, ts: Date.now() }));
  for (const sock of [...clients]) {
    try {
      sock.write(frame);
    } catch {
      clients.delete(sock);
      try { sock.destroy(); } catch { /* ignore */ }
    }
  }
}
