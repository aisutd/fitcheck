// Loaded with "node -r": every server in this process and its Node children listens on this PC only.
const net = require('node:net');
const listen = net.Server.prototype.listen;
const HOST = '127.0.0.1';
net.Server.prototype.listen = function (...args) {
  const [first] = args;
  if (first && typeof first === 'object' && first.port !== undefined) args[0] = { ...first, host: HOST };
  else if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) {
    if (typeof args[1] === 'string') args[1] = HOST; else args.splice(1, 0, HOST);
  }
  return listen.apply(this, args);
};
const flag = `--require ${__filename.replace(/\\/g, '/')}`;
if (!(process.env.NODE_OPTIONS || '').includes(flag)) process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} ${flag}`.trim();
