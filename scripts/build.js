// Production build wrapper.
// Next.js requires NODE_ENV=production during `next build`. If a hosting dashboard
// (e.g. Render) or a copied .env sets NODE_ENV to "development"/"staging", React is
// loaded in the wrong mode and prerendering crashes with
// "Cannot read properties of null (reading 'useContext')". Force it here.
const { spawnSync } = require('node:child_process');

const env = { ...process.env, NODE_ENV: 'production', EBIKE_LOW_RESOURCE_BUILD: '1' };
const shell = process.platform === 'win32';

function run(cmd, args) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', env, shell });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

// Keep the production schema in sync before Next.js bundles code that uses it.
// Render provides DATABASE_URL during the build; without this step Prisma Client
// can reference newly-added tables before they exist in the live database.
run('npx', ['prisma', 'migrate', 'deploy']);
run('npx', ['prisma', 'generate']);
run('npx', ['next', 'build']);
