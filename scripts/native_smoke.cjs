require('./quiet_guard.cjs');
// Run with Electron, not a renderer test framework; excluded from the installer.
const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {fixtureHome,createSmokeLogger}=require('./smoke_io.cjs');
const fixture=fixtureHome(process.env.WORKDESK_HOME,path.resolve(__dirname,'..'));
fs.mkdirSync(fixture,{recursive:true});
const log=createSmokeLogger(path.join(fixture,'native-smoke-checks.log'));
const payload=process.env.WORKDESK_TEST_PAYLOAD;
if(payload){Object.defineProperty(app,'isPackaged',{value:true});Object.defineProperty(process,'resourcesPath',{value:path.join(path.resolve(payload),'resources')})}
const desk=require(payload?path.join(process.resourcesPath,'app.asar/desktop/main.cjs'):'../desktop/main.cjs');
const {request}=require('../desktop/platform.cjs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const checks=[];
function check(name,actual,expected=true){assert.equal(actual,expected,name);checks.push(name);log.info('PASS '+name)}
(async()=>{
 try{
  await desk.startup;const w=desk.window,wc=w.webContents;
  // Only the isolated test: desktop tools may minimize this window while frame
  // probes run. Do not let a hidden fixture stall its promises or rAF loops;
  // the real application's normal background policy remains unchanged.
  wc.setBackgroundThrottling(false);
  // Windows fractional-DPI non-client insets add 2-3 DIP; source dimensions are also asserted in desktop.test.
  log.info('DEFAULT_BOUNDS '+JSON.stringify(w.getBounds()));
  check('default window is a smaller 1180 by 760 rectangle',Math.abs(w.getBounds().width-1180)<=4&&Math.abs(w.getBounds().height-760)<=4);
  const errors=[];wc.on('console-message',(_event,...args)=>{const details=args[0];if(details?.level==='error')errors.push(details.message)});
  async function js(code){return wc.executeJavaScript(code)}
  async function capture(filename){for(let n=0;n<3;n++){try{const img=await wc.capturePage();fs.writeFileSync(filename,img.toPNG());return}catch(e){if(e.message!=='UnknownVizError'||n===2)throw e;w.show();await sleep(500)}}}
  async function navigationSettled(){
   await sleep(50);
   for(let n=0;n<40;n++){
    if(await js("!document.body.classList.contains('nav-moving')&&document.getAnimations().every(a=>a.playState!=='running'||!a.effect?.target?.matches('.module-panel,.panel-heading,.panel-nav,.panel-footer,.workspace,.cards,.card,#douyinmodule,#douyinmodule svg,#douyinmodule .rail-panel-glyph path:last-child,.window-chrome'))"))return;
    await sleep(50);
   }
   const pending=await js("document.getAnimations().filter(a=>a.playState==='running'&&a.effect?.target?.matches('.module-panel,.panel-heading,.panel-nav,.panel-footer,.workspace,.cards,.card,#douyinmodule,#douyinmodule svg,#douyinmodule .rail-panel-glyph path:last-child,.window-chrome')).map(a=>({target:a.effect.target.id||a.effect.target.className.baseVal||a.effect.target.className,type:a.constructor.name,time:a.currentTime,duration:a.effect.getTiming().duration,iterations:a.effect.getTiming().iterations}))");
   const state=await js("({moving:document.body.classList.contains('nav-moving'),reflow:!!navigationReflow,generation:navigationGeneration,animations:navigationAnimations.map(a=>({state:a.playState,time:a.currentTime,pending:a.pending})),visibility:document.visibilityState})");
   throw Error('Navigation did not settle within two seconds: '+JSON.stringify({pending,state}));
  }
  for(let n=0;n<80;n++){if(await js("typeof homeState!=='undefined'&&homeState?.configured&&document.querySelectorAll('.card').length===30"))break;await sleep(100)}
  check('native default page is personal home',await js("document.body.dataset.module==='home'&&!document.getElementById('homeview').hidden"));
  check('homepage provides concise manual-refresh state and schedule slots',await js("$('home-current-brief')&&$('home-next-brief')&&$('home-refresh').textContent.includes('更新摘要')&&!document.querySelector('.status-record')"));
  check('library starts with only unsaved works',await js("$('status').value==='new'"));
  await js("$('status').value='all';$('status').onchange()");
  check('homepage and library are separate registered modules',await js("Object.keys(moduleRegistry).length===4&&document.getElementById('douyinview').hidden"));
  check('home has six movable cards',await js("document.querySelectorAll('#home-cards>[data-home-card]').length===6"));
  check('home has no secondary navigation',await js("document.getElementById('panelhost').hidden&&document.getElementById('modulepanel').inert"));
  check('home content starts at primary rail',await js("Math.abs(document.querySelector('.workspace').getBoundingClientRect().left-document.querySelector('.module-rail').getBoundingClientRect().right)<1"));
  if(process.env.WORKDESK_SMOKE_SCOPE==='queue-style'){
   desk.show();await sleep(180);wc.debugger.attach('1.3');
   await wc.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
   check('fixture emulates system reduced motion',await js("matchMedia('(prefers-reduced-motion:reduce)').matches"));
   const stored=JSON.parse(await request(desk.origin,'/api/state',await js('token'))).jobs;
   await js("openQueuePage();state.jobs=['completed','skipped','running','failed','queued'].map((status,i)=>({id:'fixture-style-'+i,video:state.videos[0].id,status,message:'合成任务状态',updated:i}));render()");
   for(const mode of ['night','day']){
    await js(`paintAppearance('${mode}');updateNavigationMotion('on')`);await sleep(100);
    check(mode+': completed and skipped are omitted from current queue',await js("document.querySelectorAll('#jobs .badge.done').length===0"));
    check(mode+': unfinished jobs remain visible',await js("document.querySelectorAll('#jobs .job').length===3"));
    check(mode+': only running task has an indeterminate bar',await js("document.querySelectorAll('#jobs .job-progress').length===1&&!document.querySelector('.job-progress').hasAttribute('aria-valuenow')"));
    check(mode+': navigation opt-in does not override reduced motion for processing',await js("getComputedStyle(document.querySelector('.job-progress'),'::after').animationName==='none'"));
    await wc.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});await sleep(250);
    const start=await js("getComputedStyle(document.querySelector('.job-progress'),'::after').transform");await sleep(180);
    check(mode+': running indicator travels with ordinary system motion',await js("getComputedStyle(document.querySelector('.job-progress'),'::after').transform")!==start);
    check(mode+': progress uses theme ink and rounded ends',await js("(()=>{const bar=document.querySelector('.job-progress'),s=getComputedStyle(bar),ink=getComputedStyle(bar,'::after');return parseFloat(s.borderRadius)>=99&&ink.backgroundImage.includes(getComputedStyle(document.body).color)})()"));
    await capture(path.join(fixture,'queue-style-'+mode+'.png'));
    await js("updateNavigationMotion('off')");
    check(mode+': navigation-off does not disable the independent processing indicator',await js("getComputedStyle(document.querySelector('.job-progress'),'::after').animationName==='progress'"));
    await wc.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await js("updateNavigationMotion('system')");
    check(mode+': system mode respects reduced motion',await js("getComputedStyle(document.querySelector('.job-progress'),'::after').animationName==='none'"));
    await js("updateNavigationMotion('on');selectModule('home',{animate:false})");
    check(mode+': progress is not rendered outside the collection module',await js("!document.querySelector('.job-progress').getClientRects().length"));
    await js("openQueuePage()");
   }
   await js("state.topics=['处理文件/测试'];state.jobs=[...state.jobs,{id:'fixture-review',video:state.videos[0].id,status:'needs_review',message:'等待分类'}];render();window.testTopic=document.querySelector('[data-topic=fixture-review]');testTopic.value=state.topics[0];testTopic.focus();state.jobs=state.jobs.map(j=>j.status==='running'?{...j,message:'合成进度已变化'}:j);render();void 0");
   check('independent progress updates keep the classification control and selected value',await js("document.querySelector('[data-topic=fixture-review]')===testTopic&&document.activeElement===testTopic&&testTopic.value===state.topics[0]&&document.querySelector('#jobs').textContent.includes('合成进度已变化')"));
   await wc.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
   await js("window.runningBar=document.querySelector('.job-progress');state.jobs=state.jobs.map(j=>j.status==='running'?{...j,message:'Later phase'}:j);render()");
   check('phase-only update never remounts the progress bar',await js("runningBar===document.querySelector('.job-progress')"));
   const advance=await js("(()=>{const ws=document.querySelector('.workspace');ws.scrollTop=0;const before=[...$('jobs').children].map(r=>[r.dataset.job,r.getBoundingClientRect().top]);const quiet=quietMotionEnabled();state.jobs=state.jobs.map(j=>j.status==='running'?{...j,status:'completed'}:j);render();return {quiet,before,visible:innerHeight,moves:queueMoves.size,same:document.querySelector('[data-topic=fixture-review]')===testTopic,finished:!document.querySelector('.job-progress')}})()");
   log.info('QUEUE_MOTION '+JSON.stringify(advance));
   check('queue advances survivors without reincarnating their controls',advance.moves>0&&advance.same&&advance.finished);
   await sleep(260);
   check('queue animations release all effects when settled',await js("queueMoves.size===0"));
   check('queue visual checks never write real jobs',JSON.stringify(JSON.parse(await request(desk.origin,'/api/state',await js('token'))).jobs),JSON.stringify(stored));
   check('queue style has no renderer errors',errors.length,0);wc.debugger.detach();
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,scope:'queue-style',checks},null,2));await desk.quit();return;
  }
  if(process.env.WORKDESK_SMOKE_SCOPE==='queue'){
   await js("selectModule('douyin',{animate:false});window.confirm=()=>{throw new Error('Native confirm must not be called')};window.__fixtureIDs=state.videos.filter(eligible).slice(0,3).map(v=>v.id);selection=new Set(window.__fixtureIDs);render()");
   await js("window.__queueAPI=api;true");
   for(const mode of ['night','day']){
    await js(`paintAppearance('${mode}');$('enqueue').click()`);await sleep(280);
    check(mode+' in-app confirmation opens',await js("$('enqueueconfirm').open&&$('enqueue-count').textContent==='3'"));
    check(mode+' cancel receives default focus',await js("document.activeElement.id==='enqueue-cancel'"));
    check(mode+' uses shared material and font',await js("(()=>{const s=getComputedStyle($('enqueueconfirm'));return s.backgroundImage!=='none'&&parseFloat(s.borderRadius)>=28&&s.fontFamily===getComputedStyle(document.body).fontFamily})()"));
    await capture(path.join(fixture,'enqueue-confirm-'+mode+'.png'));
    await js("$('enqueue-cancel').click()");
    check(mode+' cancel preserves selection',await js("!$('enqueueconfirm').open&&selection.size===3"));
   }
   await js("$('enqueue').click()");wc.sendInputEvent({type:'keyDown',keyCode:'Escape'});wc.sendInputEvent({type:'keyUp',keyCode:'Escape'});await sleep(80);
   check('Escape safely cancels',await js("!$('enqueueconfirm').open&&selection.size===3"));
   await js("$('enqueue').click();$('enqueueconfirm').dispatchEvent(new PointerEvent('pointerdown',{pointerId:8,isPrimary:true,clientX:0,clientY:0}));$('enqueueconfirm').dispatchEvent(new PointerEvent('pointerup',{pointerId:8,isPrimary:true,clientX:0,clientY:0}))");
   check('outer backdrop safely cancels',await js("!$('enqueueconfirm').open&&selection.size===3"));
   await js("window.__requests=[];api=(name,data)=>{if(name==='douyin_models')return Promise.resolve({models:{'fixture-vision':['low','high']}});if(name!=='enqueue')return window.__queueAPI(name,data);window.__requests.push(data);return new Promise((resolve,reject)=>{window.__resolveQueue=resolve;window.__rejectQueue=reject})};$('enqueue').click();window.__loadingLocked=$('enqueue-submit').disabled;$('enqueue-submit').click()");check('model catalog gates submit',await js("window.__loadingLocked&&window.__requests.length===0"));await js("$('enqueue-submit').click();$('enqueue-submit').click()");
   check('double submit sends one request',await js("window.__requests.length===1&&$('enqueue-submit').disabled&&$('enqueue-cancel').disabled"));
   await js("$('enqueueconfirm').dispatchEvent(new Event('cancel',{cancelable:true}));$('enqueueconfirm').dispatchEvent(new PointerEvent('pointerdown',{pointerId:9,isPrimary:true,clientX:0,clientY:0}));$('enqueueconfirm').dispatchEvent(new PointerEvent('pointerup',{pointerId:9,isPrimary:true,clientX:0,clientY:0}))");
   check('in-flight submission stays visible',await js("$('enqueueconfirm').open"));
   await js("window.__rejectQueue(new Error('fixture offline'))");await sleep(80);
   check('request failure preserves selection and retry',await js("$('enqueueconfirm').open&&!$('enqueue-error').hidden&&$('enqueue-error').textContent==='fixture offline'&&selection.size===3&&!$('enqueue-submit').disabled"));
   await js("$('enqueue-model').value='fixture-vision';$('enqueue-model').dispatchEvent(new Event('change'));$('enqueue-effort').value='high';$('enqueue-submit').click();window.__resolveQueue({added:['fixture'],skipped:[]})");await sleep(300);
   check('success enters queue subpage',await js("!$('enqueueconfirm').open&&selection.size===0&&douyinPage==='queue'&&!$('queuepanel').hidden"));
   check('explicit model and reasoning effort reach the queue request',await js("window.__requests[1].analysis?.model==='fixture-vision'&&window.__requests[1].analysis.effort==='high'"));
   check('submitted IDs are the confirmed snapshot',await js("JSON.stringify(window.__requests[1].ids)===JSON.stringify(window.__fixtureIDs)"));
   await js("api=window.__queueAPI;true");check('no queue UI console errors',errors.length,0);
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,checks},null,2));await desk.quit();return;
  }
  if(process.env.WORKDESK_SMOKE_SCOPE==='rail-order'){
   desk.show();await sleep(200);await js("updateNavigationMotion('on')");
   await js("selectModule('douyin',{animate:false});window.__toggleCalls=0;window.__originalToggle=toggleNavigation;toggleNavigation=(...args)=>{window.__toggleCalls++;return window.__originalToggle(...args)};true");
   const rapidPoint=await js("(()=>{const r=$('douyinmodule').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
   wc.sendInputEvent({type:'mouseMove',...rapidPoint});wc.sendInputEvent({type:'mouseDown',...rapidPoint,button:'left',clickCount:1});wc.sendInputEvent({type:'mouseUp',...rapidPoint,button:'left',clickCount:1});await sleep(280);
   wc.sendInputEvent({type:'mouseDown',...rapidPoint,button:'left',clickCount:1});await sleep(100);wc.sendInputEvent({type:'mouseUp',...rapidPoint,button:'left',clickCount:1});await navigationSettled();
   log.info('RAPID_PRIMARY_CLICKS '+await js('window.__toggleCalls'));
   check('two rapid native clicks toggle exactly twice',await js('window.__toggleCalls'),2);
   await js("toggleNavigation=window.__originalToggle;delete window.__originalToggle;delete window.__toggleCalls;selectModule('home',{animate:false})");
   const homeOrderBefore=await js('JSON.stringify(homeOrder)'),jobsBefore=await js('JSON.stringify(state.jobs)');
   const point=async id=>js(`(()=>{const r=railButton('${id}').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
   for(const mode of ['night','day'])for(const [width,height] of [[1180,760],[800,560]]){
    w.setContentSize(width,height);await sleep(200);await js(`paintAppearance('${mode}');applyRailOrder(RAIL_IDS);api('module_order',{order:RAIL_IDS}).then(()=>refresh());selectModule('home',{animate:false})`);await sleep(160);
    const from=await point('health'),to=await point('home');
    wc.sendInputEvent({type:'mouseMove',...from});wc.sendInputEvent({type:'mouseDown',...from,button:'left',clickCount:1});await sleep(180);
    check(`${mode} ${width}: short hold does not enter sorting`,await js('!railDrag?.active'));
    await sleep(150);check(`${mode} ${width}: long hold lifts the icon without switching module`,await js("railDrag?.active&&currentModule==='home'&&getComputedStyle(railDrag.button).visibility==='hidden'"));
    wc.sendInputEvent({type:'mouseMove',...to,modifiers:['leftButtonDown']});await sleep(80);
    check(`${mode} ${width}: drop slot swaps exactly two modules`,await js("JSON.stringify(railOrder)===JSON.stringify(['health','douyin','purchases','home'])"));
    const order=await js('JSON.stringify(railOrder)');await sleep(400);
    check(`${mode} ${width}: stationary target does not oscillate`,await js('JSON.stringify(railOrder)'),order);
    wc.sendInputEvent({type:'mouseUp',...to,button:'left',clickCount:1});await sleep(400);
    check(`${mode} ${width}: drop persists and never triggers module click`,await js("!railSaving&&!railDrag&&!railLanding&&JSON.stringify(state.module_order)===JSON.stringify(railOrder)&&currentModule==='home'&&!document.querySelector('.rail-drag-preview,.rail-drag-placeholder')"));
    check(`${mode} ${width}: logo and bottom controls stay outside sorting`,await js("!document.getElementById('modules').contains(document.querySelector('.workspace-mark'))&&!document.getElementById('modules').contains(document.getElementById('toolsopen'))"));
   }
   await wc.reload();await sleep(800);
   check('saved module order survives renderer reload',await js("railOrder[0]==='health'&&document.getElementById('modules').firstElementChild.id==='healthmodule'"));
   const from=await point('health'),to=await point('purchases'),before=await js('JSON.stringify(railOrder)');
   wc.sendInputEvent({type:'mouseMove',...from});wc.sendInputEvent({type:'mouseDown',...from,button:'left',clickCount:1});await sleep(320);wc.sendInputEvent({type:'mouseMove',...to,modifiers:['leftButtonDown']});await sleep(70);
   await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");wc.sendInputEvent({type:'mouseUp',...to,button:'left',clickCount:1});await sleep(400);
   check('Escape restores previous order without persistence',await js('JSON.stringify(railOrder)'),before);
   const click=await point('purchases');wc.sendInputEvent({type:'mouseMove',...click});wc.sendInputEvent({type:'mouseDown',...click,button:'left',clickCount:1});wc.sendInputEvent({type:'mouseUp',...click,button:'left',clickCount:1});await sleep(250);
   check('ordinary click still opens its module',await js("currentModule==='purchases'&&!railDrag"));
   check('dedicated bottom fold button is removed',await js("document.getElementById('navtoggle')===null"));
   check('primary controls point to the secondary panel',await js("['douyinmodule','purchasemodule','healthmodule'].every(id=>document.getElementById(id).getAttribute('aria-controls')==='modulepanel')"));
   for(const width of [1180,800])for(const name of ['douyin','purchases','health']){
    w.setContentSize(width,720);await sleep(200);await js("selectModule('home',{animate:false})");
    const target=await point(name);
    const click=async()=>{wc.sendInputEvent({type:'mouseMove',...target});wc.sendInputEvent({type:'mouseDown',...target,button:'left',clickCount:1});await sleep(60);wc.sendInputEvent({type:'mouseUp',...target,button:'left',clickCount:1});await navigationSettled()};
    await click();check(`${width}/${name}: first primary click opens its panel`,await js(`currentModule==='${name}'&&!document.getElementById('modulepanel').inert`));
    await click();check(`${width}/${name}: second primary click folds its panel`,await js("document.getElementById('modulepanel').inert"));
    await click();check(`${width}/${name}: third primary click reopens its panel`,await js("!document.getElementById('modulepanel').inert"));
   }
   check('rail sort does not change homepage order or jobs',await js('JSON.stringify(homeOrder)')===homeOrderBefore&&await js('JSON.stringify(state.jobs)')===jobsBefore);
   check('rail sorting has no renderer errors',errors.length,0);
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,scope:'rail-order',checks},null,2));await desk.quit();return;
  }
  if(process.env.WORKDESK_SMOKE_SCOPE==='motion-lifecycle'){
   desk.show();await sleep(200);wc.debugger.attach('1.3');await wc.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});await js("updateNavigationMotion('on')");
   const records=await js('JSON.stringify({jobs:state.jobs,home:homeOrder,rail:railOrder})');
   for(const mode of ['night','day']){
    await js(`paintAppearance('${mode}')`);
    const btn=await js("(()=>{const r=$('toolsopen').getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
    wc.sendInputEvent({type:'mouseMove',...btn});wc.sendInputEvent({type:'mouseDown',...btn,button:'left',clickCount:1});await sleep(130);
    const press=await js("getComputedStyle($('toolsopen')).transform");
    wc.sendInputEvent({type:'mouseMove',x:btn.x+65,y:btn.y});wc.sendInputEvent({type:'mouseUp',x:btn.x+65,y:btn.y,button:'left',clickCount:1});
    const first=await js("(()=>{selectModule('health');const el=$('healthmodule').querySelector('svg'),a=el.getAnimations()[0];a?.pause();if(a)a.currentTime=0;const matrix=new DOMMatrixReadOnly(getComputedStyle(el).transform==='none'?undefined:getComputedStyle(el).transform);const view=$('healthview').getAnimations();a?.play();return {glyph:matrix.isIdentity,pageEffects:view.length}})()");
    log.info('FIRST_FRAME '+JSON.stringify({mode,press,...first}));
    check(mode+': native press holds still before click',press==='none');
    check(mode+': primary icon begins at its actual resting pose',first.glyph);
    check(mode+': reading surface does not jump before navigation starts',first.pageEffects===0);
    const noLayoutReads=await js("(()=>{const nodes=[...$('home-cards').children,...RAIL_IDS.map(railButton)],original=nodes.map(n=>n.getBoundingClientRect);let reads=0;try{nodes.forEach((n,i)=>n.getBoundingClientRect=()=>{reads++;return original[i].call(n)});applyHomeOrder(homeOrder);applyRailOrder(railOrder);return reads===0}finally{nodes.forEach((n,i)=>n.getBoundingClientRect=original[i])}})()");
    check(mode+': nonanimated layout sync does not measure every tile',noLayoutReads);
    for(const name of ['douyin','purchases','health','home','health','douyin','home']){
     await js(`selectModule('${name}')`);await sleep(35);
     check(mode+'/'+name+': no page-wide entrance competes with navigation',await js("$(moduleRegistry[currentModule].view).getAnimations().length===0"));
    }
    await sleep(350);
    check(mode+': page entrance layers are released',await js("Object.values(moduleRegistry).every(m=>!$(m.view).getAnimations().length)"));
    const summary=await js("(()=>{renderHomepageSummary();const el=$('home-purchases-summary'),node=el.firstElementChild;renderHomepageSummary();return node===el.firstElementChild})()");
    check(mode+': unchanged purchase summary keeps its DOM',summary);
    await js("$('tools').showModal()");await sleep(50);
    const motion=await js("(()=>{const s=getComputedStyle($('tools'));return {name:s.animationName,duration:parseFloat(s.animationDuration),modal:$('tools').matches(':modal'),focus:$('tools').contains(document.activeElement)}})()");
    check(mode+': dialog uses gentle shared entry and retains modal focus',motion.modal&&motion.focus&&(motion.name==='sheet-enter'?motion.duration>=.12&&motion.duration<=.18:motion.name==='none'));
    await js("$('tools').close()");
    check(mode+': closing releases the modal and pointer immediately',await js("!$('tools').matches(':modal')&&getComputedStyle($('tools')).pointerEvents==='none'"));
    await js("selectModule('home',{animate:false});window.__motionHomeBefore=[...homeOrder];applyHomeOrder([...homeOrder].reverse(),true)");await sleep(60);
    const continuity=await js("(()=>{const cards=[...$('home-cards').children],before=cards.map(c=>c.getBoundingClientRect());applyHomeOrder(window.__motionHomeBefore,true);const after=cards.map(c=>c.getBoundingClientRect());return Math.max(...before.map((r,i)=>Math.hypot(r.left-after[i].left,r.top-after[i].top)))})()");
    check(mode+': rapid home reorder resumes from visible positions',continuity<2);await sleep(350);
    check(mode+': home reorder animations release all layers',await js("!homeFlipAnimations.size&&[...$('home-cards').children].every(c=>!c.style.willChange)"));
    await js("window.__motionRailBefore=[...railOrder];applyRailOrder([...railOrder].reverse(),true)");await sleep(60);
    const railContinuity=await js("(()=>{const buttons=RAIL_IDS.map(railButton),before=buttons.map(b=>b.getBoundingClientRect().top);applyRailOrder(window.__motionRailBefore,true);return Math.max(...buttons.map((b,i)=>Math.abs(b.getBoundingClientRect().top-before[i])))})()");
    check(mode+': rapid rail reorder resumes from visible positions',railContinuity<2);await sleep(300);
    check(mode+': rail reorder animations release all layers',await js('railMoves.size===0'));
    await js("railDrag={active:true,id:railOrder[0],button:railButton(railOrder[0]),before:[...railOrder],pointerId:999};applyRailOrder([...railOrder].reverse(),true)");await sleep(60);
    const releaseContinuity=await js("(()=>{const button=railDrag.button,others=RAIL_IDS.map(railButton).filter(b=>b!==button),before=others.map(b=>b.getBoundingClientRect().top);finishRailDrag(true);return Math.max(...others.map((b,i)=>Math.abs(b.getBoundingClientRect().top-before[i])))})()");
    check(mode+': releasing or cancelling rail drag does not snap moving neighbors',releaseContinuity<2);await sleep(300);
    await js("selectModule('health');updateNavigationMotion('off')");
    check(mode+': disabling app motion cancels the current page entrance',await js("!moduleGlyphAnimations.size&&!railGlyphAnimations.size"));
    await js("selectModule('home');updateNavigationMotion('on')");
   }
   check('motion checks preserve jobs and both saved layouts',await js('JSON.stringify({jobs:state.jobs,home:homeOrder,rail:railOrder})'),records);
   check('motion lifecycle has no renderer errors',errors.length,0);
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,scope:'motion-lifecycle',checks},null,2));await desk.quit();return;
  }
  if(process.env.WORKDESK_SMOKE_SCOPE==='home-sort'){
   desk.show();await sleep(200);wc.debugger.attach('1.3');await wc.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});await js("updateNavigationMotion('on')");
   const jobs=await js('JSON.stringify(state.jobs)');
   for(const mode of ['night','day'])for(const [width,height] of [[1180,760],[800,560]]){
    w.setContentSize(width,height);await sleep(220);await js(`paintAppearance('${mode}');applyHomeOrder(HOME_CARD_IDS);persistHomeOrder()`);await js('homeSaveChain');
    const homeHeight=await js("document.querySelector('.workspace').scrollHeight");
    const points=await js("(()=>{const a=document.querySelector('[data-home-handle=next]').getBoundingClientRect(),b=document.querySelector('[data-home-card=douyin]').getBoundingClientRect();return {from:{x:Math.round(a.left+a.width/2),y:Math.round(a.top+a.height/2)},to:{x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}}})()");
    wc.sendInputEvent({type:'mouseMove',...points.from});wc.sendInputEvent({type:'mouseDown',...points.from,button:'left',clickCount:1});
    wc.sendInputEvent({type:'mouseMove',x:points.from.x-15,y:points.from.y+20,modifiers:['leftButtonDown']});await sleep(60);
    wc.sendInputEvent({type:'mouseMove',...points.to,modifiers:['leftButtonDown']});await sleep(70);
    check(`${mode} ${width}: fixed target slot receives dragged card`,await js("homeDrag?.active&&homeOrder[2]==='next'&&document.querySelector('[data-home-card=next]').classList.contains('home-card-placeholder')"));
    const trace=await js("new Promise(resolve=>{const orders=new Set(),g=document.getElementById('home-cards');let mutations=0,frames=0;const observer=new MutationObserver(list=>{mutations+=list.length});observer.observe(g,{childList:true});const start=performance.now();function tick(){orders.add(JSON.stringify(homeOrder));frames++;if(performance.now()-start<550)requestAnimationFrame(tick);else{observer.disconnect();resolve({orders:orders.size,mutations,frames})}}requestAnimationFrame(tick)})");
    log.info("HOME_DRAG "+JSON.stringify({mode,width,...trace}));
    check(`${mode} ${width}: stationary pointer never oscillates or reorders DOM`,trace.orders===1&&trace.mutations===0&&trace.frames>5);
    check(`${mode} ${width}: stationary drag has no pending frame loop`,await js('homeDrag?.frame===0'));
    check(`${mode} ${width}: no duplicate exposed card while dragging`,await js("getComputedStyle(homeDrag.card).visibility==='hidden'&&getComputedStyle(homeDrag.ghost).visibility==='visible'"));
    wc.sendInputEvent({type:'mouseUp',...points.to,button:'left',clickCount:1});await sleep(70);
    check(`${mode} ${width}: landing keeps one preview without opacity fade`,await js("homeLandingGhosts.size===1&&[...homeLandingGhosts][0].getAnimations().every(a=>a.effect.getKeyframes().every(k=>!('opacity' in k)))"));
    await sleep(430);await js('homeSaveChain');
    check(`${mode} ${width}: preview and all temporary layers clean up`,await js("!homeDrag&&!homeLandingGhosts.size&&!homeFlipAnimations.size&&!document.querySelector('.home-drag-preview,.home-card-placeholder')&&[...document.querySelectorAll('#home-cards>.home-tile')].every(c=>!c.style.willChange&&getComputedStyle(c).visibility==='visible')"));
    check(`${mode} ${width}: final order persists and preserves pre-drag scroll geometry`,await js("JSON.stringify(state.home_card_order)===JSON.stringify(homeOrder)")&&Math.abs(await js("document.querySelector('.workspace').scrollHeight")-homeHeight)<=1);
   }
   await js("applyHomeOrder(HOME_CARD_IDS);persistHomeOrder()");await js('homeSaveChain');
   await js("const h=document.querySelector('[data-home-handle=next]');h.focus();h.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}));h.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));h.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");await sleep(380);
   check('keyboard cancellation restores baseline without hidden cards',await js("JSON.stringify(homeOrder)===JSON.stringify(HOME_CARD_IDS)&&!homeDrag&&!document.querySelector('.home-card-placeholder')"));
   check('sorting never changes processing jobs',await js('JSON.stringify(state.jobs)'),jobs);
   check('sorting has no renderer errors',errors.length,0);
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,scope:'home-sort',checks},null,2));await desk.quit();return;
  }
  if(process.env.WORKDESK_SMOKE_SCOPE==='readability'){
   const before=await js('JSON.stringify(state.jobs)'),order=await js('JSON.stringify(homeOrder)');
   await js("homeState.overview[0].summary='完整状态正文，分数、进度与当前问题必须保留，不能靠省略号隐藏。'.repeat(12)+'完整正文结束标记';homeState.schedule[0].title='完整安排标题，不应被单行截断。'.repeat(5)+'安排结束标记';renderHomepage()");
   for(const mode of ['night','day'])for(const [width,height] of [[1180,760],[800,560]]){
    w.setContentSize(width,height);await js(`paintAppearance('${mode}')`);await sleep(160);
    check(`${mode} ${width}: long home text is not clamped or hidden`,await js("[...document.querySelectorAll('.status-record>span,.tile-record-summary,.tile-phase p')].every(n=>{const s=getComputedStyle(n);return s.display!=='none'&&s.webkitLineClamp==='none'&&s.textOverflow!=='ellipsis'&&s.whiteSpace!=='nowrap'})"));
    check(`${mode} ${width}: long card body scrolls while homepage remains one screen`,await js("(()=>{const b=document.querySelector('[data-home-card=status] .tile-body'),ws=document.querySelector('.workspace');return b.scrollHeight>b.clientHeight&&getComputedStyle(b).overflowY==='auto'&&ws.scrollHeight<=ws.clientHeight+1})()"));
    await js("document.querySelector('[data-home-card=status] .tile-body').scrollTop=100000");
    check(`${mode} ${width}: end of full status is reachable`,await js("(()=>{const b=document.querySelector('[data-home-card=status] .tile-body'),s=b.querySelector('.status-record>span');return s.textContent.endsWith('完整正文结束标记')&&s.scrollWidth<=s.clientWidth+1&&b.scrollTop>0})()"));
   }
   w.setContentSize(1180,760);await js("paintAppearance('night');document.querySelector('[data-home-card=status] .tile-body').scrollTop=0");await sleep(150);await capture(path.join(fixture,'home-readable.png'));
   w.setContentSize(1180,760);await js("paintAppearance('night');selectModule('douyin',{animate:false});selection.add(state.videos[1].id);changePage(2).then(()=>document.querySelector('.workspace').scrollTop=220)");await sleep(100);
   const libraryBefore=await js('JSON.stringify([pageNumber,[...selection],view,folder])');
   await js("document.getElementById('queueopen').click()");await navigationSettled();
   check('queue occupies main content with selected secondary navigation',await js("!document.getElementById('queuepanel').hidden&&document.getElementById('librarypage').hidden&&document.getElementById('queueopen').getAttribute('aria-current')==='page'&&!document.querySelector('dialog:modal')&&location.hash==='#queue'"));
   check('queue has pause, task actions and manual refresh',await js("Boolean(document.getElementById('queue-refresh')&&document.getElementById('pause')&&document.getElementById('jobs'))"));
   await js("selectSource('favorites')");
   check('return from queue retains library page and selection',await js('JSON.stringify([pageNumber,[...selection],view,folder])'),libraryBefore);
   await js("openQueuePage()");await wc.reload();await sleep(800);
   check('queue deep route survives reload without a popup',await js("currentModule==='douyin'&&douyinPage==='queue'&&!document.getElementById('queuepanel').hidden&&!document.querySelector('dialog:modal')"));
   await js("window.__queueOriginal=api;api=async(name,...args)=>name.startsWith('preview?')?{note_markdown:'Synthetic preview',visual_summary:'Synthetic',uncertainties:[]}:window.__queueOriginal(name,...args);state.jobs=[{id:'synthetic-done',video:state.videos[0].id,status:'completed',note:'fixture/note.md',message:'Synthetic',updated:1},{id:'synthetic-review',video:state.videos[0].id,status:'needs_review',note:'',message:'Synthetic',updated:1},{id:'synthetic-failed',video:state.videos[0].id,status:'failed',note:'',message:'Synthetic',updated:1}];render();void 0");
   check('queue task cards retain note, classification, retry and cancel actions',await js("Boolean(document.querySelector('#jobs [data-open-job]')&&document.querySelector('#jobs [data-place]')&&document.querySelector('#jobs [data-retry]')&&document.querySelector('#jobs [data-cancel]'))"));
   await js("document.querySelector('#jobs [data-preview]').click()");await sleep(180);
   check('preview can open over the queue page',await js("document.getElementById('preview').open&&douyinPage==='queue'"));
   await js("document.getElementById('closepreview').click()");
   check('closing preview returns to the same queue page',await js("!document.getElementById('preview').open&&!document.getElementById('queuepanel').hidden"));
   await js("api=window.__queueOriginal;state.jobs=[];render();void 0");
   check('queue navigation never changes stored jobs or card order',await js('JSON.stringify(state.jobs)')===before&&await js('JSON.stringify(homeOrder)')===order);
   check('readability scope has no renderer errors',errors.length,0);
   await capture(path.join(fixture,'queue-page.png'));
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,scope:'readability',checks},null,2));await desk.quit();return;
  }
  if(process.env.WORKDESK_SMOKE_SCOPE==='health-hover'){
   desk.show();await sleep(150);await js("selectModule('health',{animate:false});updateNavigationMotion('off')");
   for(const [day,value] of [['2025-01-01','90'],['2025-01-05','89.8'],['2025-01-10','89.5']])await js(`api('health_save',{day:'${day}',value:'${value}',unit:'kg'})`);
   await js('refreshHealth()');const baseline=await js('JSON.stringify(healthState.records)');
   for(const mode of ['night','day'])for(const width of [800,1180]){
    w.setContentSize(width,760);await sleep(100);
    await js(`paintAppearance('${mode}');healthUnit='kg';renderHealth();renderHealthHome();document.querySelector('.health-trend').scrollIntoView({block:'start'})`);await sleep(100);
    const point=await js("(()=>{const svg=document.querySelector('.health-trend svg'),p=svg.querySelectorAll('circle')[1],at=svg.createSVGPoint();at.x=Number(p.getAttribute('cx'));at.y=Number(p.getAttribute('cy'));const r=at.matrixTransform(svg.getScreenCTM());return {x:Math.round(r.x),y:Math.round(r.y-16)}})()");
    wc.sendInputEvent({type:'mouseMove',...point});await sleep(80);
    check(`${mode}/${width}: near the main line shows date and exact weight immediately`,await js("!$('weight-point-tooltip').hidden&&$('weight-point-tooltip').textContent==='2025-01-05 · 89.8 公斤 · 179.6 斤'"));
    check(`${mode}/${width}: selected main point and guide are visible`,await js("document.querySelectorAll('.health-trend .weight-point-active').length===1&&!document.querySelector('.health-trend .weight-hover-guide').hasAttribute('hidden')"));
    check(`${mode}/${width}: tooltip stays inside the viewport`,await js("(()=>{const r=$('weight-point-tooltip').getBoundingClientRect();return r.left>=7&&r.right<=innerWidth-7&&r.top>=7&&r.bottom<=innerHeight-7})()"));
    check(`${mode}/${width}: no competing native tooltip`,await js("document.querySelectorAll('.health-trend svg title').length===0"));
    if(width===1180)await capture(path.join(fixture,'health-hover-'+mode+'.png'));
    wc.sendInputEvent({type:'mouseMove',x:10,y:10});await sleep(60);
    check(`${mode}/${width}: leaving the plot dismisses hover`,await js("$('weight-point-tooltip').hidden"));
    await js("document.querySelector('.health-trend .weight-chart-interactive').focus();document.querySelector('.health-trend .weight-chart-interactive').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))");
    check(`${mode}/${width}: keyboard can inspect the first measurement`,await js("$('weight-point-tooltip').textContent==='2025-01-01 · 90 公斤 · 180 斤'"));
    await js("document.querySelector('.health-trend .weight-chart-interactive').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
    check(`${mode}/${width}: keyboard steps to the next date`,await js("$('weight-point-tooltip').textContent.startsWith('2025-01-05')"));
    await js("document.querySelector('.health-trend .weight-chart-interactive').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    check(`${mode}/${width}: Escape clears the tooltip`,await js("$('weight-point-tooltip').hidden&&!document.querySelector('.health-trend .weight-point-active')"));
    await js("healthUnit='jin';renderHealth();(()=>{const c=document.querySelector('.health-trend .weight-chart-interactive');c.focus();showWeightPoint(c,1)})()");
    check(`${mode}/${width}: display units follow the selected unit`,await js("$('weight-point-tooltip').textContent==='2025-01-05 · 179.6 斤 · 89.8 公斤'"));
    await js("renderHealth()");
    check(`${mode}/${width}: re-render clears stale chart tooltip`,await js("$('weight-point-tooltip').hidden&&weightHoverChart===null"));
   }
   check('main chart inspection never changes measurements',await js('JSON.stringify(healthState.records)'),baseline);
   check('main chart inspection has no renderer errors',errors.length,0);
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,scope:'health-hover',checks},null,2));await desk.quit();return;
  }
  if(process.env.WORKDESK_SMOKE_SCOPE==='health-chart'){
   desk.show();await sleep(150);
   await js("updateNavigationMotion('off');selectModule('health',{animate:false})");
   for(const [day,value] of [['2025-01-01','90'],['2025-01-05','89.8'],['2025-01-10','89.5']])await js(`api('health_save',{day:'${day}',value:'${value}',unit:'kg'})`);
   await js('refreshHealth()');
   const records=await js('JSON.stringify(healthState.records)'),jobs=await js('JSON.stringify(state.jobs)');
   for(const mode of ['night','day'])for(const [width,height] of [[800,560],[1180,760],[1440,900]]){
    w.setContentSize(width,height);await sleep(120);await js(`paintAppearance('${mode}');panelCollapsed=false;compactPanelOpen=true;document.body.classList.remove('panel-collapsed');updateNavigationToggle()`);
    for(const folded of [false,true]){
     if(folded)await js('toggleNavigation()');
     const m=await js("(()=>{const svg=document.querySelector('.health-trend .weight-chart'),r=svg.getBoundingClientRect(),p=svg.parentElement,s=getComputedStyle(p),ctm=svg.getScreenCTM(),mini=$('home-health-summary').querySelector('.weight-chart-mini');return {width:r.width,height:r.height,available:p.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight),scaleX:ctm.a,scaleY:ctm.d,points:svg.querySelectorAll('circle').length,miniHeight:parseFloat(getComputedStyle(mini).height),miniViewBox:mini.getAttribute('viewBox')}})()");
     log.info('CHART_SIZE '+JSON.stringify({mode,windowWidth:width,folded,...m}));
     check(`${mode}/${width}/${folded}: main chart fills content width`,Math.abs(m.width-m.available)<2);
     check(`${mode}/${width}/${folded}: chart uses its intrinsic ratio instead of icon height`,m.height>100&&Math.abs(m.width/m.height-640/220)<.02);
     check(`${mode}/${width}/${folded}: chart text and points are not stretched`,Math.abs(m.scaleX-m.scaleY)<.001&&m.points===3);
     check(`${mode}/${width}/${folded}: axis text does not inherit icon outlines`,await js("[...document.querySelectorAll('.health-trend .weight-chart text')].every(t=>getComputedStyle(t).stroke==='none')"));
     check(`${mode}/${width}/${folded}: homepage sparkline keeps its compact geometry`,m.miniHeight===54&&m.miniViewBox==='0 0 640 70');
    }
    if(width===1180)await capture(path.join(fixture,'health-chart-'+mode+'.png'));
   }
   check('chart sizing preserves measurements and jobs',await js('JSON.stringify(healthState.records)')===records&&await js('JSON.stringify(state.jobs)')===jobs);
   check('chart sizing has no renderer errors',errors.length,0);
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,scope:'health-chart',checks},null,2));await desk.quit();return;
  }
  if(process.env.WORKDESK_SMOKE_SCOPE==='health-sync'){
   const source='处理文件/测试主题/同步体重.md',note=path.join(fixture,'vault',source),configFile=path.join(fixture,'homepage.json');
   const config=JSON.parse(fs.readFileSync(configFile,'utf8'));config.sources.push({id:'profile',path:source});fs.writeFileSync(configFile,JSON.stringify(config));
   const day=await js('localDate()');
   const writeWeight=value=>fs.writeFileSync(note,`| 身高 / 体重 | 180cm / ${value}kg（体重秤；用户${day}报告；上次2025-01-01：89kg） |`);
   writeWeight('90.125');
   const jobs=await js('JSON.stringify(state.jobs)'),order=await js('JSON.stringify(homeOrder)');
   await js("selectModule('health',{animate:false});refreshHealth()");
   check('opening health remains a read-only operation',await js('healthState.records.length===0'));
   await js("window.__healthAPI=api;window.__heldRead=false;window.__healthSyncCalls=0;api=(name,...args)=>{if(name==='health_sync')window.__healthSyncCalls++;if(name==='health'&&!window.__heldRead){window.__heldRead=true;return new Promise((resolve,reject)=>{window.__releaseHealthRead=()=>window.__healthAPI(name,...args).then(resolve,reject)})}return window.__healthAPI(name,...args)};void refreshHealth();$('health-refresh').click()");
   check('manual sync waits behind an in-flight read instead of being dropped',await js('healthBusy&&window.__healthSyncCalls===0'));
   await js('void window.__releaseHealthRead()');await sleep(180);
   for(let i=0;i<50;i++){if(await js('!healthBusy&&window.__healthSyncCalls===1'))break;await sleep(50)}
   check('queued manual refresh executes once after the read',await js('window.__healthSyncCalls===1&&healthSyncResult?.added===1'));
   await js('api=window.__healthAPI;void 0');
   const refreshWeight=async()=>{await js("$('health-refresh').click()");await sleep(120);for(let i=0;i<50;i++){if(await js('!healthBusy'))return;await sleep(50)}throw Error('Weight sync did not settle')};
   check('real refresh button imports explicitly dated note',await js("healthState.records.length===1&&healthState.records[0].grams===90125"));
   check('new measurement reaches the page and home card',await js("document.querySelector('.weight-current').textContent.startsWith('90.125')&&$('home-health-summary').textContent.includes('90.125')"));
   check('page and home identify knowledge-note provenance',await js("document.querySelector('.health-summary').textContent.includes('知识库记录')&&$('home-health-summary').textContent.includes('知识库记录')"));
   check('sync result exposes addition and source path',await js("$('healthview').querySelector('[role=status]').textContent.includes('新增 1 条')&&healthSyncResult.source==='处理文件/测试主题/同步体重.md'"));
   const original=await js('JSON.stringify(healthState.records)');
   await refreshWeight();
   check('repeated refresh keeps identity and revision',await js('JSON.stringify(healthState.records)'),original);
   check('repeated refresh explains the unchanged count',await js('healthSyncResult.added===0&&healthSyncResult.existing===1'));
   writeWeight('91');await refreshWeight();
   check('conflicting note never overwrites saved measurement',await js('JSON.stringify(healthState.records)'),original);
   check('same-day conflict displays both values without auto-selection',await js("healthSyncResult.conflicts.length===1&&$('healthview').querySelector('[role=status]').textContent.includes('91公斤')&&$('healthview').querySelector('[role=status]').textContent.includes('90.125公斤')&&$('healthview').querySelector('[role=status]').textContent.includes('未覆盖')"));
   fs.unlinkSync(note);await refreshWeight();
   check('missing source keeps previous measurements',await js('JSON.stringify(healthState.records)'),original);
   check('missing source reports failure instead of success',await js("$('toast').textContent.includes('读取失败')&&!$('health-refresh').disabled"));
   check('health sync never changes jobs or homepage layout',await js('JSON.stringify(state.jobs)')===jobs&&await js('JSON.stringify(homeOrder)')===order);
   check('health sync has no renderer errors',errors.length,0);
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,scope:'health-sync',checks},null,2));await desk.quit();return;
  }
  if(process.env.WORKDESK_SMOKE_SCOPE==='health'){
   await js("refreshHealth()");
   check('health starts empty and does not seed private weight',await js("healthState.records.length===0"));
   const jobs=await js('JSON.stringify(state.jobs)'),order=await js('JSON.stringify(homeOrder)');
   await js("document.querySelector('[data-home-card=health] .module-entry').click()");await sleep(300);
   check('health card opens personal health with weight secondary entry',await js("currentModule==='health'&&!document.getElementById('healthview').hidden&&!document.getElementById('panelhost').hidden&&!document.getElementById('healthnav').hidden"));
   await js("document.querySelector('#healthview [data-health-add]').click();document.getElementById('weight-day').value='2025-01-01';document.getElementById('weight-value').value='100';document.getElementById('weight-form').requestSubmit()");
   for(let n=0;n<40;n++){if(await js('!weightSaving&&healthState.records.length===1'))break;await sleep(100)}
   check('manual entry persists and closes editor',await js("healthState.records[0].grams===100000&&!document.getElementById('weighteditor').open"));
   check('one measurement does not invent a curve',await js("!document.querySelector('#healthview polyline')"));
   await js("openWeightEditor();document.getElementById('weight-day').value='2025-01-03';document.getElementById('weight-unit').value='jin';document.getElementById('weight-value').value='198';document.getElementById('weight-form').requestSubmit()");
   for(let n=0;n<40;n++){if(await js('!weightSaving&&healthState.records.length===2'))break;await sleep(100)}
   check('jin entry converts exactly to kilograms',await js('healthState.records[1].grams===99000'));
   await capture(path.join(fixture,'health-two-point-trend.png'));
   check('two measured days show actual chart points',await js("document.querySelectorAll('#healthview .weight-chart circle').length===2"));
   await js("selectModule('home',{animate:false})");await sleep(180);
   const pointPosition=async index=>js(`(()=>{const chart=document.querySelector('.weight-chart-interactive'),svg=chart.querySelector('svg'),p=chart.querySelectorAll('circle')[${index}],at=svg.createSVGPoint();at.x=Number(p.getAttribute('cx'));at.y=Number(p.getAttribute('cy'));const r=at.matrixTransform(svg.getScreenCTM());return {x:Math.round(r.x),y:Math.round(r.y)}})()`);
   const firstPoint=await pointPosition(0),lastPoint=await pointPosition(1);
   check('chart is above the whole-card navigation hit area',await js(`Boolean(document.elementFromPoint(${firstPoint.x},${firstPoint.y}).closest('.weight-chart-interactive'))`));
   wc.sendInputEvent({type:'mouseMove',x:firstPoint.x+10,y:firstPoint.y});await sleep(120);
   check('near-point hover shows exact date and both weight units',await js("!document.getElementById('weight-point-tooltip').hidden&&document.getElementById('weight-point-tooltip').textContent==='2025-01-01 · 100 公斤 · 200 斤'"));
   wc.sendInputEvent({type:'mouseMove',...lastPoint});await sleep(120);
   check('moving across chart selects the other actual point',await js("document.getElementById('weight-point-tooltip').textContent==='2025-01-03 · 99 公斤 · 198 斤'&&document.querySelectorAll('.weight-point-active').length===1"));
   check('tooltip stays within viewport and does not change layout',await js("(()=>{const r=document.getElementById('weight-point-tooltip').getBoundingClientRect(),ws=document.querySelector('.workspace');return r.left>=0&&r.right<=innerWidth&&r.top>=0&&ws.scrollHeight<=ws.clientHeight+1})()"));
   wc.sendInputEvent({type:'mouseDown',...lastPoint,button:'left',clickCount:1});wc.sendInputEvent({type:'mouseUp',...lastPoint,button:'left',clickCount:1});await sleep(80);
   check('chart click does not accidentally enter health module',await js("currentModule==='home'"));
   await js("document.querySelector('.weight-chart-interactive').focus();document.querySelector('.weight-chart-interactive').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))");
   check('keyboard selects first point',await js("document.getElementById('weight-point-tooltip').textContent.startsWith('2025-01-01')"));
   await js("document.querySelector('.weight-chart-interactive').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
   check('keyboard steps to next point',await js("document.getElementById('weight-point-tooltip').textContent.startsWith('2025-01-03')"));
   await js("document.querySelector('.weight-chart-interactive').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.querySelector('.weight-chart-interactive').blur()");
   check('Escape dismisses tooltip and highlight',await js("document.getElementById('weight-point-tooltip').hidden&&!document.querySelector('.weight-point-active')"));
   wc.sendInputEvent({type:'mouseMove',...firstPoint});await sleep(60);wc.sendInputEvent({type:'mouseMove',x:10,y:10});await sleep(80);
   check('moving away hides the hover tooltip',await js("document.getElementById('weight-point-tooltip').hidden"));
   await js(`document.querySelector('.weight-chart-interactive').dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch',clientX:${firstPoint.x},clientY:${firstPoint.y},bubbles:true}))`);
   check('touch can inspect a real point without hover',await js("!document.getElementById('weight-point-tooltip').hidden&&currentModule==='home'"));
   await js("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
   check('outside tap dismisses tooltip',await js("document.getElementById('weight-point-tooltip').hidden"));
   await js("selectModule('health',{animate:false})");await sleep(120);

   await js("document.getElementById('health-unit').value='jin';document.getElementById('health-unit').dispatchEvent(new Event('change',{bubbles:true}))");
   check('display units switch without changing stored measurements',await js("document.querySelector('.weight-current').textContent.includes('198')&&healthState.records[1].grams===99000"));
   await js("openWeightEditor(healthState.records[1].id);document.getElementById('weight-value').value='197';document.getElementById('weight-form').requestSubmit()");
   for(let n=0;n<40;n++){if(await js('!weightSaving&&healthState.records[1].revision===2'))break;await sleep(100)}
   check('editing updates one row with revision guard',await js('healthState.records.length===2&&healthState.records[1].grams===98500'));
   await wc.reload();await sleep(1000);
   check('measurements and unit survive a reload',await js("healthState.records.length===2&&healthUnit==='jin'&&currentModule==='health'"));
   await js("openWeightEditor(healthState.records[1].id);document.getElementById('weight-delete').click()");
   check('delete needs explicit second confirmation',await js("healthState.records.length===2&&document.getElementById('weighteditor').open"));
   await js("document.getElementById('weight-delete').click()");
   for(let n=0;n<40;n++){if(await js('!weightSaving&&healthState.records.length===1'))break;await sleep(100)}
   check('confirmed delete removes only selected measurement',await js('healthState.records.length===1&&healthState.records[0].grams===100000'));
   await js("openWeightEditor();document.getElementById('weight-value').value='180';document.getElementById('weight-value').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('weight-close').click()");
   check('unsaved input asks before discarding',await js("weightDirty&&document.getElementById('weighteditor').open"));
   await js("document.getElementById('weight-close').click();selectModule('home',{animate:false})");await sleep(200);
   check('one-day home still provides one inspectable point without an invented line',await js("document.querySelectorAll('.weight-chart-interactive circle').length===1&&!document.querySelector('.weight-chart-interactive polyline')"));
   check('homepage health reflects saved latest value',await js("document.getElementById('home-health-summary').textContent.includes('200')"));
   check('all active features have their own homepage cards',await js("['douyin','materials','purchases','health'].every(id=>document.querySelector('[data-home-card='+id+'] .module-entry'))"));
   for(const mode of ['night','day']){
    await js(`changeAppearance('${mode}')`);await sleep(200);
    for(const [width,height] of [[1180,760],[800,560]]){
     w.setContentSize(width,height);await sleep(220);
     check(`${mode} ${width}: feature links stay keyboard reachable`,await js("[...document.querySelectorAll('.home-module-card .module-entry')].every(a=>getComputedStyle(a).display!=='none'&&a.getClientRects().length>0)"));
     check(`${mode} ${width}: all six cards fit one viewport`,await js("(()=>{const ws=document.querySelector('.workspace');return ws.scrollHeight<=ws.clientHeight+1&&[...document.querySelectorAll('#home-cards>.home-tile')].every(c=>{const r=c.getBoundingClientRect();return r.bottom<=innerHeight+1&&r.right<=innerWidth+1})})()"));
    }
    w.setContentSize(1180,760);await sleep(200);
    await js("document.querySelector('.weight-chart-interactive').focus()");
    check(`${mode}: tooltip follows current unit and theme ink`,await js("document.getElementById('weight-point-tooltip').textContent==='2025-01-01 · 200 斤 · 100 公斤'&&getComputedStyle(document.getElementById('weight-point-tooltip')).color===getComputedStyle(document.body).color"));
    await capture(path.join(fixture,`health-tooltip-${mode}.png`));
    await js("document.querySelector('.weight-chart-interactive').blur()");
    w.setContentSize(1180,760);await sleep(200);await capture(path.join(fixture,`health-home-${mode}.png`));
    await js("selectModule('health',{animate:false})");await sleep(150);
    check(`${mode}: health controls use theme ink`,await js("getComputedStyle(document.querySelector('.weight-current')).color===getComputedStyle(document.body).color"));
    await capture(path.join(fixture,`health-page-${mode}.png`));
    await js("selectModule('home',{animate:false})");
   }
   check('health does not mutate existing jobs or layout',await js('JSON.stringify(state.jobs)')===jobs&&await js('JSON.stringify(homeOrder)')===order);
   check('health has no renderer errors',errors.length,0);
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,scope:'health',checks},null,2));
   log.info(`Health native smoke: ${checks.length} checks passed`);await desk.quit();return;
  }
  if(process.env.WORKDESK_SMOKE_SCOPE==='performance'){
    await js("refresh().then(()=>{window.pollProbe={state:0,home:0};window.probeFetch=window.fetch;window.fetch=(url,...args)=>{if(String(url).split('?')[0]==='/api/state')pollProbe.state++;if(url==='/api/home')pollProbe.home++;return probeFetch(url,...args)}})");
    // Restore production visibility behavior; unthrottled fixtures stay "visible" when hidden.
    wc.setBackgroundThrottling(true);w.hide();await sleep(200);
    check('hidden fixture uses production visibility state',await js('document.hidden'));
    await sleep(16500);
    check('hidden native window stops full state polling',await js('pollProbe.state'),0);
    check('hidden native window stops homepage polling',await js('pollProbe.home'),0);
    w.show();await sleep(750);
    check('restoring native window refreshes local state immediately',await js('pollProbe.state>0'));
    check('restoring homepage rereads its local source metadata',await js('pollProbe.home>0'));
    wc.setBackgroundThrottling(false);
    await js('window.fetch=window.probeFetch;delete window.probeFetch;delete window.pollProbe');
    await js("selectModule('douyin',{animate:false});updateNavigationMotion('on')");await navigationSettled();
    const tracing=process.env.WORKDESK_TRACE_MOTION==='1';
    if(tracing)await require('electron').contentTracing.startRecording({included_categories:['devtools.timeline','blink','cc','disabled-by-default-devtools.timeline']});
    const probes=[];
    for(const mode of ['day','night']){
     await js(`paintAppearance('${mode}')`);await sleep(150);
     for(let run=0;run<10;run++){
      const probe=await js(`(async()=>{
       const intervals=[],tasks=[],samples=[],cards=[...document.querySelectorAll('.card')];
       const observer=new PerformanceObserver(list=>tasks.push(...list.getEntries().map(e=>e.duration)));observer.observe({type:'longtask'});
       let last=performance.now(),start=last;toggleNavigation();const activeCards=navigationAnimations.filter(a=>a.effect?.target?.matches('.card')).length;
       await new Promise(resolve=>{const tick=()=>{const now=performance.now();intervals.push(now-last);last=now;const r=cards[0].getBoundingClientRect();samples.push([r.left,r.width]);if(now-start<750)requestAnimationFrame(tick);else resolve()};requestAnimationFrame(tick)});
       observer.disconnect();return {activeCards,first:intervals[0],frames:intervals.length,max:Math.max(...intervals),over50:intervals.filter(x=>x>50).length,over33:intervals.filter(x=>x>33).length,longTasks:tasks,distinct:new Set(samples.map(x=>x.map(n=>Math.round(n)).join(','))).size,identity:cards.every((c,i)=>c===document.querySelectorAll('.card')[i]),clean:!navigationReflow};
      })()`);probes.push({mode,run,...probe});await navigationSettled();
     }
    }
    fs.writeFileSync(path.join(fixture,'performance.json'),JSON.stringify(probes,null,2));log.info('PERFORMANCE '+JSON.stringify(probes));
    if(tracing)await require('electron').contentTracing.stopRecording(path.join(fixture,'motion-trace.json'));
    const mixed=[];
    for(const name of ['home','douyin','purchases','health']){
     await js(`selectModule('${name==='home'?'health':'home'}',{animate:false})`);await navigationSettled();
     const probe=await js(`(async()=>{const frames=[],start=performance.now();let last=start;document.getElementById(moduleRegistry['${name}'].button).click();await new Promise(resolve=>{const tick=now=>{frames.push(now-last);last=now;if(now-start<750)requestAnimationFrame(tick);else resolve()};requestAnimationFrame(tick)});return {name:'${name}',frames:frames.length,max:Math.max(...frames),module:currentModule}})()`);
     mixed.push(probe);await navigationSettled();
    }
    check('all primary module switches remain animated and select their target',mixed.every(p=>p.frames>20&&p.module===p.name));
    await js("selectModule('douyin',{animate:false});document.querySelector('.workspace').scrollTop=600");await sleep(150);
    const anchor=await js("(()=>{const ws=document.querySelector('.workspace'),edge=ws.getBoundingClientRect().top;const card=[...document.querySelectorAll('.card')].find(c=>c.getBoundingClientRect().bottom>edge);return {id:card.dataset.id,top:card.getBoundingClientRect().top}})()");
    await js('toggleNavigation()');await navigationSettled();
    const anchorAfter=await js(`({top:document.querySelector('[data-id="${anchor.id}"]').getBoundingClientRect().top,scroll:document.querySelector('.workspace').scrollTop})`);
    log.info('SCROLL_ANCHOR '+JSON.stringify({before:anchor,after:anchorAfter}));
    check('scrolled navigation preserves its first visible work',Math.abs(anchorAfter.top-anchor.top)<2);
    check('scrolled navigation restores normal flow',await js("!navigationReflow&&document.querySelector('.workspace-content').getAnimations().length===0"));
    log.info('MODULE_MOTION '+JSON.stringify(mixed));
    check('performance samples preserve real card identity and restore flow',probes.every(p=>p.identity&&p.clean));
    check('every native motion run samples at least 21 frames',probes.every(p=>p.frames>20));
    check('only visible cards allocate navigation effects',probes.every(p=>p.activeCards>0&&p.activeCards<30));
    fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,checks}));await desk.quit();return;
   }
  if(process.env.WORKDESK_SMOKE_SCOPE==='shell'){
   await js("updateNavigationMotion('on')");
   await js("selectModule('health',{animate:false})");await navigationSettled();
   check('health has its own visible secondary navigation',await js("!document.getElementById('healthnav').hidden&&!document.getElementById('panelhost').hidden&&document.getElementById('health-weight').getAttribute('aria-current')==='page'"));
   check('health header describes parent and weight subfunction',await js("document.querySelector('#healthview h1').textContent==='个人健康'&&document.getElementById('health-weight').textContent.includes('体重记录')"));
   const healthBefore=await js('JSON.stringify(healthState.records)');
   await js("document.getElementById('healthmodule').click()");await navigationSettled();
   check('health primary button collapses its secondary navigation',await js("document.body.classList.contains('panel-collapsed')"));
   await js("document.getElementById('healthmodule').click()");await navigationSettled();
   check('health primary button reopens its secondary navigation',await js("!document.body.classList.contains('panel-collapsed')"));
   await js("document.getElementById('health-weight').click()");
   check('health subfunction navigation does not change records',await js('JSON.stringify(healthState.records)'),healthBefore);
   for(const name of ['health','home','purchases']){
    check(`${name}: primary icon animates on selection`,await js(`(()=>{selectModule('${name}');return moduleGlyphAnimations.size>0})()`));
    await sleep(650);
    check(`${name}: icon settles without residual animations`,await js('moduleGlyphAnimations.size'),0);
    check(`${name}: primary icon rests upright without path transforms`,await js(`(()=>{const svg=document.querySelector('#${name==='purchases'?'purchasemodule':name+'module'}>svg');return getComputedStyle(svg).transform==='none'&&[...svg.children].every(p=>getComputedStyle(p).transform==='none')})()`));
   }
   await js("selectModule('purchases');toggleNavigation()");await sleep(100);
   check('rapid reversal reuses a single whole-icon animation',await js("moduleGlyphAnimations.size===1&&document.querySelector('#purchasemodule>svg').getAnimations().length===1"));
   await js("toggleNavigation();toggleNavigation()");await sleep(650);
   check('rapid reversal settles upright and clears animations',await js("moduleGlyphAnimations.size===0&&getComputedStyle(document.querySelector('#purchasemodule>svg')).transform==='none'"));
   await js("updateNavigationMotion('off');selectModule('health')");
   check('explicit motion off disables new primary icon animations',await js('moduleGlyphAnimations.size'),0);
   await js("updateNavigationMotion('on');selectModule('purchases',{animate:false});api('purchase_save',{record:{title:'Synthetic motion decision',needs:'A stable reading measure keeps this long synthetic paragraph readable while navigation opens and closes. '.repeat(6),conclusion:'Synthetic only',status:'waiting',origin:'advice'}}) .then(()=>refreshPurchases())");await sleep(250);
   for(const width of [1180,800,1440]){
    w.setContentSize(width,760);await sleep(150);await navigationSettled();
    const probe=await js(`(async()=>{
     const nodes=[...document.querySelectorAll('.purchase-detail-text')],samples=[];
     const measure=()=>nodes.map(n=>{const r=n.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(n);return {left:r.left,width:r.width,height:r.height,lines:range.getClientRects().length}});
     const before=measure();toggleNavigation();const start=performance.now();
     await new Promise(resolve=>{function tick(){samples.push(measure());if(performance.now()-start<680)requestAnimationFrame(tick);else resolve()}requestAnimationFrame(tick)});
     return {before,samples,same:nodes.every((n,i)=>n===document.querySelectorAll('.purchase-detail-text')[i]),clean:!navigationReflow,right:document.documentElement.scrollWidth<=innerWidth};
    })()`);
    check(`${width}: purchase text stays mounted and never rewraps during navigation`,probe.same&&probe.before.length>0&&probe.samples.every(a=>a.every((v,i)=>Math.abs(v.width-probe.before[i].width)<1&&v.lines===probe.before[i].lines)));
    check(`${width}: purchase transition cleans up and has no horizontal overflow`,probe.clean&&probe.right);
   }
   await js("toggleNavigation();setTimeout(toggleNavigation,120)");await navigationSettled();
   check('purchase rapid navigation reversal leaves no animation locks',await js('!navigationReflow'));
   await js("selectModule('home',{animate:false})");

   check('startup loads cached state without an opening refresh',await js("Boolean(state)&&typeof scheduleOpeningRefresh==='undefined'"));
   await js(`window.__refreshTest={original:api,requests:0,data:{syncing:true,progress:{started:Date.now()/1000-32,phase:'favorites',message:'已读取 25 条收藏，正在检查分页'},sync:{}}};api=async(name,payload)=>{const t=window.__refreshTest;if(name==='sync'){t.requests++;await new Promise(r=>setTimeout(r,200));return {ok:true}}if(name==='sync_status')return t.data;const out=await t.original(name,payload);if(name==='state')return {...out,syncing:t.data.syncing,sync_progress:t.data.progress,sync:t.data.sync};return out};selectModule('douyin',{animate:false});window.__refreshCards=[...document.querySelectorAll('.card')];window.__refreshJobs=JSON.stringify(state.jobs);document.getElementById('sync').click()`);
   check('refresh acknowledges the click before backend acceptance',await js("syncPending&&document.getElementById('sync').disabled&&document.getElementById('sync-stage').textContent.includes('启动')"));
   await js("document.getElementById('sync').click()");await sleep(300);
   check('double click starts only one refresh',await js('window.__refreshTest.requests'),1);
   check('refresh shows actual stage and elapsed seconds',await js("document.getElementById('sync-stage').textContent.includes('25')&&/3[2-5] 秒/.test(document.getElementById('sync-elapsed').textContent)"));
   check('unknown completion has no invented percentage',await js("!document.getElementById('sync-track').hidden&&!document.getElementById('sync-track').hasAttribute('aria-valuenow')"));
   await js("window.__refreshTest.data={syncing:false,progress:{},sync:{ok:true,complete:true,folders_complete:false,count:65,duration:7.4,updated:Date.now()/1000}};pollSyncStatus()");await sleep(200);
   check('partial refresh is not labelled complete',await js("document.getElementById('sync-stage').textContent.includes('完整性待核验')&&document.getElementById('sync-elapsed').textContent.includes('用时 7 秒')&&!document.getElementById('sync').disabled"));
   check('progress updates do not remount cards or change jobs',await js("window.__refreshCards.every((c,i)=>c===document.querySelectorAll('.card')[i])&&window.__refreshJobs===JSON.stringify(state.jobs)"));
   await js("window.__refreshTest.data={syncing:false,progress:{},sync:{ok:false,updated:Date.now()/1000,duration:9}};pollSyncStatus()");await sleep(100);
   check('failed refresh visibly preserves the list',await js("document.getElementById('sync-stage').textContent.includes('原有收藏已保留')&&document.querySelectorAll('.card').length===30"));
   await wc.capturePage().then(img=>fs.writeFileSync(path.join(fixture,'refresh-progress.png'),img.toPNG()));
   await js("api=window.__refreshTest.original;delete window.__refreshTest;syncStatus=null;syncTransportError='';syncObserved=false;fingerprint='';refresh();selectModule('home',{animate:false})");await sleep(150);

   const jobsBefore=await js('JSON.stringify(state.jobs)'),orderBefore=await js('JSON.stringify(homeOrder)');
   check('existing mode defaults to night',await js("appearanceMode==='night'&&document.documentElement.dataset.appearance==='night'"));
   await js("document.getElementById('toolsopen').click();document.getElementById('appearance-mode').value='day';document.getElementById('appearance-mode').dispatchEvent(new Event('change'))");
   for(let n=0;n<30;n++){if(await js("appearanceMode==='day'&&!appearanceSaving"))break;await sleep(100)}
   check('settings selector switches the whole document to day',await js("appearanceMode==='day'&&document.getElementById('appearance-mode').value==='day'"));
   check('native frame background matches the day document',w.getBackgroundColor().toLowerCase(),'#f5f5f5');
   check('day popup has readable dark ink and light surface',await js("getComputedStyle(document.getElementById('tools')).backgroundColor.startsWith('rgba(248, 248, 248,')&&getComputedStyle(document.getElementById('tools')).color==='rgb(35, 35, 35)'"));
   await wc.capturePage().then(img=>fs.writeFileSync(path.join(fixture,'day-tools.png'),img.toPNG()));
   await js("document.getElementById('tools').close()");
   check('day home cards share one aluminium material',await js("(()=>{const s=[...document.querySelectorAll('.home-tile')].map(c=>getComputedStyle(c));return s.every(c=>c.backgroundColor==='rgb(232, 234, 237)'&&!c.backgroundImage.includes('data:image'))&&new Set(s.map(c=>c.backgroundImage)).size===1})()"));
   for(const [width,height] of [[1440,920],[800,560]]){
    w.setContentSize(width,height);await sleep(180);
    check(`${width}: day home uses its existing responsive layout without horizontal overflow`,await js("(()=>{const ws=document.querySelector('.workspace');return (matchMedia('(max-width:950px) and (max-height:650px)').matches?ws.scrollHeight>ws.clientHeight:ws.scrollHeight<=ws.clientHeight+1)&&document.documentElement.scrollWidth<=innerWidth})()"));
   }
   w.setContentSize(1440,920);await sleep(120);
   await wc.capturePage().then(img=>fs.writeFileSync(path.join(fixture,'day-home.png'),img.toPNG()));
   await wc.reload();await sleep(1000);
   check('day preference is embedded before first renderer paint',await js("document.documentElement.dataset.appearance==='day'&&appearanceMode==='day'&&state.appearance==='day'"));
   await js("document.getElementById('purchasemodule').click()");await sleep(200);
   await js("document.getElementById('purchase-new').click();document.getElementById('purchase-title').value='Unsaved synthetic decision';document.getElementById('purchase-title').dispatchEvent(new Event('input',{bubbles:true}))");
   await js("window.__openingCalls=[];window.__openingAPI=api;api=async(name,...args)=>{if(['open_refresh','sync','login'].includes(name))window.__openingCalls.push(name);return window.__openingAPI(name,...args)};void 0");w.hide();desk.show();await sleep(500);
   check('tray reopening never checks login or refreshes favorites',await js("window.__openingCalls.length===0&&currentModule==='purchases'"));
   check('reopen refresh preserves unsaved purchase edits',await js("document.getElementById('purchaseeditor').open&&document.getElementById('purchase-title').value==='Unsaved synthetic decision'"));
   await wc.capturePage().then(img=>fs.writeFileSync(path.join(fixture,'day-editor.png'),img.toPNG()));
   desk.show();desk.show();await sleep(300);
   check('duplicate show and focus events remain side effect free',await js('window.__openingCalls.length'),0);
   await js("document.getElementById('purchase-editor-close').click();document.getElementById('purchase-discard-confirm').click()");
   await js("document.getElementById('douyinmodule').click()");await navigationSettled();
   await js("selection.add(state.videos[1].id);changePage(2)");
   const selected=await js('JSON.stringify([...selection])');
   await sleep(1300);w.minimize();desk.show();await sleep(500);
   check('restore retains library page and selected videos',await js("pageNumber===2&&JSON.stringify([...selection])==="+JSON.stringify(selected)));
   check('day navigation texture is confined to selected rail tile',await js("getComputedStyle(document.querySelector('.module-rail')).backgroundImage==='none'&&getComputedStyle(document.querySelector('.module-panel')).backgroundImage==='none'&&getComputedStyle(document.querySelector('#modules>.rail-button.active'),'::after').backgroundImage.includes('gradient')&&getComputedStyle(document.querySelector('#modules>.rail-button.active'),'::after').opacity==='1'&&[...document.querySelectorAll('.rail-button:not(.active)')].every(e=>getComputedStyle(e).backgroundImage==='none')"));
   check('day library and sidebar use dark ink',await js("getComputedStyle(document.querySelector('.card-title')).color==='rgb(35, 35, 35)'&&getComputedStyle(document.querySelector('.module-panel')).backgroundColor==='rgb(241, 242, 244)'"));
   await wc.capturePage().then(img=>fs.writeFileSync(path.join(fixture,'day-library.png'),img.toPNG()));
   await js("document.getElementById('queueopen').click()");
   check('day queue matches popup material',await js("getComputedStyle(document.getElementById('queuepanel')).color==='rgb(35, 35, 35)'"));
   await js("selectSource('favorites');changeAppearance('night')");
   check('night native chrome returns to the original palette',w.getBackgroundColor().toLowerCase(),'#131415');
   // Fixture process only. NativeTheme is the test app's themeSource, not a
   // Windows registry/theme setting. Production never writes this property.
   const nativeTheme=require('electron').nativeTheme,originalTheme=nativeTheme.themeSource;
   try{
    nativeTheme.themeSource='light';await sleep(150);await js("changeAppearance('system')");await sleep(200);
    check('system mode resolves light and remembers the distinct preference',await js("appearanceMode==='system'&&document.documentElement.dataset.appearance==='day'&&document.getElementById('appearance-mode').value==='system'"));
    check('system preference persists rather than saving the resolved color',JSON.parse(fs.readFileSync(path.join(fixture,'appearance.json'),'utf8')).mode,'system');
    await wc.reload();await sleep(800);
    check('saved system choice resolves on reload before CSS is shown',await js("appearanceMode==='system'&&document.documentElement.dataset.appearance==='day'&&[...document.head.children].findIndex(e=>e.getAttribute('src')==='/theme.js')<[...document.head.children].findIndex(e=>e.getAttribute('href')==='/style.css')"));
    nativeTheme.themeSource='dark';await sleep(350);
    check('live OS dark change updates page and native titlebar without reloading',await js("appearanceMode==='system'&&document.documentElement.dataset.appearance==='night'")&&w.getBackgroundColor().toLowerCase()==='#131415');
    nativeTheme.themeSource='light';await sleep(350);
    check('live OS light change updates page and native titlebar without reloading',await js("appearanceMode==='system'&&document.documentElement.dataset.appearance==='day'")&&w.getBackgroundColor().toLowerCase()==='#f5f5f5');
    await js("changeAppearance('night')");nativeTheme.themeSource='dark';await sleep(100);nativeTheme.themeSource='light';await sleep(250);
    check('explicit night ignores subsequent OS theme changes',await js("appearanceMode==='night'&&document.documentElement.dataset.appearance==='night'")&&w.getBackgroundColor().toLowerCase()==='#131415');
   }finally{nativeTheme.themeSource=originalTheme}
   await js("document.getElementById('homemodule').click()");await sleep(200);
   check('night navigation texture is confined to selected rail tile',await js("getComputedStyle(document.querySelector('.module-rail')).backgroundImage==='none'&&getComputedStyle(document.querySelector('.module-panel')).backgroundImage==='none'&&getComputedStyle(document.querySelector('#modules>.rail-button.active'),'::after').backgroundImage.includes('gradient')&&getComputedStyle(document.querySelector('#modules>.rail-button.active'),'::after').opacity==='1'&&[...document.querySelectorAll('.rail-button:not(.active)')].every(e=>getComputedStyle(e).backgroundImage==='none')"));
   check('night metal finish and opacity are preserved',await js("getComputedStyle(document.querySelector('.home-tile')).backgroundColor==='rgb(37, 38, 41)'&&!getComputedStyle(document.querySelector('.home-tile')).backgroundImage.includes('data:image')"));
   check('opening does not reset tasks or card order',await js('JSON.stringify(state.jobs)')===jobsBefore&&await js('JSON.stringify(homeOrder)')===orderBefore);
   const setupTheme=require('electron').nativeTheme,savedTheme=setupTheme.themeSource;
   try{
    setupTheme.themeSource='light';await sleep(100);await js("changeAppearance('system')");
    await w.loadFile(payload?path.join(process.resourcesPath,'app.asar/desktop/setup.html'):path.join(__dirname,'../desktop/setup.html'));await sleep(300);
    check('configuration page also resolves the saved system mode',await js("document.documentElement.dataset.appearanceMode==='system'&&document.documentElement.dataset.appearance==='day'&&getComputedStyle(document.documentElement).backgroundColor==='rgb(245, 245, 245)'"));
    await wc.capturePage().then(img=>fs.writeFileSync(path.join(fixture,'day-setup.png'),img.toPNG()));
    setupTheme.themeSource='dark';await sleep(300);
    check('configuration page follows live system changes',await js("document.documentElement.dataset.appearance==='night'")&&w.getBackgroundColor().toLowerCase()==='#131415');
    await w.loadURL(desk.origin+'#home');await sleep(700);await js("changeAppearance('night')");
   }finally{setupTheme.themeSource=savedTheme}
   check('shell scope has no renderer errors',errors.length,0);
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,scope:'shell',checks},null,2));
   log.info(`Shell native smoke: ${checks.length} checks passed`);await desk.quit();return;
  }
  await js("document.getElementById('homemodule').click()");await sleep(200);
  check('purchase entry shares the six-card functional home',await js("document.querySelector('[data-home-card=purchases] .module-entry')&&document.querySelectorAll('#home-cards article').length===6"));
  const homeOrderBefore=await js('JSON.stringify(homeOrder)');
  await js("document.querySelector('[data-home-card=purchases] .module-entry').click()");await sleep(250);
  check('purchase homepage entry reaches its real module',await js("currentModule==='purchases'&&!document.getElementById('purchaseview').hidden"));
  check('purchase module uses its own real secondary navigation',await js("!document.getElementById('panelhost').hidden&&!document.getElementById('purchasenav').hidden&&document.getElementById('douyinnav').hidden"));
  check('purchase detail connects directly to its navigation',await js("Math.abs(document.querySelector('.workspace-content').getBoundingClientRect().left-document.querySelector('.module-panel').getBoundingClientRect().right)<1"));
  await js("document.getElementById('purchase-new').click();document.getElementById('purchase-title').value='合成购买事项';document.getElementById('purchase-title').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('purchase-needs').value='轻便，排除旧款';document.getElementById('purchase-budget').value='100元';document.getElementById('purchase-status').value='waiting';document.getElementById('purchase-origin').value='advice';document.getElementById('purchase-conclusion').value='等待正式资料';document.getElementById('purchase-wait_condition').value='公布后核对';document.getElementById('purchase-editor-close').click()");
  check('dirty close retains edits with explicit discard choice',await js("document.getElementById('purchaseeditor').open&&!document.getElementById('purchase-discard').hidden&&document.getElementById('purchase-title').value==='合成购买事项'"));
  await js("document.getElementById('purchase-discard-keep').click();document.getElementById('purchase-candidate-add').click();document.querySelector('[data-candidate-field=name]').value='合成候选';document.querySelector('[data-candidate-field=price]').value='90元';document.querySelector('[data-candidate-field=checked_at]').value='2025-01-01';document.getElementById('purchaseform').requestSubmit()");
  for(let n=0;n<40;n++){if(await js("purchaseState?.records.some(r=>r.title==='合成购买事项')&&!document.getElementById('purchaseeditor').open"))break;await sleep(100)}
  check('purchase save roundtrips actual SQLite data',await js("purchaseState.records.some(r=>r.title==='合成购买事项'&&r.candidates[0].price==='90元'&&r.origin==='advice'&&r.revision===1)"));
  check('purchase and home materials share an opaque base without noisy textures',await js("(()=>{const p=getComputedStyle(document.querySelector('.purchase-section')),h=getComputedStyle(document.querySelector('.home-tile'));return p.backgroundColor===h.backgroundColor&&/^rgb[(]/.test(p.backgroundColor)&&[p,h].every(s=>s.backdropFilter==='none'&&!/data:image|repeating-linear-gradient/.test(s.backgroundImage))})()"));
  const purchaseId=await js("purchaseState.records.find(r=>r.title==='合成购买事项').id");
  await js(`showPurchaseBrief(${JSON.stringify(purchaseId)})`);
  check('purchase brief shows historical prices and AI provenance',await js("document.getElementById('purchasebrief').open&&document.getElementById('purchase-brief-text').value.includes('2025-01-01')&&document.getElementById('purchase-brief-text').value.includes('AI建议')&&document.getElementById('purchase-brief-text').value.includes('不是实时市场信息')"));
  desk.show();await sleep(200);
  // A Win32 desktop can still share the user's clipboard. Test the click and selected data, never access the OS clipboard.
  await js("window.__copyRequest=null;document.execCommand=cmd=>{const a=document.activeElement;window.__copyRequest={cmd,text:a.value.slice(a.selectionStart,a.selectionEnd)};return true};true");
  const copyPoint=await js("(()=>{const r=document.getElementById('purchase-brief-copy').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
  wc.sendInputEvent({type:'mouseMove',...copyPoint});wc.sendInputEvent({type:'mouseDown',...copyPoint,button:'left',clickCount:1});wc.sendInputEvent({type:'mouseUp',...copyPoint,button:'left',clickCount:1});await sleep(200);
  check('native click sends the complete selected brief to the isolated clipboard adapter',await js("window.__copyRequest?.cmd==='copy'&&window.__copyRequest.text.includes('合成购买事项')&&window.__copyRequest.text===$('purchase-brief-text').value"));
  await js("document.getElementById('purchasebrief').close()");
  await wc.reload();await sleep(800);
  check('purchase deep route and saved data survive reload',await js("currentModule==='purchases'&&purchaseState.records.some(r=>r.id==="+JSON.stringify(purchaseId)+")"));
  await js("document.getElementById('purchase-search').value='不存在的候选';document.getElementById('purchase-search').dispatchEvent(new Event('input'))");
  check('purchase empty search has real feedback',await js("document.querySelector('.purchase-empty h2').textContent==='没有匹配的记录'"));
  await js("document.getElementById('purchase-search').value='';document.getElementById('purchase-search').dispatchEvent(new Event('input'))");
  for(const [width,height] of [[1440,920],[800,560]]){
   w.setContentSize(width,height);await sleep(150);
   check(`${width}: purchase view has no horizontal overflow`,await js("document.documentElement.scrollWidth<=innerWidth&&document.querySelector('.workspace').scrollWidth<=document.querySelector('.workspace').clientWidth"));
  }
  w.setContentSize(1440,920);await sleep(150);
  await wc.capturePage().then(img=>fs.writeFileSync(path.join(fixture,'purchase-smoke.png'),img.toPNG()));
  await js("document.getElementById('homemodule').click()");await sleep(250);
  check('purchase work does not rewrite user home order',await js('JSON.stringify(homeOrder)'),homeOrderBefore);
  log.info('HOME_PURCHASE '+await js("$('home-purchases-summary').innerHTML"));
  check('home purchase summary names the active decision',await js("document.querySelectorAll('#home-purchases-summary .purchase-brief-row').length===1&&document.querySelector('#home-purchases-summary strong').textContent===purchaseState.records.find(r=>r.status!=='archived').title"));
  if(process.env.WORKDESK_SMOKE_SCOPE==='purchases'){
   await js("document.querySelector('[data-home-card=purchases] .module-entry').click()");await navigationSettled();
   check('all decision titles live in the secondary panel',await js("document.querySelectorAll('#purchase-nav-list [data-purchase-select]').length===1&&!document.querySelector('#purchaseview .purchase-grid')&&document.getElementById('purchase-detail-title').textContent==='合成购买事项'"));
   check('selected item renders full needs, conclusion, conditions and candidates',await js("document.getElementById('purchase-list').textContent.includes('轻便，排除旧款')&&document.getElementById('purchase-list').textContent.includes('等待正式资料')&&document.getElementById('purchase-list').textContent.includes('公布后核对')&&document.getElementById('purchase-list').textContent.includes('合成候选')&&document.getElementById('purchase-list').textContent.includes('2025-01-01')"));
   await js("(async()=>{for(let n=0;n<13;n++)await api('purchase_save',{record:{title:'Synthetic extra '+n,status:'research',origin:'user',needs:'Full detail '+n}});await refreshPurchases()})()");
   check('secondary list shows every title without old card pagination',await js("document.querySelectorAll('#purchase-nav-list [data-purchase-select]').length===14&&!document.getElementById('purchase-pages')"));
   await js("(()=>{const r=purchaseState.records.find(x=>x.title==='Synthetic extra 5');document.querySelector('[data-purchase-select=\"'+r.id+'\"]').click()})()");
   check('clicking a title displays its exact detail, not the editor',await js("document.getElementById('purchase-detail-title').textContent==='Synthetic extra 5'&&document.getElementById('purchase-list').textContent.includes('Full detail 5')&&!document.getElementById('purchaseeditor').open"));
   const selectedId=await js('purchaseSelectedId');
   await js("refreshPurchases()");check('refresh retains the selected decision',await js('purchaseSelectedId'),selectedId);
   await js("document.getElementById('purchase-edit').click();document.getElementById('purchase-needs').value='Unsaved master detail';document.getElementById('purchase-needs').dispatchEvent(new Event('input',{bubbles:true}));refreshPurchases()");
   check('editor remains explicit and refresh cannot erase its draft',await js("document.getElementById('purchaseeditor').open&&document.getElementById('purchase-needs').value==='Unsaved master detail'"));
   await js("document.getElementById('purchase-editor-close').click();document.getElementById('purchase-discard-confirm').click();document.getElementById('purchase-copy').click()");
   check('detail copy action uses the selected record',await js("document.getElementById('purchasebrief').open&&document.getElementById('purchase-brief-text').value.includes('Synthetic extra 5')"));
   await js("document.getElementById('purchasebrief').close();document.querySelector('#purchase-nav-list [data-purchase-select]').focus();document.getElementById('purchase-nav-list').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))");
   check('decision list supports keyboard selection',await js("document.activeElement.dataset.purchaseSelect===purchaseSelectedId&&purchaseSelectedId===purchaseVisible().at(-1).id"));
   for(const mode of ['day','night']){
    await js(`changeAppearance(${JSON.stringify(mode)})`);
    for(const [width,height] of [[1440,920],[800,560]]){
     w.setContentSize(width,height);await sleep(150);await navigationSettled();
     if(width===800&&await js('!compactPanelOpen')){await js('toggleNavigation()');await navigationSettled()}
     check(`${mode} ${width}: decision panel and detail stay connected without overflow`,await js("(()=>{const ws=document.querySelector('.workspace'),p=document.querySelector('.module-panel');return !p.inert&&Math.abs(document.querySelector('.workspace-content').getBoundingClientRect().left-p.getBoundingClientRect().right)<1&&ws.scrollWidth<=ws.clientWidth&&document.documentElement.scrollWidth<=innerWidth})()"));
     await wc.capturePage().then(img=>fs.writeFileSync(path.join(fixture,`purchase-detail-${mode}-${width}.png`),img.toPNG()));
    }
   }
   w.setContentSize(1440,920);await sleep(200);
   desk.show();await sleep(250);await navigationSettled();
   const itemPoint=await js("(()=>{const b=document.querySelector('#purchase-nav-list [data-purchase-select]');b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),id:b.dataset.purchaseSelect}})()");
   wc.sendInputEvent({type:'mouseMove',x:itemPoint.x,y:itemPoint.y});wc.sendInputEvent({type:'mouseDown',x:itemPoint.x,y:itemPoint.y,button:'left',clickCount:1});wc.sendInputEvent({type:'mouseUp',x:itemPoint.x,y:itemPoint.y,button:'left',clickCount:1});await sleep(200);
   check('real pointer input selects a title in the panel',await js('purchaseSelectedId'),itemPoint.id);
   check('search and new-item controls remain visible while decision titles scroll',await js("(()=>{const a=document.getElementById('purchase-search').getBoundingClientRect(),b=document.getElementById('purchase-new').getBoundingClientRect(),p=document.getElementById('modulepanel').getBoundingClientRect();return a.top>=p.top&&b.bottom<=p.bottom&&getComputedStyle(document.getElementById('purchase-nav-list')).overflowY==='auto'})()"));
   await js("document.getElementById('douyinmodule').click()");await navigationSettled();
   check('switching modules hides only the purchase navigation',await js("document.getElementById('purchasenav').hidden&&!document.getElementById('douyinnav').hidden&&document.querySelectorAll('.card').length===30"));
   check('purchase scope has no renderer errors',errors.length,0);
   fs.writeFileSync(path.join(fixture,'native-smoke.json'),JSON.stringify({ok:true,scope:'purchases',checks},null,2));
   log.info(`Purchase native smoke: ${checks.length} checks passed`);await desk.quit();return;
  }
  for(const [width,height] of [[1440,920],[1080,620],[800,560]]){
   w.setContentSize(width,height);await sleep(180);
   check(`${width}: native logo has optical ink alignment`,await js("document.querySelector('.workspace-logo').dataset.brandAligned==='true'&&getComputedStyle(document.querySelector('.workspace-logo')).objectFit==='cover'"));
   check(`${width}: native wordmark shares the rail center`,await js("(()=>{const n=document.querySelector('.workspace-name').getBoundingClientRect(),r=document.querySelector('.module-rail').getBoundingClientRect();return Math.abs(n.left+n.width/2-r.left-r.width/2)<.1})()"));
   check(`${width}: native logo slot fits without flex shrinking`,await js("(()=>{const i=document.querySelector('.workspace-logo'),r=i.getBoundingClientRect(),m=document.querySelector('.workspace-mark').getBoundingClientRect(),n=document.querySelector('.workspace-name').getBoundingClientRect();return getComputedStyle(i).flexShrink==='0'&&r.top>=m.top&&r.bottom<=m.bottom&&n.bottom<=m.bottom})()"));
   for(const compact of [false,true]){
    await js(compact?"applyHomeOrder(['health','next','status','douyin','materials','purchases'])":"applyHomeOrder(HOME_CARD_IDS)");
    const viewportEvidence=await js("(()=>{const ws=document.querySelector('.workspace'),r=ws.getBoundingClientRect();return {viewport:[innerWidth,innerHeight,devicePixelRatio],scroll:[ws.scrollHeight,ws.clientHeight],cards:[...document.querySelectorAll('#home-cards article')].map(c=>{const b=c.getBoundingClientRect(),foot=c.querySelector('.tile-foot').getBoundingClientRect();return {id:c.dataset.homeCard,scroll:[c.scrollHeight,c.clientHeight],bottom:b.bottom,workspaceBottom:r.bottom,footBottom:foot.bottom,height:b.height}})}})()");
    if(viewportEvidence.scroll[0]>viewportEvidence.scroll[1]+1||viewportEvidence.cards.some(c=>c.bottom>c.workspaceBottom||c.scroll[0]>c.scroll[1]+1||c.footBottom>c.bottom)){
     fs.writeFileSync(path.join(fixture,'home-viewport-failure.json'),JSON.stringify(viewportEvidence,null,2));
     await wc.capturePage().then(img=>fs.writeFileSync(path.join(fixture,'home-viewport-failure.png'),img.toPNG()));
    }
    check(`${width}x${height} ${compact?'reordered':'default'}: home fits normally and remains reachable in short windows`,await js("(()=>{const ws=document.querySelector('.workspace'),r=ws.getBoundingClientRect(),short=innerWidth<950&&innerHeight<650;return (short||ws.scrollHeight<=ws.clientHeight+1)&&[...document.querySelectorAll('#home-cards article')].every(c=>{const b=c.getBoundingClientRect(),foot=c.querySelector('.tile-foot').getBoundingClientRect();return (short||b.bottom<=r.bottom)&&c.scrollHeight<=c.clientHeight+1&&foot.bottom<=b.bottom})})()"));
   }
  }
  w.setContentSize(1440,920);await sleep(180);await js("applyHomeOrder(HOME_CARD_IDS)");
  check('native homepage has opaque steel status material',await js("getComputedStyle(document.querySelector('[data-home-card=status]')).backgroundColor==='rgb(37, 38, 41)'&&getComputedStyle(document.querySelector('[data-home-card=status]')).backdropFilter==='none'"));
  check('native homepage header has no date or clock',await js("!document.querySelector('.home-top p,.home-top time')"));
  await js("requestSummary('home')");
  check('native summary source preview opens without calling the model',await js("$('homedetail').open&&Boolean($('summary-generate'))"));
  await js("$('homedetail').close()");
  check('native generic brand fallback is local and loaded',await js("(()=>{const img=document.querySelector('.workspace-logo');return img.complete&&img.naturalWidth===512&&img.getAttribute('src')==='/brand'})()"));
  check('native large-window summary placeholders stay readable',await js("parseFloat(getComputedStyle($('home-current-brief').querySelector('p')).fontSize)>=14&&document.querySelector('#home-module-summary .home-inventory').textContent.includes('65')"));
  check('native cards have natural larger corners and one shared brushed metal finish',await js("parseFloat(getComputedStyle(document.querySelector('.home-tile')).borderRadius)>=28&&(()=>{const s=[...document.querySelectorAll('.home-tile')].map(c=>getComputedStyle(c));return s.every(c=>!c.backgroundImage.includes('data:image')&&!c.backgroundImage.includes('repeating-linear-gradient'))&&new Set(s.map(c=>c.backgroundColor)).size===1&&new Set(s.map(c=>c.backgroundImage)).size===1})()"));
  check('native local-material card shows records with honest wording',await js("document.querySelector('#home-material-summary .home-inventory').textContent.includes('65')"));
  check('native material cards have no backdrop filter workload',await js("getComputedStyle(document.querySelector('.home-tile')).backdropFilter==='none'&&getComputedStyle(document.body,'::before').pointerEvents==='none'"));
  // Real pointer input needs a settled, active window; the launcher itself is hidden.
  desk.show();await sleep(250);
  const localPoint=await js("(()=>{const r=document.querySelector('[data-home-card=materials] h2').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
  wc.sendInputEvent({type:'mouseMove',...localPoint});wc.sendInputEvent({type:'mouseDown',...localPoint,button:'left',clickCount:1});wc.sendInputEvent({type:'mouseUp',...localPoint,button:'left',clickCount:1});await sleep(350);
  check('native local whole-card link opens the actual local list',await js("currentModule==='douyin'&&view==='local'&&document.querySelectorAll('.card').length===30"));
  await js("document.getElementById('homemodule').click()");await sleep(350);
  const modulePoint=await js("(()=>{const r=document.querySelector('[data-home-card=douyin] h2').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
  wc.sendInputEvent({type:'mouseMove',...modulePoint});wc.sendInputEvent({type:'mouseDown',...modulePoint,button:'left',clickCount:1});wc.sendInputEvent({type:'mouseUp',...modulePoint,button:'left',clickCount:1});await sleep(350);
  check('native whole-card heading enters Douyin',await js("currentModule==='douyin'"));
  await js("document.getElementById('homemodule').click()");await sleep(350);
  check('native home module data returns without a secondary menu',await js("document.getElementById('panelhost').hidden&&document.querySelector('#home-module-summary .home-inventory').textContent.includes('65')"));
  const homeJobsBefore=await js("JSON.stringify(state.jobs)");
  await js("applyHomeOrder(HOME_CARD_IDS);persistHomeOrder()");
  const dragPoints=await js("(()=>{const a=document.querySelector('[data-home-handle=next]').getBoundingClientRect(),b=document.querySelector('[data-home-card=douyin]').getBoundingClientRect();return {from:{x:Math.round(a.left+a.width/2),y:Math.round(a.top+a.height/2)},to:{x:Math.round(b.left+b.width/2),y:Math.round(b.top+100)}}})()");
  wc.sendInputEvent({type:'mouseMove',...dragPoints.from});wc.sendInputEvent({type:'mouseDown',...dragPoints.from,button:'left',clickCount:1});
  wc.sendInputEvent({type:'mouseMove',x:dragPoints.from.x+30,y:dragPoints.from.y+15,modifiers:['leftButtonDown']});await sleep(120);
  check('native pointer drag lifts a card',await js("Boolean(homeDrag?.active&&document.querySelector('.home-drag-preview'))"));
  for(let n=1;n<=12;n++){wc.sendInputEvent({type:'mouseMove',x:Math.round(dragPoints.from.x+(dragPoints.to.x-dragPoints.from.x)*n/12),y:Math.round(dragPoints.from.y+(dragPoints.to.y-dragPoints.from.y)*n/12),modifiers:['leftButtonDown']});await sleep(15)}
  wc.sendInputEvent({type:'mouseUp',...dragPoints.to,button:'left',clickCount:1});await sleep(450);await js("homeSaveChain");
  check('native card order changes and persists',await js("homeOrder.indexOf('next')>1&&JSON.stringify(state.home_card_order)===JSON.stringify(homeOrder)"));
  check('native drag preview cleans up',await js("!homeDrag&&!document.querySelector('.home-drag-preview')&&!document.body.classList.contains('home-sorting')"));
  await js("applyHomeOrder(HOME_CARD_IDS);persistHomeOrder()");await js("homeSaveChain");
  check('homepage layout leaves processing jobs unchanged',await js("JSON.stringify(state.jobs)")===homeJobsBefore);
  desk.show();await sleep(150);await wc.capturePage().then(img=>fs.writeFileSync(path.join(app.getPath('userData'),'native-home.png'),img.toPNG()));
  await js("$('summary-home-details').click()");check('homepage upcoming summary opens source detail without quota',await js("$('homedetail').open&&$('home-detail-title').textContent==='摘要来源与提示'"));
  await js("document.getElementById('homedetail').close();document.getElementById('douyinmodule').click()");await sleep(300);
  check('module switch preserves mounted library',await js("document.body.dataset.module==='douyin'&&document.querySelectorAll('.card').length===30"));
  check('native window loaded local service',wc.getURL().startsWith(desk.origin));
  check('page contains thirty cards',await js("document.querySelectorAll('.card').length"),30);
  check('native motion preference is detectable',await js("typeof matchMedia('(prefers-reduced-motion:reduce)').matches==='boolean'"));
  await js("api('navigation_motion',{mode:'system'}).then(()=>refresh())");await sleep(100);
  check('system motion mode honors native reduced motion',await js("!matchMedia('(prefers-reduced-motion:reduce)').matches||getComputedStyle(document.getElementById('modulepanel')).transitionDuration==='0s'"));
  await js("api('navigation_motion',{mode:'on'}).then(()=>refresh())");await sleep(100);
  check('explicit app opt-in enables navigation only',await js("document.body.dataset.navigationMotion==='on'&&Math.round(parseFloat(getComputedStyle(document.getElementById('modulepanel')).transitionDuration)*1000)===navigationDuration()"));
  check('scrollbar uses rounded Chromium styling',await js("getComputedStyle(document.querySelector('.workspace')).scrollbarColor==='auto'&&getComputedStyle(document.querySelector('.workspace'),'::-webkit-scrollbar').width==='10px'"));
  const thumbStyle=await js("(()=>{const s=getComputedStyle(document.querySelector('.workspace'),'::-webkit-scrollbar-thumb');return {radius:s.borderRadius,border:s.borderLeftWidth,clip:s.backgroundClip}})()");
  // Chromium rounds physical border pixels at fractional Windows display scales.
  check('scrollbar has a slim rounded thumb',thumbStyle.radius==='999px'&&thumbStyle.clip==='padding-box'&&Math.abs(parseFloat(thumbStyle.border)-2)<.5);
  check('scrollbar track blends into page',await js("getComputedStyle(document.querySelector('.workspace'),'::-webkit-scrollbar-track').backgroundColor==='rgba(0, 0, 0, 0)'"));
  check('native scrollbar arrows are removed',await js("getComputedStyle(document.querySelector('.workspace'),'::-webkit-scrollbar-button').display==='none'"));
  check('dialogs and navigation share scrollbar styling',await js("['.panel-nav','.workspace'].every(q=>getComputedStyle(document.querySelector(q),'::-webkit-scrollbar').width==='10px')"));
  desk.show();await sleep(300);await wc.capturePage().then(img=>fs.writeFileSync(path.join(app.getPath('userData'),'native-library.png'),img.toPNG()));
  const scrollPoint=await js("(()=>{const e=document.querySelector('.workspace'),r=e.getBoundingClientRect();return {x:Math.round(r.right-5),y:Math.round(r.top+20)}})()");
  wc.sendInputEvent({type:'mouseMove',...scrollPoint});
  wc.sendInputEvent({type:'mouseDown',...scrollPoint,button:'left',clickCount:1});
  wc.sendInputEvent({type:'mouseMove',x:scrollPoint.x,y:scrollPoint.y+180});
  wc.sendInputEvent({type:'mouseUp',x:scrollPoint.x,y:scrollPoint.y+180,button:'left',clickCount:1});await sleep(150);
  check('custom thumb can still drag the native scroll area',await js("document.querySelector('.workspace').scrollTop>0"));
  await js("document.querySelector('.workspace').scrollTop=0");
  const settingsBefore=await js("(()=>{const w=document.querySelector('.workspace'),r=document.querySelector('.card').getBoundingClientRect();return{client:w.clientWidth,left:r.left,width:r.width}})()");
  await js("document.getElementById('toolsopen').click()");await sleep(100);
  const settingsAfter=await js("(()=>{const w=document.querySelector('.workspace'),r=document.querySelector('.card').getBoundingClientRect();return{client:w.clientWidth,left:r.left,width:r.width}})()");
  console.log('SETTINGS_GEOMETRY',JSON.stringify({before:settingsBefore,after:settingsAfter}));
  check('settings does not resize the background scroll area',settingsBefore.client,settingsAfter.client);
  check('settings does not shift or resize cards',Math.abs(settingsBefore.left-settingsAfter.left)<.1&&Math.abs(settingsBefore.width-settingsAfter.width)<.1);
  await js("document.getElementById('tools').close()");await sleep(100);
  check('closing settings preserves background geometry',await js("document.querySelector('.workspace').clientWidth"),settingsBefore.client);
  wc.sendInputEvent({type:'mouseWheel',x:scrollPoint.x-100,y:scrollPoint.y+150,deltaY:-400,canScroll:true});await sleep(200);
  check('wheel scrolling is preserved',await js("document.querySelector('.workspace').scrollTop>0"));
  await js("document.querySelector('.workspace').scrollTop=0");
  check('no Node in renderer',await js("typeof require==='undefined' && typeof process==='undefined'"));
  const pref=wc.getLastWebPreferences();check('sandbox enabled',pref.sandbox);check('context isolation enabled',pref.contextIsolation);check('Node integration disabled',pref.nodeIntegration,false);
  desk.show();await sleep(200);
  log.info('CAPTION_STATE '+JSON.stringify({visible:w.isVisible(),minimized:w.isMinimized(),renderer:await js("({visibility:document.visibilityState,overlay:navigator.windowControlsOverlay.visible})")}));
  check('native caption buttons overlay page',await js('navigator.windowControlsOverlay.visible'));
  check('integrated drag strip is forty pixels',await js("document.querySelector('.window-chrome').getBoundingClientRect().height"),40);
  check('title strip can drag window',await js("getComputedStyle(document.querySelector('.window-chrome')).getPropertyValue('app-region')"),'drag');
  check('safe title width respects native buttons',await js("document.querySelector('.window-title').getBoundingClientRect().right<=navigator.windowControlsOverlay.getTitlebarAreaRect().right"));
  check('brand text belongs to first rail',await js("document.querySelector('.module-rail .workspace-name').textContent==='Workdesk'&&getComputedStyle(document.querySelector('.window-title')).display==='none'"));
  check('brand rail extends to top edge',await js("document.querySelector('.module-rail').getBoundingClientRect().top===0&&document.querySelector('.workspace-mark').getBoundingClientRect().top<40"));
  check('brand does not sit behind title drag strip',await js("document.querySelector('.window-chrome').getBoundingClientRect().left>=document.querySelector('.module-rail').getBoundingClientRect().right"));
  check('redundant panel texts removed',await js("!document.querySelector('.panel-heading p')&&!document.querySelector('.panel-footer')&&!document.body.innerText.includes('本机工作台')"));
  // Sample actual painted type while the shared panel is being clipped.
  for(const width of [1440,960]){
   w.setContentSize(width,720);await navigationSettled();
   if(await js("document.getElementById('douyinmodule').getAttribute('aria-expanded')==='true'")){await js('toggleNavigation()');await navigationSettled()}
   // Freeze the panel before capturing its already-readable text.
   await js('toggleNavigation()');await sleep(180);
   // Freeze this sampled pose so async screenshot capture cannot race a moving
   // text rectangle. Resume only after inspecting its actual painted pixels.
   await js("document.getAnimations().filter(a=>a.effect?.target?.closest?.('#modulepanel')).forEach(a=>{const t=a.effect.getTiming();a.pause();a.currentTime=t.delay+Number(t.duration)*.5})");
   await js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
   const text=await js("(()=>{const el=document.querySelector('.panel-link>span'),r=el.getBoundingClientRect(),rgb=e=>getComputedStyle(e).backgroundColor.match(/\\d+/g).slice(0,3).map(Number);return {visibility:getComputedStyle(el).visibility,titleVisibility:getComputedStyle(document.querySelector('.panel-heading h2')).visibility,alpha:+getComputedStyle(document.querySelector('.panel-nav')).opacity,offset:document.getElementById('modulepanel').getBoundingClientRect().left-document.getElementById('panelhost').getBoundingClientRect().left,clip:document.getElementById('panelhost').getBoundingClientRect().left,panel:rgb(document.getElementById('modulepanel')),row:rgb(el.closest('.panel-link')),rect:r.toJSON(),dpr:devicePixelRatio}})()");
   check(`${width}: native text is visible during panel reveal`,text.visibility==='visible'&&text.titleVisibility==='visible');
   check(`${width}: the panel reveals live type without an independent fade`,text.alpha===1&&text.offset< -1&&text.offset> -100);
   const image=await wc.capturePage(),png=image.toPNG(),pixels=image.toBitmap();
   const iw=png.readUInt32BE(16),ih=png.readUInt32BE(20);
   assert.equal(pixels.length,iw*ih*4,'Native bitmap pixel dimensions');
   // Count real ink against the sampled row backdrop, only inside the clipping host.
   const base=text.panel.map((v,i)=>v*(1-text.alpha)+text.row[i]*text.alpha);
   let ink=0;
   for(let y=Math.max(0,Math.floor(text.rect.top*text.dpr));y<Math.min(ih,Math.ceil(text.rect.bottom*text.dpr));y++){
    for(let x=Math.max(0,Math.ceil(Math.max(text.rect.left,text.clip)*text.dpr));x<Math.min(iw,Math.ceil(text.rect.right*text.dpr));x++){
     const i=(y*iw+x)*4;if(pixels[i+2]-base[0]>5&&pixels[i+1]-base[1]>5&&pixels[i]-base[2]>5)ink++;
    }
   }
   fs.writeFileSync(path.join(app.getPath('userData'),`native-text-${width}.png`),png);
   log.info('PAINTED_TEXT '+JSON.stringify({width,ink,text,image:{width:iw,height:ih}}));
   check(`${width}: actual native screenshot contains partially revealed lettering`,ink>20);
   await js("document.getAnimations().filter(a=>a.playState==='paused').forEach(a=>a.play())");
   await navigationSettled();
   check(`${width}: native lettering finishes fully legible`,await js("getComputedStyle(document.querySelector('.panel-nav')).opacity==='1'&&getComputedStyle(document.querySelector('.panel-link>span')).visibility==='visible'"));
  }
  for(const width of [1440,960]){
   w.setContentSize(width,720);await navigationSettled();
   for(const reverse of [false,false,true]){
    const frames=await js(`(async()=>{
     const ws=document.querySelector('.workspace'),button=document.getElementById('douyinmodule');
     const sample=()=>{const r=ws.getBoundingClientRect(),s=getComputedStyle(ws);return {right:r.right,viewport:innerWidth,left:document.querySelector('.workspace-content').getBoundingClientRect().left,scrollLeft:r.left,gutter:ws.offsetWidth-ws.clientWidth,transform:s.transform,color:s.scrollbarColor,overflow:document.documentElement.scrollWidth>innerWidth}};
     const frames=[sample()];button.click();const start=performance.now();let reversed=false;
     await new Promise(resolve=>{const tick=now=>{frames.push(sample());if(${reverse}&&!reversed&&now-start>70){button.click();reversed=true}if(now-start<650)requestAnimationFrame(tick);else resolve()};requestAnimationFrame(tick)});
     return frames;
    })()`);
    console.log('NAVIGATION_FRAMES',JSON.stringify({width,reverse,count:frames.length,rightError:Math.max(...frames.map(f=>Math.abs(f.right-f.viewport))),gutters:[...new Set(frames.map(f=>f.gutter))]}));
    check(`${width}/${reverse}: right edge anchored in every animation frame`,frames.every(f=>Math.abs(f.right-f.viewport)<1));
    // offsetWidth/clientWidth are independently rounded at fractional DPI.
    // A one-CSS-pixel quantization is not a change from 10px to native 15px.
    check(`${width}/${reverse}: native scrollbar gutter stable within integer rounding`,frames.every(f=>Math.abs(f.gutter-frames[0].gutter)<=1));
    check(`${width}/${reverse}: scroll frame never translated or restyled`,frames.every(f=>f.transform==='none'&&f.color==='auto'&&!f.overflow));
    check(`${width}/${reverse}: scroll frame never relayouts horizontally`,frames.every(f=>Math.abs(f.scrollLeft-72)<1));
    check(`${width}/${reverse}: animation actually samples intermediate positions`,frames.length>5&&frames.some(f=>Math.abs(f.left-72)>1&&Math.abs(f.left-312)>1));
   }
  }
  w.setContentSize(1440,920);await navigationSettled();
  if(await js("document.getElementById('modulepanel').inert")){await js("document.getElementById('douyinmodule').click()");await navigationSettled()}
  check('no floating navigation dialog',await js("document.getElementById('navdrawer')===null"));
  const originalPanel=await js("document.getElementById('modulepanel').parentElement.id");
  for(const width of [1080,960,800]){
   w.setContentSize(width,720);await sleep(100);
   // Overlay frames can add a two-DIP client inset on Windows; test CSS widths.
   const actualWidth=await js('innerWidth');if(actualWidth!==width){w.setContentSize(width-(actualWidth-width),720);await sleep(220)}
   await navigationSettled();check(`${width}: viewport within native inset tolerance`,Math.abs(await js('innerWidth')-width)<=2);
   check(`${width}: compact panel starts closed`,await js("document.getElementById('modulepanel').inert"));
   await js("document.getElementById('douyinmodule').click()");await navigationSettled();
    const join=await js("({left:document.getElementById('modulepanel').getBoundingClientRect().left,rail:document.querySelector('.module-rail').getBoundingClientRect().right})");
    console.log('NATIVE_PANEL_JOIN',JSON.stringify({width,...join}));
    // Fractional Windows display scales can leave sub-pixel transform rounding.
    check(`${width}: panel joined to rail`,Math.abs(join.left-join.rail)<1);
   check(`${width}: content sits beside panel`,await js("Math.abs(document.querySelector('.workspace-content').getBoundingClientRect().left-document.getElementById('modulepanel').getBoundingClientRect().right)<1"));
   check(`${width}: navigation never opens a modal`,await js("!document.querySelector('dialog:modal')"));
   check(`${width}: navigation does not lock or blur content`,await js("getComputedStyle(document.querySelector('.workspace')).overflowY==='auto'&&getComputedStyle(document.querySelector('.workspace')).filter==='none'&&getComputedStyle(document.querySelector('.workspace')).backdropFilter==='none'"));
   check(`${width}: scrollbar reaches viewport edge`,await js("Math.abs(document.querySelector('.workspace').getBoundingClientRect().right-innerWidth)<1"));
   check(`${width}: full-height rail and panel below integrated chrome`,await js("document.querySelector('.module-rail').getBoundingClientRect().top===0&&document.getElementById('modulepanel').getBoundingClientRect().top===40"));
   check(`${width}: panel remains in original host`,await js("document.getElementById('modulepanel').parentElement.id"),originalPanel);
   if(width===960)await wc.capturePage().then(img=>fs.writeFileSync(path.join(app.getPath('userData'),'native-compact-open.png'),img.toPNG()));
   await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");await navigationSettled();
   check(`${width}: Escape closes and restores rail focus`,await js("document.getElementById('modulepanel').inert&&document.activeElement.id==='douyinmodule'"));
  }
  await js("document.getElementById('douyinmodule').click()");await navigationSettled();
  await js("document.querySelector('.workspace').click()");await navigationSettled();
  check('outside click closes attached panel',await js("document.getElementById('modulepanel').inert"));
  await js("document.getElementById('douyinmodule').click();document.getElementById('closenav').click()");await navigationSettled();
  check('close button closes attached panel',await js("document.getElementById('modulepanel').inert"));
  await js("document.getElementById('douyinmodule').click();document.querySelector('[data-source=local]').click()");await navigationSettled();
  check('source selection closes panel',await js("document.getElementById('modulepanel').inert"));
  check('primary icon owns panel expanded state',await js("document.getElementById('douyinmodule').getAttribute('aria-expanded')===String(!document.getElementById('modulepanel').inert)&&!document.getElementById('navtoggle')"));
  await js("document.getElementById('douyinmodule').click()");await sleep(50);
  check('panel visibly moves during expansion',await js("(()=>{const p=document.getElementById('modulepanel').getBoundingClientRect(),rail=document.querySelector('.module-rail').getBoundingClientRect();return p.left<rail.right&&p.right>rail.right})()"));
  check('official arrow changes independently of the icon frame',await js("getComputedStyle(document.querySelector('#douyinmodule .rail-symbol')).transform==='none'&&document.querySelector('#douyinmodule .rail-panel-glyph path:last-child').getAnimations().some(a=>a.playState==='running')"));
  await sleep(400);await js("document.getElementById('douyinmodule').click()");await sleep(320);
  check('module button toggles its attached panel closed',await js("document.getElementById('modulepanel').inert"));
  await js("api('navigation_motion',{mode:'off'}).then(()=>refresh())");await sleep(100);
  check('off setting removes panel and icon transitions',await js("getComputedStyle(document.getElementById('modulepanel')).transitionDuration==='0s'&&getComputedStyle(document.querySelector('#douyinmodule .rail-panel-glyph path:last-child')).transitionDuration==='0s'"));
  await js("api('navigation_motion',{mode:'on'}).then(()=>refresh())");await sleep(100);
  await js("document.getElementById('douyinmodule').click();document.querySelector('[data-source=favorites]').click()");
  w.setContentSize(1440,920);
  for(let n=0;n<30;n++){await sleep(100);if(await js("!document.getElementById('modulepanel').inert&&Math.abs(document.querySelector('.workspace-content').getBoundingClientRect().left-312)<1"))break}
  check('wide resize restores joined panel',await js("!document.getElementById('modulepanel').inert&&Math.abs(document.querySelector('.workspace-content').getBoundingClientRect().left-312)<1"));
  await js("document.getElementById('douyinmodule').click()");await navigationSettled();
  check('wide collapse frees content space',await js("document.getElementById('modulepanel').inert&&Math.abs(document.querySelector('.workspace-content').getBoundingClientRect().left-72)<1"));
  await js("document.getElementById('douyinmodule').click()");await navigationSettled();
  await js("toggleNavigation();navigationAnimations[0]?.cancel()");await sleep(800);
  check('native external effect interruption restores usable flow',await js("!navigationReflow&&!document.body.classList.contains('nav-moving')&&navigationAnimations.length===0&&[...document.querySelectorAll('.card')].every(c=>getComputedStyle(c).position==='static')"));
  await js('toggleNavigation()');await navigationSettled();
  const reflow=await js(`(async()=>{
   const nodes=[...document.querySelectorAll('.card')],before=gridColumnCount(),frames=[],start=performance.now();
   document.getElementById('douyinmodule').click();while(performance.now()-start<750){await new Promise(requestAnimationFrame);
    frames.push({moving:!!navigationReflow,rects:nodes.map(c=>{const r=c.getBoundingClientRect();return [r.left,r.top,r.width,r.height]}),opaque:nodes.every(c=>+getComputedStyle(c).opacity===1),glyph:[...document.querySelectorAll('.rail-symbol svg')].reduce((n,c)=>n+(+getComputedStyle(c).opacity),0),right:document.querySelector('.workspace').getBoundingClientRect().right});
   }
   const n=frames.findIndex((f,i)=>i>0&&!f.moving&&frames[i-1].moving);
   return {before,after:gridColumnCount(),frames:frames.length,opaque:frames.every(f=>f.opaque),glyph:Math.min(...frames.map(f=>f.glyph)),edge:Math.max(...frames.map(f=>Math.abs(f.right-innerWidth))),endJump:n<0?999:Math.max(...frames[n].rects.flatMap((r,i)=>r.map((v,j)=>Math.abs(v-frames[n-1].rects[i][j])))),identity:nodes.every((c,i)=>c===document.querySelectorAll('.card')[i]),clean:!navigationReflow&&nodes.every(c=>getComputedStyle(c).position==='static')};
  })()`);
  log.info('NATIVE_GRID_REFLOW '+JSON.stringify(reflow));
  check('native columns change continuously across many frames',reflow.before!==reflow.after&&reflow.frames>20);
  check('native cards remain fully opaque and mounted',reflow.opaque&&reflow.identity);
  check('native glyph never flashes between delayed phases',reflow.glyph>.98);
  check('native reflow has no final geometry jump or stuck layout',reflow.clean&&reflow.endJump<2&&reflow.edge<1);
  await js("document.getElementById('douyinmodule').click()");await navigationSettled();
  await js("$('status').value='all';$('status').onchange()");
  check('first work is newest favorite',await js("document.querySelector('.card').dataset.id"),'1000000000000000001');
  check('existing note is recognized',await js("document.querySelector('.card').dataset.status"),'done');
  check('saved work can be selected for read-only action ideas',await js("!document.querySelector('.card input').disabled"));
  await js("document.querySelector('.card input').click()");
  check('selected saved work still cannot re-enqueue',await js("selection.size===1&&document.getElementById('enqueue').disabled"));
  check('selected saved note enables only action-idea analysis',await js("!document.getElementById('ideas-from-selection').disabled"));
  await js("document.querySelector('.card input').click()");
  await js("document.getElementById('nextpage').onclick()");
  check('second page starts at thirty-one',await js("document.querySelector('.card').dataset.id"),'1000000000000000031');
  await js("document.getElementById('nextpage').onclick()");
  check('last page has five cards',await js("document.querySelectorAll('.card').length"),5);
  await js("$('status').value='done';$('status').onchange()");
  check('filter clamps page',await js("document.querySelectorAll('.card').length"),1);
  check('done filter contains existing note',await js("document.querySelector('.card').dataset.status"),'done');
  await js("document.getElementById('queueopen').click()");
  check('queue is a real subpage, not a dialog',await js("!document.getElementById('queuepanel').hidden&&document.getElementById('queuepanel').tagName==='MAIN'&&document.getElementById('librarypage').hidden&&document.getElementById('queueopen').getAttribute('aria-current')==='page'&&!document.querySelector('dialog:modal')"));
  check('queue remains a normally scrollable page',await js("getComputedStyle(document.querySelector('.workspace')).overflowY==='auto'"));
  await js("selectSource('favorites');document.getElementById('toolsopen').click()");
  check('tools dialog opens',await js("document.getElementById('tools').open"));
  await js("document.getElementById('tools').close()");
  const bounds=w.getBounds();w.maximize();await sleep(300);check('native maximize works',w.isMaximized());w.unmaximize();await sleep(300);
  w.minimize();await sleep(200);check('native minimize works',w.isMinimized());desk.show();await sleep(200);w.setBounds(bounds);
  check('settings bridge refuses workbench page',await js("window.workdesk.getSettings().then(()=>false,()=>true)"));
  check('idle state before close',await desk.idle());
  const before=JSON.parse(await request(desk.origin,'/health'));
  w.close();await sleep(200);check('window close hides',w.isVisible(),false);
  const after=JSON.parse(await request(desk.origin,'/health'));
  check('close keeps same background instance',after.instance,before.instance);
  desk.show();check('window can reopen',w.isVisible());
  await wc.capturePage().then(img=>fs.writeFileSync(path.join(app.getPath('userData'),'native-smoke.png'),img.toPNG()));
  check('no page console errors',errors.length,0);
  fs.writeFileSync(path.join(app.getPath('userData'),'native-smoke.json'),JSON.stringify({ok:true,checks},null,2));
  log.info(`Native smoke: ${checks.length} checks passed`);await desk.quit();
 }catch(e){log.error(e.stack);try{await desk.stopBackend()}catch{};app.exit(1)}
})();
