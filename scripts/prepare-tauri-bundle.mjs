import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const bundleDir = path.join(rootDir, 'src-tauri', 'server-bundle');
const distSrc = path.join(rootDir, 'dist');
const distDest = path.join(bundleDir, 'dist');

if (!fs.existsSync(distSrc)) {
  console.error('Missing dist/ directory. Run "npm run build" first.');
  process.exit(1);
}

// Clean previous bundle contents while preserving .gitkeep
fs.mkdirSync(bundleDir, { recursive: true });
for (const entry of fs.readdirSync(bundleDir)) {
  if (entry === '.gitkeep') continue;
  fs.rmSync(path.join(bundleDir, entry), { recursive: true, force: true });
}

// 1. Bundle server.ts into a standalone CommonJS server
await esbuild.build({
  entryPoints: [path.join(rootDir, 'server.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: path.join(bundleDir, 'server.cjs'),
  external: ['better-sqlite3', 'vite'],
  logLevel: 'info',
});

// 2. Copy frontend build (dist/)
fs.cpSync(distSrc, distDest, { recursive: true });

// 3. Copy better-sqlite3 native addon and JS wrapper for current platform/arch
const sqliteSrc = path.join(rootDir, 'node_modules', 'better-sqlite3');
const sqliteDest = path.join(bundleDir, 'node_modules', 'better-sqlite3');
fs.mkdirSync(sqliteDest, { recursive: true });

for (const rel of ['package.json', 'lib']) {
  const srcPath = path.join(sqliteSrc, rel);
  if (fs.existsSync(srcPath)) {
    fs.cpSync(srcPath, path.join(sqliteDest, rel), { recursive: true });
  }
}

const buildReleaseSrc = path.join(sqliteSrc, 'build', 'Release', 'better_sqlite3.node');
if (fs.existsSync(buildReleaseSrc)) {
  const buildReleaseDest = path.join(sqliteDest, 'build', 'Release');
  fs.mkdirSync(buildReleaseDest, { recursive: true });
  fs.copyFileSync(buildReleaseSrc, path.join(buildReleaseDest, 'better_sqlite3.node'));
}

const prebuildName = `${process.platform}-${process.arch}.node`;
const prebuildSrc = path.join(sqliteSrc, 'prebuilds', prebuildName);
if (fs.existsSync(prebuildSrc)) {
  const prebuildsDest = path.join(sqliteDest, 'prebuilds');
  fs.mkdirSync(prebuildsDest, { recursive: true });
  fs.copyFileSync(prebuildSrc, path.join(prebuildsDest, prebuildName));
}

// 4. Copy Node.js runtime executable for offline standalone execution
const nodeExeName = process.platform === 'win32' ? 'node.exe' : 'node';
fs.copyFileSync(process.execPath, path.join(bundleDir, nodeExeName));

console.log(`Prepared Tauri offline server bundle in ${bundleDir}`);
