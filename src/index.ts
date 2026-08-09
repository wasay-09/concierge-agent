import { config } from './config.js';
import { buildApp } from './server.js';

async function main(): Promise<void> {
  const app = await buildApp({ logger: true });

  const shutdown = async (signal: string): Promise<void> => {
    process.stdout.write(`\n${signal} received, shutting down\n`);
    await app.server.close();
    app.db.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.server.listen({ port: config.port, host: config.host });

  process.stdout.write(
    [
      '',
      `  concierge-agent listening on http://localhost:${config.port}`,
      `  provider:   ${app.provider.name}${config.demoMode ? ' (DEMO_MODE — no API key required)' : ''}`,
      `  retriever:  ${app.retriever.name}`,
      `  admin UI:   http://localhost:${config.port}/admin.html`,
      `  widget:     <script src="http://localhost:${config.port}/widget.js" data-tenant="marina-bay-dental"></script>`,
      '',
    ].join('\n'),
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`failed to start: ${String(error)}\n`);
  process.exit(1);
});
