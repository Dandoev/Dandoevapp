import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { stockBus, type StockUpdateEvent } from '@/lib/inventory';

export const dynamic = 'force-dynamic';

/**
 * GET /api/bikes/stream — Server-Sent Events stream of bike stock levels.
 * Sends an initial snapshot of all bikes, then pushes every `stock_updated`
 * event in real time to all connected browsers.
 */
export async function GET(req: NextRequest) {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // Stream closed
        }
      };

      try {
        const bikes = await prisma.bike.findMany({
          select: { id: true, name: true, stockQuantity: true, availability: true, updatedAt: true },
        });
        send('snapshot', {
          updates: bikes.map((b) => ({
            bikeId: b.id,
            name: b.name,
            stockQuantity: b.stockQuantity,
            availability: b.availability,
            updatedAt: b.updatedAt.toISOString(),
          })),
        });
      } catch {
        // Initial snapshot best-effort
      }

      const onUpdate = (u: StockUpdateEvent) => {
        send('stock_updated', { updates: [u] });
      };
      stockBus.on('stock_updated', onUpdate);

      const keepAlive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': keepalive\n\n'));
        } catch {
          clearInterval(keepAlive);
        }
      }, 25_000);

      const cleanup = () => {
        clearInterval(keepAlive);
        stockBus.off('stock_updated', onUpdate);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      req.signal.addEventListener('abort', cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
