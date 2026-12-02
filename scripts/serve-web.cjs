/* global __dirname */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../dist-web');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.ttf': 'font/ttf', '.png': 'image/png', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.woff2': 'font/woff2' };
// --lan also serves phones on the same Wi-Fi; --port picks another port.
const option = (name) => { const index = process.argv.indexOf(name); return index < 0 ? undefined : process.argv[index + 1]; };
const host = process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1';
http.createServer((req, res) => {
 let pathname;
 try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400).end(); return; }
 let file = path.resolve(root, '.' + pathname);
 if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
 if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
 res.setHeader('Content-Type', types[path.extname(file).toLowerCase()] || 'application/octet-stream');
 if (path.basename(file) === 'index.html') res.setHeader('Cache-Control', 'no-cache');
 fs.createReadStream(file).pipe(res);
}).listen(Number(option('--port') || process.env.WEB_PORT || 8081), host);
