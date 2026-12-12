// Do not load Electron UI if the independent desktop cannot be verified.
if(process.platform==='win32'){
  const {spawnSync}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
  const env=process.env,started=Date.now();
  const result=env.WORKDESK_TEST_DESKTOP&&env.WORKDESK_PYTHON&&
    spawnSync(env.WORKDESK_PYTHON,[path.join(__dirname,'quiet_desktop.py'),'--verify',String(process.pid)],
      {windowsHide:true,stdio:['ignore','pipe','ignore'],timeout:6000,encoding:'utf8'});
  if(!result||result.status!==0){
    const detail=result?.stdout?.trim();
    const reason=!result?'environment':result.error?.code||(/^desktop-[a-z0-9-]+$/.test(detail)?detail:'verification-failed');
    try{fs.writeFileSync(env.WORKDESK_GUARD_REPORT,JSON.stringify({reason,ms:Date.now()-started}),{flag:'wx'})}catch{}
    process.exit(78);
  }
}
