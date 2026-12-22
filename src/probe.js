'use strict';
// On-demand HTTP check of a local port. Only runs when the user opens a server's details,
// so dev servers are never poked in the background.
const http = require('http');

function probePort(port) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const done = (o) => resolve({ port, ms: Date.now() - t0, ...o });
    const req = http.request({ host: 'localhost', port, path: '/', method: 'GET', headers: { accept: 'text/html,*/*', 'user-agent': 'server-controller-check' }, timeout: 2500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 16384) res.destroy(); });
      const finish = () => {
        const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body);
        done({ http: true, status: res.statusCode, title: m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 120) : null, server: res.headers['x-powered-by'] || res.headers.server || null, location: res.headers.location || null });
      };
      res.on('end', finish); res.on('close', finish);
    });
    req.on('timeout', () => { req.destroy(); done({ http: false, error: 'No answer within 2.5s' }); });
    req.on('error', (e) => done({ http: false, error: e.code === 'ECONNRESET' ? 'Not an HTTP port' : e.message }));
    req.end();
  });
}
module.exports = { probePort };
