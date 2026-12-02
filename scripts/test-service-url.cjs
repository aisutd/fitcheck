/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/services/serviceUrl.js'), 'utf8')
  .replace(/^import .*$/gm, '').replace('export const behindGateway', 'const behindGateway').replace('export function', 'exports.serviceUrl = function');
function load(OS, hostUri, hostname, origin, env = {}) {
  const exports = {};
  vm.runInNewContext(source, { exports, location: hostname ? { hostname, origin: origin || `http://${hostname}:8080`, protocol: origin ? 'https:' : 'http:' } : undefined, Platform: { OS }, Constants: { expoConfig: hostUri === null ? null : { hostUri } }, process: { env } });
  return exports.serviceUrl;
}
assert.equal(load('ios', '192.168.1.20:8081')(undefined, 5050), 'http://192.168.1.20:5050', 'Expo Go on a phone or simulator reaches the computer serving the app');
assert.equal(load('ios', '127.0.0.1:8081')('', 8001), 'http://127.0.0.1:8001', 'A simulator on the same Mac uses that Mac');
assert.equal(load('ios', null)(undefined, 8787), 'http://localhost:8787', 'Falls back without a dev server');
assert.equal(load('web', null, 'localhost')(undefined, 5050), 'http://localhost:5050', 'A browser on this computer uses this computer');
assert.equal(load('web', null, 'x.example', 'https://x.example')(undefined, 8001), 'https://x.example/svc/8001', 'The public link goes through its gateway');
assert.equal(load('web', null, '192.168.1.20')(undefined, 8001), 'http://192.168.1.20:8001', 'Safari on an iPhone uses the computer it loaded the app from');
assert.equal(load('web', null, 'localhost', undefined, { EXPO_PUBLIC_SERVICES: 'gateway' })(undefined, 5001), 'http://localhost:8080/svc/5001', 'The Docker web container forwards /svc/<port> too');
assert.equal(load('ios', '192.168.1.20:8081')('https://example.com/', 5050), 'https://example.com', 'Explicit settings win');
console.log('Passed service address checks for Expo Go, simulator, browser and explicit settings.');
