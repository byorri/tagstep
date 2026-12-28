// Plays a program that guesses the password and sends every request from another address of 127.0.0.0/8 (ADR 0022):
//   node raten.mjs <port> <tries>
// Prints how often the server gave which answer, for example "401 x 10, 429 x 90".
import { request } from 'node:http';

const [port, tries] = process.argv.slice(2).map(Number);
const host = `localhost:${port}`;
const guess = (i) =>
  new Promise((resolve, reject) => {
    const body = JSON.stringify({ password: `geraten-${i}` });
    const headers = { host, origin: `http://${host}`, 'content-type': 'application/json', 'content-length': body.length };
    const localAddress = `127.0.${1 + (i >> 8)}.${i & 255}`;
    request({ host: '127.0.0.1', port, localAddress, path: '/api/login', method: 'POST', headers }, (r) => {
      r.resume();
      resolve(r.statusCode);
    })
      .on('error', reject)
      .end(body);
  });
const answers = {};
for (const status of await Promise.all(Array.from({ length: tries }, (_, i) => guess(i + 1))))
  answers[status] = (answers[status] ?? 0) + 1;
console.log(
  Object.entries(answers)
    .map(([status, n]) => `${status} x ${n}`)
    .join(', '),
);
