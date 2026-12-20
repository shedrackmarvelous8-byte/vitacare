import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createVitecareStore } from './server/db/store.ts';
import { ensureDemoAccountSeeded } from './server/db/seedUser.ts';
import { createApiApp } from './server/app.ts';

async function startServer(): Promise<void> {
  let store = createVitecareStore();
  try {
    await ensureDemoAccountSeeded(store);
  } catch (err) {
    console.warn('Primary database initialization failed, falling back to local SnapshotStore:', err);
    store = createVitecareStore({ snapshotPath: path.resolve(process.cwd(), 'data', 'vitecare-store.json') });
    await ensureDemoAccountSeeded(store);
  }

  const app = createApiApp({ store });
  const httpServer = http.createServer(app);
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        // Attach Vite's WebSocket config to the Express HTTP server so middlewareMode
        // does not fall back to unreachable port 24678 and emit unhandled @vite/client errors.
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output missing. Run npm run build first.');
      }
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Vitecare 2.0 server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Vitecare 2.0 server:', err);
  process.exit(1);
});
