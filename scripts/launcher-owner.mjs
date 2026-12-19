import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

// 0: this copy already runs; 2: another EdgeView owns the port;
// 1: no identifiable EdgeView. The server holds its own runtime lock.
const owner = await new Promise(resolve => {
  const req = http.get({
    hostname: '127.0.0.1', port: 3901, path: '/api/health',
    agent: new http.Agent({ keepAlive: false }),
    headers: { Connection: 'close' },
  }, res => {
    if (res.statusCode !== 200) {
      res.destroy();
      resolve(1);
      return;
    }
    let data = '';
    res.setEncoding('utf8');
    res.on('error', () => resolve(1));
    res.on('aborted', () => resolve(1));
    res.on('data', chunk => {
      data += chunk;
      if (data.length > 65536) {
        req.destroy();
        resolve(1);
      }
    });
    res.on('end', () => {
      let health;
      try { health = JSON.parse(data); } catch { resolve(1); return; }
      if (health?.status !== 'ok' || health.app?.name !== 'edgeview') {
        resolve(1);
        return;
      }
      const reported = health.app.project_root;
      try {
        if (typeof reported !== 'string' || !path.isAbsolute(reported)) { resolve(2); return; }
        if (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(reported)) { resolve(2); return; }
        const canonical = value => {
          const real = fs.realpathSync.native(value);
          return process.platform === 'win32' ? real.toLowerCase() : real;
        };
        resolve(canonical(reported) === canonical(process.cwd()) ? 0 : 2);
      } catch { resolve(2); }
    });
  });
  const timer = setTimeout(() => { req.destroy(); resolve(1); }, 3000);
  req.once('error', () => resolve(1));
  req.once('close', () => clearTimeout(timer));
});
process.exitCode = owner;
