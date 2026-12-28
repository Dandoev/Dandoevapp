// ============================================================
// Device gateway: two TCP servers and a 2-second loop, run inside the API process
// (started from instrumentation.ts when IOT_GATEWAY_ENABLED=true).
//
//   OMNI_TCP_PORT  (default 9679)  Omni IoT bike devices, *SCOR … # lines
//   TOWER_TCP_PORT (default 9680)  China Tower swap cabinets, JSON objects
//
// The loop pushes queued commands (lock / unlock / locate / position, door opens),
// expires unanswered ones, runs the swap sweep, and marks silent devices offline.
// ============================================================
import net from 'net';
import prisma from '../prisma';
import logger from '../logger';
import { handleOmni, omniDisconnected, parseOmniLine, pendingOmniLines } from './omni';
import { expireTowerCommands, handleTower, JsonStream, pendingTowerCommands, towerDisconnected } from './tower';
import { sweepSwaps } from './swap-engine';
import { syncYunku } from './yunku-cabinets';
import { sweepTrips } from './trips';
import { sweepAutoLock } from './rider-control';
import { sweepFalls } from './emergency';
import { sweepServiceReminders } from './service';

const g = globalThis as unknown as { __dandoGateway?: boolean };
const bikes = new Map<string, net.Socket>(); // imei → socket
const cabinets = new Map<string, net.Socket>(); // cabinetId → socket
const OMNI_PREFIX = Buffer.from([0xff, 0xff]);

function sendOmni(sock: net.Socket, line: string) {
  sock.write(Buffer.concat([OMNI_PREFIX, Buffer.from(line + '\n', 'ascii')]));
}

function omniServer(port: number) {
  const srv = net.createServer((sock) => {
    sock.setKeepAlive(true, 60_000);
    sock.setTimeout(15 * 60_000); // heartbeats are every 4 min by default
    let buf = '';
    let imei: string | null = null;
    sock.on('data', async (chunk) => {
      buf += chunk.toString('latin1');
      if (buf.length > 64 * 1024) buf = '';
      let end: number;
      while ((end = buf.indexOf('#')) >= 0) {
        const raw = buf.slice(0, end + 1);
        buf = buf.slice(end + 1);
        const msg = parseOmniLine(raw);
        if (!msg) continue;
        if (imei !== msg.imei) {
          if (imei) bikes.delete(imei);
          imei = msg.imei;
          const old = bikes.get(imei);
          if (old && old !== sock) old.destroy();
          bikes.set(imei, sock);
        }
        try {
          for (const line of await handleOmni(msg)) sendOmni(sock, line);
        } catch (e) {
          logger.error({ e: (e as Error).message, imei, cmd: msg.cmd }, 'Omni message failed');
        }
      }
    });
    const close = () => {
      if (imei && bikes.get(imei) === sock) {
        bikes.delete(imei);
        omniDisconnected(imei).catch(() => {});
      }
    };
    sock.on('timeout', () => sock.destroy());
    sock.on('error', () => {});
    sock.on('close', close);
  });
  srv.on('error', (e) => logger.error({ e: e.message, port }, 'Omni TCP server error'));
  srv.listen(port, () => logger.info({ port }, 'Omni bike gateway listening'));
}

function towerServer(port: number) {
  const srv = net.createServer((sock) => {
    sock.setKeepAlive(true, 30_000);
    sock.setTimeout(5 * 60_000); // reports every 30 s
    const stream = new JsonStream();
    let cabinetId: string | null = null;
    let queue = Promise.resolve();
    sock.on('data', (chunk) => {
      const msgs = stream.push(chunk.toString('utf8'));
      // Keep order per connection: door reports must be handled one after another.
      queue = queue.then(async () => {
        for (const m of msgs) {
          try {
            const r = await handleTower(m, cabinetId);
            if (!r.cabinetId) { for (const x of r.replies) sock.write(JSON.stringify(x)); sock.end(); return; }
            if (cabinetId !== r.cabinetId) {
              cabinetId = r.cabinetId;
              const old = cabinets.get(cabinetId);
              if (old && old !== sock) old.destroy();
              cabinets.set(cabinetId, sock);
            }
            for (const x of r.replies) sock.write(JSON.stringify(x));
          } catch (e) {
            logger.error({ e: (e as Error).message, msgType: m.msgType }, 'Cabinet message failed');
          }
        }
      });
    });
    sock.on('timeout', () => sock.destroy());
    sock.on('error', () => {});
    sock.on('close', () => {
      if (cabinetId && cabinets.get(cabinetId) === sock) {
        cabinets.delete(cabinetId);
        towerDisconnected(cabinetId).catch(() => {});
      }
    });
  });
  srv.on('error', (e) => logger.error({ e: e.message, port }, 'Cabinet TCP server error'));
  srv.listen(port, () => logger.info({ port }, 'Cabinet gateway listening'));
}

let bikesSweptAt = 0, remindersSweptAt = 0;
/** Rides left open and auto-locks (every 30 s); service reminders (every hour). */
async function sweepBikes() {
  const now = Date.now();
  if (now - bikesSweptAt < 30_000) return;
  bikesSweptAt = now;
  await sweepTrips(now);
  await sweepAutoLock(now);
  await sweepFalls(now);
  if (now - remindersSweptAt < 3600_000) return;
  remindersSweptAt = now;
  await sweepServiceReminders(now);
}

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const lines = await pendingOmniLines([...bikes.keys()]);
    for (const [imei, ls] of Object.entries(lines)) {
      const s = bikes.get(imei);
      if (s) for (const l of ls) sendOmni(s, l);
    }
    const cmds = await pendingTowerCommands([...cabinets.keys()]);
    for (const [id, ms] of Object.entries(cmds)) {
      const s = cabinets.get(id);
      if (s) for (const m of ms) s.write(JSON.stringify(m));
    }
    await expireTowerCommands();
    await sweepSwaps();
    void syncYunku(); // once a minute; its own pace, so a slow answer holds nothing up
    await sweepBikes();
    // Anything silent for 10 min is offline, whatever the socket says.
    const cutoff = new Date(Date.now() - 10 * 60_000);
    await prisma.opsDevice.updateMany({ where: { online: true, lastSeenAt: { lt: cutoff } }, data: { online: false } });
    await prisma.opsCabinet.updateMany({ where: { online: true, simulated: false, lastSeenAt: { lt: cutoff } }, data: { online: false } });
  } catch (e) {
    logger.error({ e: (e as Error).message }, 'Gateway tick failed');
  } finally {
    ticking = false;
  }
}

export function startGateway() {
  if (g.__dandoGateway) return;
  g.__dandoGateway = true;
  omniServer(Number(process.env.OMNI_TCP_PORT || 9679));
  towerServer(Number(process.env.TOWER_TCP_PORT || 9680));
  setInterval(tick, 2000).unref();
}

/** Without the gateway (e.g. local dev), still keep simulated swaps, Yunku cabinets and timeouts moving. */
export function startSweepOnly() {
  if (g.__dandoGateway) return;
  g.__dandoGateway = true;
  setInterval(() => { sweepSwaps().catch(() => {}); void syncYunku(); }, 3000).unref();
}
