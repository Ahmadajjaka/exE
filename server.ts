import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { getDb } from './server/db.ts';
import { createApiRouter } from './server/routes.ts';

async function startServer() {
  // Initialize SQLite database & run migrations on startup
  getDb();

  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ extended: true, limit: '15mb' }));

  // Mount API routes
  app.use('/api', createApiRouter());

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = process.env.MAMO_DIST_DIR
    ? path.resolve(process.env.MAMO_DIST_DIR)
    : path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  const host = process.env.MAMO_DESKTOP === '1' ? '127.0.0.1' : '0.0.0.0';
  app.listen(port, host, () => {
    console.log(`MAMO HARDWARE Desktop Server running on http://${host}:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MAMO HARDWARE server:', err);
  process.exit(1);
});
