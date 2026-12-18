import fs from 'node:fs';
fs.linkSync = () => { throw Object.assign(new Error('Synthetic filesystem without hard links'), { code:'ENOTSUP' }); };
