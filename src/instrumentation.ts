import logger from './lib/logger';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      logger.info('Starting background workers via instrumentation...');
      const { startWorkers } = await import('./lib/workers');
      startWorkers();
    } catch (e) {
      console.error('Failed to start background workers in instrumentation:', e);
    }
    try {
      // Rider operations: bike + cabinet TCP gateway (one API instance only), or just the swap sweep.
      const gw = await import('./lib/ops/gateway');
      if (process.env.IOT_GATEWAY_ENABLED === 'true') gw.startGateway();
      else gw.startSweepOnly();
    } catch (e) {
      console.error('Failed to start the device gateway:', e);
    }
  }
}
