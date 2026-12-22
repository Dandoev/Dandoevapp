// Production build wrapper (used by `npm run build` and by Render).
// Next.js requires NODE_ENV=production during `next build`. If a hosting dashboard
// (e.g. Render) or a copied .env sets NODE_ENV to "development"/"staging", React is
// loaded in the wrong mode and prerendering crashes with
// "Cannot read properties of null (reading 'useContext')". Force it here.
// EBIKE_LOW_RESOURCE_BUILD keeps Next.js to one CPU so the build fits small instances.
const { spawnSync } = require('node:child_process');

const env = { ...process.env, NODE_ENV: 'production', EBIKE_LOW_RESOURCE_BUILD: process.env.EBIKE_LOW_RESOURCE_BUILD ?? '1' };

// The TypeScript check in `next build` needs more than the 1 GB the running site is given
// (NODE_OPTIONS in the server's env). Give the build its own, larger limit; on a 2 GB server
// the 2 GB swap file covers the rest. Override with BUILD_HEAP_MB.
const heapMb = process.env.BUILD_HEAP_MB || '2560';
env.NODE_OPTIONS = `${(process.env.NODE_OPTIONS || '').replace(/--max-old-space-size=\d+/g, '').trim()} --max-old-space-size=${heapMb}`.trim();
const shell = process.platform === 'win32';

function run(cmd, args) {
  console.log(`[build] ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, { stdio: 'inherit', env, shell });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

run('npx', ['prisma', 'generate']);
run('npx', ['next', 'build']);
