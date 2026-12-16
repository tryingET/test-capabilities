// Stop offline reader tests on writes, traversal, config, receipts, subprocess or network access.
export const deny = `data:text/javascript,${encodeURIComponent(`
  import child from 'node:child_process';
  import fs from 'node:fs';
  import net from 'node:net';
  import dns from 'node:dns';
  import {syncBuiltinESMExports} from 'node:module';
  function deny(){process.exit(84)}
  for(const name of ['spawn','exec','execFile','fork','spawnSync','execSync','execFileSync'])child[name]=deny;
  dns.lookup=dns.promises.lookup=dns.resolve=net.Socket.prototype.connect=globalThis.fetch=deny;
  for(const mod of [fs,fs.promises]) for (const key of Object.keys(mod)) {
    if (/^(writeFile|appendFile|rename|unlink|mkdir|rm|createWriteStream|truncate|readdir|chmod|mkdtemp)/.test(key)) mod[key]=deny;
    if (/^(readFile|stat|lstat|access|open)(Sync)?$/.test(key)) {
      const original=mod[key];
      mod[key]=function(file,flags,...args){
        if(String(file).split('/').some(part=>['test-capabilities.yaml','receipts'].includes(part) || part.endsWith('.suite')))deny();
        if(key.startsWith('open') && (typeof flags==='string'?flags!=='r':flags&(fs.constants.O_WRONLY|fs.constants.O_RDWR|fs.constants.O_CREAT|fs.constants.O_TRUNC)))deny();
        return original.call(this,file,flags,...args);
      };
    }
  }
  syncBuiltinESMExports();
`)}`;
