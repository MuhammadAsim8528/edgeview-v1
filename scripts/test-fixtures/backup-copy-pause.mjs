import fs from 'node:fs';
const copy=fs.copyFileSync;
let paused=false;
fs.copyFileSync=(source,destination,...options)=>{
  if(!paused){
    paused=true;
    fs.writeFileSync('.synthetic-backup-paused','ready');
    const wait=new Int32Array(new SharedArrayBuffer(4));
    const deadline=Date.now()+30000;
    while(!fs.existsSync('.synthetic-backup-release')){
      if(Date.now()>deadline) throw new Error('Synthetic backup pause deadline');
      Atomics.wait(wait,0,0,25);
    }
  }
  return copy(source,destination,...options);
};
