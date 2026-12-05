// Runs Signal on your laptop with the real AI, the way Vercel runs it: static files plus the /api functions.
// Keys come from .env.local in the repo folder (never committed). Usage: npm run dev, then open http://localhost:3000
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root); // the API code loads prompts/ relative to the working folder

// Load KEY=value lines from .env.local into process.env
const envFile = path.join(root, '.env.local');
if (!existsSync(envFile)) {
  console.error('Missing .env.local. Copy .env.local.example to .env.local and fill in your keys.');
  process.exit(1);
}
for (const line of readFileSync(envFile, 'utf8').split('\n')) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m && !line.trim().startsWith('#')) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const missing = ['GEMINI_API_KEY', 'ASSEMBLYAI_API_KEY', 'APP_PASSCODE'].filter((k) => !process.env[k] || /^paste|^choose/i.test(process.env[k]));
if (missing.length) console.warn('Not set yet in .env.local: ' + missing.join(', ') + '. The app will say so when you open it.');

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.md': 'text/markdown', '.txt': 'text/plain', '.wav': 'audio/wav' };
const handlers = {};
async function handler(name) {
  if (!handlers[name]) handlers[name] = (await import(pathToFileURL(path.join(root, 'api', name + '.js')).href)).POST;
  return handlers[name];
}

const port = Number(process.env.PORT || 3000);
http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  try {
    const api = url.pathname.match(/^\/api\/(auth|token|prepare|analyze)$/);
    if (api) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const ctl = new AbortController();
      res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
      const request = new Request(url, { method: req.method, headers: req.headers, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined, signal: ctl.signal });
      const response = await (await handler(api[1]))(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) for await (const part of response.body) res.write(part); // streams questions as they arrive
      res.end();
      return;
    }
    const file = path.join(root, decodeURIComponent(url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(root) || /[\\/]\.(env|git)/.test(file)) { res.writeHead(404); res.end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch (e) {
    if (e.code === 'ENOENT') { res.writeHead(404); res.end(); return; }
    if (e.name === 'AbortError') return;
    console.error(e);
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
}).listen(port, '127.0.0.1', () => console.log(`Signal is running at http://localhost:${port}`));
