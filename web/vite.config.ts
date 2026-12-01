import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoDataDir = path.resolve(__dirname, '../data');
const distDir = path.resolve(__dirname, 'dist');

function copyDirRecursive(srcDir: string, destDir: string) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(src, dst);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dst);
    }
  }
}

function linkataDataAssetsPlugin(): Plugin {
  const staticMap: Record<string, { file: string; contentType: string }> = {
    '/vectors.lkv': {
      file: path.join(repoDataDir, 'vectors.lkv'),
      contentType: 'application/octet-stream',
    },
    '/puzzles.json': {
      file: path.join(repoDataDir, 'puzzles.json'),
      contentType: 'application/json; charset=utf-8',
    },
    '/daily.json': {
      file: path.join(repoDataDir, 'daily-site', 'daily.json'),
      contentType: 'application/json; charset=utf-8',
    },
    '/schedule.json': {
      file: path.join(repoDataDir, 'daily-site', 'schedule.json'),
      contentType: 'application/json; charset=utf-8',
    },
  };

  return {
    name: 'linkata-data-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        const entry = staticMap[cleanUrl];
        if (!entry) {
          next();
          return;
        }
        if (!fs.existsSync(entry.file)) {
          res.statusCode = 404;
          res.end('Not found');
          return;
        }
        res.setHeader('Content-Type', entry.contentType);
        fs.createReadStream(entry.file).pipe(res);
      });
    },
    closeBundle() {
      fs.mkdirSync(distDir, { recursive: true });
      const vectorsSrc = path.join(repoDataDir, 'vectors.lkv');
      const puzzlesSrc = path.join(repoDataDir, 'puzzles.json');
      if (fs.existsSync(vectorsSrc)) {
        fs.copyFileSync(vectorsSrc, path.join(distDir, 'vectors.lkv'));
      }
      if (fs.existsSync(puzzlesSrc)) {
        fs.copyFileSync(puzzlesSrc, path.join(distDir, 'puzzles.json'));
      }
      copyDirRecursive(path.join(repoDataDir, 'daily-site'), distDir);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), linkataDataAssetsPlugin()],
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
});
