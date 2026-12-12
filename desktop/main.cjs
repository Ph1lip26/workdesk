const {app,BrowserWindow,Tray,Menu,dialog,ipcMain,shell,nativeImage,nativeTheme} = require('electron');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {trusted,safeExternal,loadConfig,saveConfig,request}=require('./platform.cjs');
const {brandFile}=require('./branding.cjs');
const appearance=require('./appearance.cjs');
if(process.env.WORKDESK_HOME)app.setPath('userData',path.resolve(process.env.WORKDESK_HOME));
else if(process.platform==='darwin')app.setPath('userData',path.join(app.getPath('appData'),'workdesk'));
const mac=process.platform==='darwin'?require('./mac-platform.cjs'):null;
const home=app.getPath('userData');
let appearancePreference=appearance.read(home);
const setupURL=require('node:url').pathToFileURL(path.join(__dirname,'setup.html')).href;
let window,tray,origin='',backend=null,quitting=false,quitPending=false,startup;
let managementToken='';
const profileKey=()=>crypto.createHash('sha256').update(JSON.stringify([home,loadConfig(home)?.vault_path])).digest('hex');
async function visitExternal(url){
  if(!safeExternal(url))return;
  const dest=new URL(url);
  if(!['www.douyin.com','douyin.com'].includes(dest.host)){
    const choice=await dialog.showMessageBox(window,{message:'在外部浏览器打开？',detail:dest.origin,buttons:['取消','打开'],defaultId:0,cancelId:0});
    if(choice.response!==1)return;
  }
  await shell.openExternal(url);
}
const locked=app.requestSingleInstanceLock();
if(!locked)app.quit();
else {
  app.on('second-instance',()=>show());
  app.on('activate',()=>show());
  if(mac)process.on('SIGTERM',()=>{if(window&&!window.isDestroyed())void quit();else app.quit()});
  if(mac)app.on('before-quit',event=>{
    if(!quitting&&window&&!window.isDestroyed()){event.preventDefault();void quit()}
  });
  startup=app.whenReady().then(create);startup.catch(fail);
  // Closing is not exit; tasks remain in the independent local service.
  app.on('window-all-closed',()=>{});
}
function announceOpen(){if(window&&!window.webContents.isDestroyed())window.webContents.send('workdesk:opened')}
function show(){if(window){window.show();if(window.isMinimized())window.restore();window.focus();announceOpen()}}
function bundle(){return app.isPackaged?path.join(process.resourcesPath,'backend'):path.join(__dirname,'../backend')}
function runtime(){return app.isPackaged?path.join(process.resourcesPath,'runtime'):path.join(__dirname,'../build/runtime')}
function python(){return process.env.WORKDESK_PYTHON || path.join(runtime(),process.platform==='win32'?'python.exe':'bin/python3')}
function fail(e){fs.mkdirSync(home,{recursive:true});fs.appendFileSync(path.join(home,'desktop.log'),`${new Date().toISOString()} ${e.message}\n`);dialog.showErrorBox('Workdesk',`${e.message}\n已有私人数据保留。`)}
async function create(){
  const defaultIcon=path.join(__dirname,'../assets/icon.png');
  let icon=nativeImage.createFromPath(brandFile(home,defaultIcon));
  if(icon.isEmpty())icon=nativeImage.createFromPath(defaultIcon);
  const colors=appearance.palette(appearance.resolve(appearancePreference,nativeTheme.shouldUseDarkColors));
  window=new BrowserWindow({width:1180,height:760,minWidth:800,minHeight:560,title:'Workdesk · 个人工作台',backgroundColor:colors.color,
    titleBarStyle:'hidden',...(process.platform!=='darwin'?{titleBarOverlay:colors}:{trafficLightPosition:{x:14,y:13}}),
    icon,webPreferences:{...(mac&&process.env.WORKDESK_OFFLINE_PREVIEW==='1'?{additionalArguments:['--workdesk-preview']}:{}),preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,devTools:false}});
  window.on('close',e=>{if(!quitting){e.preventDefault();window.hide()}});
  window.webContents.on('will-prevent-unload',()=>reportPendingEditor());
  window.on('show',announceOpen);window.on('restore',announceOpen);
  const paintWindow=mode=>{
    if(!window||window.isDestroyed())return;
    const colors=appearance.palette(appearance.resolve(mode,nativeTheme.shouldUseDarkColors));
    window.setBackgroundColor(colors.color);
    if(process.platform!=='darwin')window.setTitleBarOverlay(colors);
  };
  nativeTheme.on('updated',()=>{if(appearancePreference==='system')paintWindow(appearancePreference)});
  window.webContents.session.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));
  window.webContents.session.setPermissionCheckHandler(()=>false);
  window.webContents.session.on('will-download',e=>e.preventDefault());
  window.webContents.on('will-navigate',(e,url)=>{if(url===setupURL || (origin&&trusted(url,origin)))return;e.preventDefault();void visitExternal(url).catch(()=>{})});
  window.webContents.setWindowOpenHandler(({url})=>{void visitExternal(url).catch(()=>{});return {action:'deny'}});
  const settings=async()=>{show();try{
    if(mac&&process.env.WORKDESK_OFFLINE_PREVIEW==='1')throw Error('离线预览使用独立测试目录。连接个人知识库请使用完整构建版。');
    await ensureNoEditor();if(!await idle())throw Error('有任务或后台状态未确认，请稍后再改设置。');await ensureNoEditor();await window.loadURL(setupURL)}catch(e){dialog.showMessageBox(window,{message:e.message})}};
  if(mac){
    app.dock?.setIcon(icon);
    require('electron').powerMonitor.on('resume',()=>{if(window?.isVisible())announceOpen()});
  }
  tray=new Tray(icon.resize({width:20,height:20}));tray.setToolTip('Workdesk · 个人工作台');tray.on('double-click',show);
  tray.setContextMenu(Menu.buildFromTemplate([{label:'打开工作台',click:show},{label:'重新加载界面',click:async()=>{show();try{await ensureNoEditor();window.webContents.reload()}catch{reportPendingEditor()}}},
    {label:'设置',click:settings},
    {type:'separator'},{label:'彻底退出（不打断任务）',click:quit}]));
  Menu.setApplicationMenu(mac?Menu.buildFromTemplate(mac.menu({show,settings,quit,navigate:id=>{
    show();
    if(origin&&trusted(window.webContents.getURL(),origin))window.webContents.send('workdesk:navigate',id);
  }})):null);
  const authorizeAppearance=e=>{if(e.sender!==window.webContents||e.senderFrame!==window.webContents.mainFrame||(e.senderFrame?.url!==setupURL&&!(origin&&trusted(e.senderFrame?.url,origin))))throw Error('只允许本机工作台修改外观')};
  ipcMain.handle('personal:open',async(e,pack,password)=>{
    if(!origin||e.sender!==window.webContents||e.senderFrame!==window.webContents.mainFrame||!trusted(e.senderFrame.url,origin))throw Error('仅限工作台窗口');
    return require('./private-backup.cjs').open(pack,password);
  });
  ipcMain.handle('personal:export',async(e,digest,password)=>{
    if(!origin||e.sender!==window.webContents||e.senderFrame!==window.webContents.mainFrame||!trusted(e.senderFrame.url,origin))throw Error('仅限工作台窗口');
    const result=await dialog.showSaveDialog(window,{title:password?'保存加密备份':'保存私人备份（明文）',defaultPath:'Workdesk-personal-'+new Date().toISOString().slice(0,10)+'.json',filters:[{name:'Workdesk JSON',extensions:['json']}]});
    if(result.canceled||!result.filePath)return false;
    if(path.extname(result.filePath).toLowerCase()!=='.json')throw Error('请选择新的 JSON 文件');
    const raw=await request(origin,'/api/desk_export',await getToken(),'{}'),data=JSON.parse(raw);
    if(data.format!=='workdesk-personal/1'||Buffer.byteLength(raw)>4*1024*1024)throw Error('备份超过上限或格式不符');
    const text=JSON.stringify(data);
    if(crypto.createHash('sha256').update(text).digest('hex')!==digest)throw Error('数据在预览后变化，请重新查看导出清单');
    const content=password===null?text:await require('./private-backup.cjs').seal(text,password);
    try{await fs.promises.writeFile(result.filePath,content,{flag:'wx',mode:0o600})}catch(err){if(err.code==='EEXIST')throw Error('为保护旧备份，请使用新文件名');throw err}return true;
  });
  ipcMain.handle('appearance:get',e=>{authorizeAppearance(e);return appearance.read(home)});
  ipcMain.handle('appearance:apply',(e,mode)=>{
    authorizeAppearance(e);if(!appearance.valid(mode))throw Error('无效的外观模式');
    appearancePreference=mode;paintWindow(mode);
    return {ok:true};
  });
  ipcMain.handle('settings:get',(e)=>{authorizeSetup(e);const c=loadConfig(home);return mac?mac.suggestTools(c):c});
  ipcMain.handle('settings:choose',async(e,kind)=>{
    authorizeSetup(e);if(!['vault_path','codex_path','obsidian_path','media_path'].includes(kind))throw Error('不支持的路径类型');
    const r=await dialog.showOpenDialog(window,{properties:[kind.endsWith('_path')&&['vault_path','media_path'].includes(kind)?'openDirectory':'openFile']});
    if(r.canceled)return '';
    const file=r.filePaths[0];
    if(!mac||!['codex_path','obsidian_path'].includes(kind))return file;
    const tool=mac.resolveTool(kind,file);
    if(!tool)throw Error('未找到可执行的命令行工具。请选择对应的 .app 或已安装的命令行文件。');
    return tool;
  });
  ipcMain.handle('settings:save',async(e,input)=>{
    authorizeSetup(e);
    try{
      const c={};for(const k of ['vault_path','codex_path','obsidian_path','media_path','hf_endpoint'])c[k]=typeof input?.[k]==='string'?input[k].trim():'';
      if(!path.isAbsolute(c.vault_path) || !fs.statSync(c.vault_path).isDirectory())throw Error('请选择有效知识库文件夹');
      for(const dir of ['处理文件','原始资料'])if(!fs.existsSync(path.join(c.vault_path,dir)))throw Error(`知识库缺少「${dir}」目录；请先确认知识库结构`);
      for(const k of ['codex_path','obsidian_path']){
        if(!c[k])continue;
        if(mac)c[k]=mac.resolveTool(k,c[k]);
        if(!path.isAbsolute(c[k])||!fs.statSync(c[k]).isFile())throw Error('外部程序路径无效');
      }
      if(c.media_path){if(!path.isAbsolute(c.media_path)||!fs.statSync(c.media_path).isDirectory())throw Error('素材目录无效');const rel=path.relative(fs.realpathSync(c.vault_path),fs.realpathSync(c.media_path));if(rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel))throw Error('私人素材目录不能放在知识库内部')}
      if(c.hf_endpoint&&!['https://hf-mirror.com'].includes(c.hf_endpoint))throw Error('下载来源无效');
      if(!await idle())throw Error('任务未完成，不能切换配置');
      const previous=loadConfig(home);
      if(previous.vault_path)saveConfig(home,previous,'config.last-good.json');
      await stopBackend();saveConfig(home,c);
      try{await startBackend()}catch(error){
        if(previous.vault_path){
          saveConfig(home,previous);
          throw Error('新配置未能启动，已恢复上次配置；请重新打开工作台。'+error.message);
        }
        throw error;
      }
      saveConfig(home,c,'config.last-good.json');return {ok:true};
    }catch(err){return {ok:false,error:err.message}}
  });
  const config=loadConfig(home);
  if(config.vault_path){
    await startBackend();
    saveConfig(home,config,'config.last-good.json');
  }else await window.loadURL(setupURL);
}
function authorizeSetup(e){if(e.sender!==window.webContents || e.senderFrame!==window.webContents.mainFrame || e.senderFrame?.url!==setupURL)throw Error('只允许本机设置页使用此接口')}
function reportPendingEditor(){dialog.showMessageBox(window,{message:'有尚未保存或正在保存的编辑，请先回到表单处理。'})}
async function ensureNoEditor(){
  if(!origin||!trusted(window.webContents.getURL(),origin))return;
  if(await window.webContents.executeJavaScript("typeof hasPendingEditor !== 'function' || hasPendingEditor()"))throw Error('请先保存或明确放弃当前编辑。');
}
async function getToken(){if(!managementToken)throw Error('后台未验证');return managementToken}
async function idle(){
  if(!origin)return true;
  try{return JSON.parse(await request(origin,'/api/idle',await getToken())).idle===true}catch{return false}
}
async function stopBackend(){if(!origin)return;try{await request(origin,'/health')}catch{throw Error('后台状态暂时无法确认，未停止服务。')}await request(origin,'/api/shutdown',await getToken(),'{}');for(let n=0;n<30;n++){try{await request(origin,'/health');await new Promise(r=>setTimeout(r,200))}catch(e){if(e.code==='ECONNREFUSED'){origin='';return}}}throw Error('后台仍在退出，没有强制终止它')}
async function startBackend(){
  fs.mkdirSync(home,{recursive:true});
  const stateFile=path.join(home,'backend.json');
  let previous;
  try{
    const s=JSON.parse(fs.readFileSync(stateFile,'utf8'));
    if(Number.isInteger(s.port)&&s.port>0&&s.port<65536){
      const candidate='http://127.0.0.1:'+s.port,health=JSON.parse(await request(candidate,'/health'));
      if(health.service==='workdesk'&&health.instance===s.instance)previous={s,candidate,health};
    }
  }catch{}
  if(previous){
    const {s,candidate,health}=previous;
    if(health.protocol!==2||s.profile!==profileKey()||!s.manager)throw Error('后台版本或知识库绑定有变化，请等任务结束并正常退出旧版后重开');
    managementToken=s.manager;origin=candidate;await window.loadURL(origin);return;
  }
  managementToken=crypto.randomBytes(32).toString('hex');
  const port=await new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})});
  const instance=crypto.randomUUID();origin=`http://127.0.0.1:${port}`;
  const env={...process.env,WORKDESK_HOME:home,WORKDESK_CONFIG:path.join(home,'config.json'),WORKDESK_INSTANCE:instance,WORKDESK_MANAGER:managementToken,
    PLAYWRIGHT_BROWSERS_PATH:path.join(runtime(),'browsers'),PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'};
  if(mac){
    env.PATH=['/opt/homebrew/bin','/usr/local/bin',env.PATH].filter(Boolean).join(path.delimiter);
    delete env.PYTHONHOME;delete env.PYTHONPATH;env.PYTHONNOUSERSITE='1';
  }
  for(const k of Object.keys(env))if(/^(OPENAI_|DEEPSEEK_|GH_TOKEN$|GITHUB_TOKEN$)/.test(k))delete env[k];
  const log=fs.openSync(path.join(home,'backend.log'),'a');
  backend=spawn(python(),[path.join(bundle(),'server.py'),'--port',String(port)],{cwd:bundle(),env,windowsHide:true,detached:true,stdio:['ignore',log,log]});
  backend.on('error',fail);backend.unref();fs.closeSync(log);
  fs.writeFileSync(stateFile,JSON.stringify({port,instance,pid:backend.pid,manager:managementToken,profile:profileKey()}),{mode:0o600});
  for(let n=0;n<100;n++){
    await new Promise(r=>setTimeout(r,250));
    try{const h=JSON.parse(await request(origin,'/health'));if(h.protocol===2&&h.service==='workdesk'&&h.instance===instance){await window.loadURL(origin);return}}catch{}
  }
  throw Error('后台启动失败，请查看本机 backend.log；可从托盘设置检查路径');
}
async function quit(){
  if(quitting||quitPending)return;
  quitPending=true;
  let lockedView=false;
  try{
    await ensureNoEditor();
    if(!await idle())throw Error('有待处理任务或后台状态未确认；关闭窗口会让任务继续。');
    if(origin&&trusted(window.webContents.getURL(),origin)){
      // Check and freeze in one renderer task so no new draft can start during backend shutdown.
      lockedView=await window.webContents.executeJavaScript("typeof hasPendingEditor==='function'&&!hasPendingEditor()&&(document.body.inert=true)");
      if(!lockedView)throw Error('请先保存或明确放弃当前编辑。');
    }
    await stopBackend();quitting=true;tray?.destroy();app.quit();
  }catch(e){
    if(lockedView)await window.webContents.executeJavaScript('document.body.inert=false').catch(()=>{});
    show();dialog.showMessageBox(window,{message:e.message});
  }finally{quitPending=false}
}
// Main-process only: the renderer receives no test, process, or filesystem bridge.
module.exports={get startup(){return startup},get window(){return window},get origin(){return origin},idle,stopBackend,quit,show};
