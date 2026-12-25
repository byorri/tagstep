// Docker HEALTHCHECK: the server answers /api/health inside the container (ADR 0008).
import http from 'node:http';

const port = Number(process.env.LERNPILOT_PORT ?? 8080);
const req = http.get(
  { host: '127.0.0.1', port, path: '/api/health', headers: { host: 'localhost' }, timeout: 4000 },
  (res) => {
    let body = '';
    res.on('data', (d) => {
      body += d;
    });
    res.on('end', () => process.exit(res.statusCode === 200 && body.includes('"ok":true') ? 0 : 1));
  },
);
req.on('timeout', () => req.destroy(new Error('keine Antwort nach 4 s')));
req.on('error', (e) => {
  console.error(`healthcheck: ${e.message}`);
  process.exit(1);
});
