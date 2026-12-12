const test=require('node:test'),assert=require('node:assert/strict');
const {trusted,safeExternal}=require('../desktop/platform.cjs');
const fs=require('node:fs'),path=require('node:path');
test('Mac test target is separate and refuses wrong-host runtime packaging',()=>{
 const base=require('../package.json').build,mac=require('../electron-builder.mac.cjs');
 assert.equal(base.directories.output,'build/dist');assert.equal(mac.directories.output,'build/dist-mac');
 assert.equal(mac.mac.identity,'-');assert.equal(mac.mac.hardenedRuntime,false);
 assert.ok(mac.mac.artifactName.includes('TEST'));assert.ok(mac.extraResources.find(r=>r.to==='runtime').filter.includes('!**/site-packages/av/**'));
 if(process.platform!=='darwin'||process.arch!=='arm64')assert.throws(()=>mac.beforeBuild(),/macOS arm64/);
});
test('appearance is local, validated and has matching native palettes',()=>{
 const appearance=require('../desktop/appearance.cjs'),os=require('node:os');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workdesk-appearance-'));
 try{
  assert.equal(appearance.read(root),'night');
  for(const value of ['[]','bad','{"mode":[]}','{"mode":"unknown"}']){
   fs.writeFileSync(path.join(root,'appearance.json'),value);assert.equal(appearance.read(root),'night');
  }
  fs.writeFileSync(path.join(root,'appearance.json'),'{"mode":"day"}');assert.equal(appearance.read(root),'day');
  assert.equal(appearance.valid('system'),true);assert.equal(appearance.resolve('system',true),'night');assert.equal(appearance.resolve('system',false),'day');assert.equal(appearance.resolve('day',true),'day');assert.equal(appearance.valid('day'),true);assert.equal(appearance.valid('../night'),false);
 }finally{fs.rmSync(root,{recursive:true})}
 const main=fs.readFileSync(path.join(__dirname,'../desktop/main.cjs'),'utf8');
 assert.match(main,/width:1180,height:760,minWidth:800,minHeight:560/);
 assert.match(main,/sender!==window\.webContents/);assert.match(main,/authorizeAppearance\(e\)/);
 assert.match(main,/window\.on\('show',announceOpen\)/);assert.match(main,/window\.on\('restore',announceOpen\)/);
 assert.doesNotMatch(main,/nativeTheme\.themeSource\s*=/);assert.doesNotMatch(main,/window\.on\('focus',announceOpen\)/);
});
test('integrated chrome retains native controls and isolated renderer',()=>{
 const main=fs.readFileSync(path.join(__dirname,'../desktop/main.cjs'),'utf8');
  assert.match(main,/titleBarStyle:'hidden'/);assert.match(main,/titleBarOverlay:colors/);
  const appearance=require('../desktop/appearance.cjs');assert.equal(appearance.palette('night').color,'#131415');assert.equal(appearance.palette('day').color,'#f5f5f5');
 const preload=fs.readFileSync(path.join(__dirname,'../desktop/preload.cjs'),'utf8');
 assert.match(preload,/desktop-shell/);assert.doesNotMatch(preload,/executeJavaScript|insertCSS|sendSync|exposeInMainWorld\(['"](?:require|process|ipcRenderer)/);
});
test('only exact local service origin',()=>{
 const origin='http://127.0.0.1:12345';assert.equal(trusted(origin+'/',origin),true);
 for(const u of ['http://localhost:12345','http://127.0.0.1:1','http://127.0.0.1:12345.evil.test','http://127.0.0.1:12345@evil.test','file:///etc/passwd','https://example.com'])assert.equal(trusted(u,origin),false);
});
test('external URLs cannot execute local schemes',()=>{
 assert.equal(safeExternal('https://www.douyin.com/'),true);
 for(const u of ['file:///etc/passwd','javascript:alert(1)','http://localhost','https://user:pass@example.com'])assert.equal(safeExternal(u),false);
});

test('broken JSON recovers last known config without dropping saved data',()=>{
 const os=require('node:os'),p=require('../desktop/platform.cjs');
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'workdesk-config-fixture-'));
 try{
  const good={vault_path:path.join(home,'synthetic-vault')};
  p.saveConfig(home,good,'config.last-good.json');
  fs.writeFileSync(path.join(home,'config.json'),'{broken');
  assert.deepEqual(p.loadConfig(home),good);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home,'config.json'),'utf8')),good);
  const next={vault_path:path.join(home,'next-vault')};
  p.saveConfig(home,next);assert.deepEqual(p.loadConfig(home),next);
 }finally{for(const n of fs.readdirSync(home))fs.unlinkSync(path.join(home,n));fs.rmdirSync(home)}
});

require('node:test')('private backup round trip rejects tampering and incorrect passwords',async()=>{
  const check=require('node:assert/strict'),{seal,open}=require('../desktop/private-backup.cjs');
  const password='synthetic fixture only',input={format:'workdesk-personal/1',text:'合成测试'};
  const pack=JSON.parse(await seal(JSON.stringify(input),password));
  check.deepEqual(await open(pack,password),input);
  await check.rejects(open(pack,'another test phrase'));
  const b=Buffer.from(pack.blob,'base64');b[30]^=1;
  await check.rejects(open({...pack,blob:b.toString('base64')},password));
});

test('Mac accepts only matching app bundles and executable candidates without overwriting preferences',()=>{
 const {resolveTool,suggestTools}=require('../desktop/mac-platform.cjs');
 const root=path.resolve('Example Applications');
 const bundle=path.join(root,'Codex.app'),cli=path.join(bundle,'Contents/Resources/codex');
 assert.equal(resolveTool('codex_path',bundle,p=>p===cli),cli);
 assert.equal(resolveTool('codex_path',bundle,()=>false),'');
 assert.equal(resolveTool('codex_path','relative',()=>true),'');
 assert.equal(resolveTool('obsidian_path',bundle,()=>true),'');
 assert.equal(resolveTool('obsidian_path',path.join(root,'Obsidian.app'),()=>true),path.join(root,'Obsidian.app/Contents/MacOS/Obsidian'));
 const config={codex_path:'unchanged'};
 const c=suggestTools(config,root,p=>p.endsWith('Obsidian'));
 assert.equal(c.codex_path,'unchanged');assert.ok(c.obsidian_path);assert.equal(config.obsidian_path,undefined);
});
test('Mac menu dispatches exact module IDs and guarded settings and quit',()=>{
 const calls=[],menu=require('../desktop/mac-platform.cjs').menu({navigate:id=>calls.push(id),settings:()=>calls.push('settings'),quit:()=>calls.push('quit')});
 for(const item of menu[2].submenu)item.click();
 for(const item of menu[0].submenu)if(item.accelerator)item.click();
 assert.deepEqual(calls,['home','douyin','purchases','health','settings','quit']);
});
