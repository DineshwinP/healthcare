import { buildCoreApiServer } from './server.js';

const port = Number.parseInt(process.env.CORE_API_PORT ?? '4000', 10);

async function main() {
  const { app } = await buildCoreApiServer();
  await app.listen({ port, host: '0.0.0.0' });
  process.stdout.write(`AarogyaTwin core-api listening on :${port}\n`);
}

main().catch((err) => {
  process.stderr.write(`Fatal core-api error: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
