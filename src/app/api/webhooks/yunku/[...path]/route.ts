// ============================================================
// Updates from Yunku's swap cabinets (form posts):
//
//   POST /api/webhooks/yunku/swap/<swap id>/<token>   steps (type 3, 4, 5) and the final result of one swap
//   POST /api/webhooks/yunku/card/<token>             an NFC card tapped on a cabinet
//
// The token proves the caller was given the address (each swap has its own). With Yunku's
// public key saved in Admin → Integrations, the signature is required too; without it, a
// final result is only a nudge: the result itself is read back from Yunku before it counts.
// ============================================================
import { after, NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/api-handler';
import { checkRateLimit } from '@/lib/rate-limiter';
import logger from '@/lib/logger';
import { onCardTap } from '@/lib/ops/card-swap';
import { followYunku, onYunkuResult, onYunkuStep } from '@/lib/ops/swap-engine';
import { callbackToken, swapReport, tokenMatches, verifyYunkuCallback, yunkuConfig } from '@/lib/ops/yunku';

const log = logger.child({ route: 'webhooks/yunku' });
const answer = (ok: boolean, status = 200) => NextResponse.json({ code: ok ? 200 : 0, msg: ok ? 'success' : 'refused' }, { status });

async function fieldsOf(req: NextRequest): Promise<Record<string, string>> {
  const raw = await req.text();
  if (raw.length > 20_000) return {};
  if ((req.headers.get('content-type') ?? '').includes('json') || raw.trim().startsWith('{')) {
    try {
      const j = JSON.parse(raw);
      return j && typeof j === 'object' ? Object.fromEntries(Object.entries(j).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])) : {};
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const [kind, ...rest] = (await ctx.params).path;
  const token = rest.at(-1) ?? '';
  const swapId = kind === 'swap' && rest.length === 2 ? rest[0] : null;
  if (!swapId && !(kind === 'card' && rest.length === 1)) return answer(false, 404);
  const cfg = await yunkuConfig();
  if (!cfg) return answer(false, 503);
  if (!tokenMatches(token, callbackToken(cfg.appKey, swapId ? `swap:${swapId}` : 'card'))) {
    const rl = await checkRateLimit(`yunku-callback:${getClientIp(req)}`, { maxRequests: 30, windowSeconds: 600 });
    log.warn({ kind }, 'Yunku callback with a wrong token');
    return answer(false, rl.allowed ? 401 : 429);
  }
  const f = await fieldsOf(req);
  if (cfg.publicKey && !verifyYunkuCallback(f, cfg.publicKey)) {
    log.warn({ kind }, 'Yunku callback with a wrong signature');
    return answer(false, 401);
  }

  try {
    if (!swapId) {
      // Answer now: starting a swap takes a few calls back to Yunku.
      after(() => onCardTap(f).catch((e) => log.error({ e: (e as Error).message }, 'Card tap failed')));
      return answer(true);
    }
    const report = swapReport(f);
    if (report.finishResult) {
      if (cfg.publicKey) await onYunkuResult(swapId, report);
      else await followYunku(swapId, 0);
    } else {
      await onYunkuStep(swapId, Number(f.type), report);
    }
    return answer(true);
  } catch (e) {
    log.error({ e: (e as Error).message, swapId }, 'Yunku callback failed');
    return answer(false, 500); // so it is sent again
  }
}
