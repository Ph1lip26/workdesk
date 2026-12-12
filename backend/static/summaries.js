/* Fetch cached summaries freely; only an explicit button starts a quota-bearing task. */
let summaryState={records:[],running:false},summaryPoll=null,summaryLoading=false,summaryStarting=false,summaryLoadError='';
const summaryMessages=new Map();
const cachedSummary=scope=>summaryState.records.find(r=>r.scope===scope);
const summaryItems=(scope,key)=>cachedSummary(scope)?.result?.items?.filter(i=>i.key===key)||[];
const summaryKind={fact:'记录',plan:'已有安排',condition:'条件触发',advice:'AI建议',conflict:'存在差异'};
function summaryInspectButton(scope,index){return '<button class="summary-evidence quiet" data-summary-scope="'+esc(scope)+'" data-summary-index="'+index+'" aria-label="查看摘要依据">依据</button>'}
function summaryRows(scope,items){
 const all=cachedSummary(scope)?.result?.items||[];
 return items.map(i=>'<div class="summary-row"><p>'+esc(i.text)+'</p><div class="summary-row-meta"><span>'+esc(i.when||summaryKind[i.kind]||'AI摘要')+'</span>'+summaryInspectButton(scope,all.indexOf(i))+'</div></div>').join('');
}
function homeBriefRows(key){
 const all=cachedSummary('home')?.result?.items||[];
 const rows=summaryItems('home',key).slice(0,key==='current'?1:3);
 return rows.map(i=>{
  const stamp=key==='next'?i.when||summaryKind[i.kind]||'安排':'';
  const label=i.when&&/^\d{4}-\d{2}-\d{2}$/.test(i.when)?i.when.slice(5):stamp;
  const marker=stamp?'<span class="home-brief-date" title="'+esc(stamp)+'">'+esc(label)+'</span>':'';
  return '<button class="home-brief-row quiet" data-summary-scope="home" data-summary-index="'+all.indexOf(i)+'" title="查看来源和完整解释">'+marker+'<span class="home-brief-text">'+(i.kind==='advice'?'AI 建议：':'')+esc(i.text)+'</span></button>';
 }).join('');
}
function summaryStateText(scope){
 if(summaryLoadError)return '摘要服务暂时无法读取；显示上次内容：'+summaryLoadError;
 const r=cachedSummary(scope);
 if(r?.status==='running')return r.phase==='validating'?'正在核对引用与来源变化…':'正在生成摘要，使用Codex额度…';
 if(r?.status==='failed')return r.error+'；仍显示上次内容';
 if(summaryMessages.has(scope))return summaryMessages.get(scope);
 return r?.updated?'摘要生成于 '+new Date(r.updated*1000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'尚未生成摘要 · 点击更新时使用Codex额度';
}
// Only changed content settles; retain the card, its focus and its screen position.
const summaryFlights=new WeakMap();
function summarySet(id,html){
 const node=$(id);if(!node||node.dataset.summaryHtml===html)return;
 const before=node.dataset.summaryHtml,focus=node.contains(document.activeElement)?document.activeElement:null;
 const attrs=focus?Object.entries(focus.dataset):[];
 summaryFlights.get(node)?.cancel();node.innerHTML=html;node.dataset.summaryHtml=html;
 if(attrs.length){const same=[...node.querySelectorAll('button')].find(b=>attrs.every(([k,v])=>b.dataset[k]===v));same?.focus({preventScroll:true})}
 if(before&&id.startsWith('home-')&&navigationMotionEnabled()&&node.checkVisibility()&&!document.body.classList.contains('nav-flight')){
   const f=node.animate([{transform:'translateY(3px)',opacity:.84},{transform:'translateY(0)',opacity:1}],{duration:165,easing:'cubic-bezier(.2,.75,.25,1)'});
   summaryFlights.set(node,f);f.onfinish=()=>{if(summaryFlights.get(node)===f)summaryFlights.delete(node)};
 }
}
function currentAgenda(local){
 const entries=[...(local?.local_plans||[]).map(x=>({...x,source:local.local_source})),
  ...(local?.schedule||[]).filter(x=>x.status!=='待确认').map(x=>({...x,text:x.title}))];
 const seen=new Set();
 return entries.sort((a,b)=>a.date.localeCompare(b.date)).filter(x=>x.date>=local.date&&!seen.has(x.date+x.text)&&seen.add(x.date+x.text));
}
function paintSummaries(){
 if(typeof homeDrag!=='undefined'&&(homeDrag||homeLandingGhosts.size))return;
 const r=cachedSummary('home');
 const local=typeof homeState!=='undefined'?homeState:null;
 const stale=!!(local?.source_modified&&(!r?.updated||local.source_modified>Math.max(r.updated,r.checked||0)));
 const latest=local?.local_latest, today=local?.date||'';
 const line=(date,text,source)=>{
  const windowLabel=text.match(/^([^ ]+–[^ ]+) · (.+)$/u);
  return '<button class="home-brief-row quiet" data-home-source="'+esc(source||'')+'" title="'+esc(text)+'"><span class="home-brief-date">'+esc(windowLabel?.[1]||date.slice(5))+'</span><span class="home-brief-text">'+esc(windowLabel?.[2]||text)+'</span></button>';
 };
 summarySet('home-current-brief',(latest&&(stale||!r?.updated||!summaryItems('home','current').length)?line(latest.date,(Date.parse(today)-Date.parse(latest.date)>6*86400000?'上次记录 · ':'')+latest.text,local.local_source):(!stale&&homeBriefRows('current')))||'<p class="tile-note">暂无可核实的近期实报，查看原始记录。</p>');
 const valid=currentAgenda(local);
 const more=$('summary-home-details');
 if(more&&more.firstChild?.nodeType===3)more.firstChild.textContent=valid.length>2?'查看全部 '+valid.length+' 项':'来源与提示';
 const pinned=typeof deskPinned!=='undefined'&&deskPinned;
 const pinRow=pinned?'<div class="desk-pin"><button class="quiet" data-pinned-source>'+esc(pinned.text)+'</button><button class="quiet" data-pin-done aria-label="收起自选行动">收起</button></div>':'';
 summarySet('home-next-brief',pinRow+(valid.slice(0,pinned?1:2).map(x=>line(x.date,x.text,x.source)).join('')||(!stale&&r&&new Date(r.updated*1000).toLocaleDateString()===new Date().toLocaleDateString()?homeBriefRows('next'):'')||(!pinned?'<p class="tile-note">没有明确的近期安排。</p>':'')));
 const rows=summaryItems('home','purchase');
 if($('home-purchases-summary')){
  const records=typeof purchaseState!=='undefined'?purchaseState?.records||[]:[];
  const html=records.filter(x=>!['decided','shelved'].includes(x.status)).slice(0,2).map(record=>{
   const ownRec=cachedSummary('purchase:'+record.id),own=summaryItems('purchase:'+record.id,'detail')[0],fromHome=rows.find(x=>x.record_id===record.id);
   const newest=[[ownRec,own],[r,fromHome]].filter(([rec,item])=>item&&rec?.status==='completed'&&rec.updated*1000>=Date.parse(record.updated||0)).sort((a,b)=>b[0].updated-a[0].updated)[0];
   const text=(record.status==='waiting'?record.wait_condition:'')||record.conclusion||newest?.[1]?.text||'尚未记录决定';
   const brief=text.length>32?text.split(/[。；\n]/u).find(s=>s.trim()&&s.length<=32):text;
   return '<button class="purchase-brief-row quiet" data-purchase-from-home="'+esc(record.id)+'" title="'+esc(text)+'"><strong>'+esc(record.title)+'</strong><span>'+esc(brief&&text.startsWith(brief)?brief:text)+'</span></button>';
  }).join('')||'<p class="tile-note">暂无进行中的购买事项</p>';
  summarySet('home-purchases-summary',html);
 }
 const status=$('summary-home-status');if(status)status.textContent=(stale&&r?.updated?'来源已更新 · ':'')+summaryStateText('home');
 const refresh=$('home-refresh');if(refresh){refresh.disabled=summaryStarting||summaryState.running;refresh.setAttribute('aria-busy',String(summaryState.running))}
 const scope=typeof purchaseSelectedId!=='undefined'&&purchaseSelectedId?'purchase:'+purchaseSelectedId:'';
 if(scope&&$('purchase-ai-summary')){
  const record=cachedSummary(scope),items=summaryItems(scope,'detail'),conflicts=summaryItems(scope,'conflict');
  const fallback=summaryItems('home','purchase').filter(i=>i.record_id===purchaseSelectedId);
  const display=items.length?summaryRows(scope,items):fallback.length?summaryRows('home',fallback):'<p class="tile-note">点击“更新知识库摘要”，读取此事项关联的最新资料。手动记录不会被覆盖。</p>';
  summarySet('purchase-ai-summary','<div class="health-section-heading"><h2>知识库摘要'+(record?.status==='failed'?' · 更新失败，保留旧结果':record?.updated?' · '+new Date(record.updated*1000).toLocaleDateString():'')+'</h2><span class="tile-evidence">AI提炼</span></div>'+display+(conflicts.length?'<h3>与手动记录的差异</h3>'+summaryRows(scope,conflicts):'')+'<p class="summary-status" role="status">'+esc(summaryStateText(scope))+'</p>'+((record?.result?.warnings||[]).length?'<details class="summary-warnings"><summary>来源与待核实提示</summary>'+record.result.warnings.map(w=>'<p>'+esc(w)+'</p>').join('')+'</details>':''));
 }
 const pr=$('purchase-refresh');if(pr){pr.disabled=summaryStarting||summaryState.running||!scope;pr.textContent=summaryState.running?'摘要更新中…':'更新知识库摘要';pr.setAttribute('aria-busy',String(summaryState.running))}
 scheduleSidebarSelection();
}
let sidebarFrame=0,sidebarMarkerModule='',sidebarMarkerKey='';
function scheduleSidebarSelection(){
 if(!sidebarFrame&&!document.hidden)sidebarFrame=requestAnimationFrame(()=>{sidebarFrame=0;paintSidebarSelection()});
}
function paintSidebarSelection(){
 const nav=document.querySelector('.panel-nav');
 const active=nav?.querySelector(':scope > :not([hidden]) button[aria-current=page]');
 if(!active||!active.getClientRects().length){const mark=$('panel-selection');if(mark)mark.hidden=true;return}
 let mark=$('panel-selection');if(!mark){mark=document.createElement('div');mark.id='panel-selection';mark.setAttribute('aria-hidden','true');nav.prepend(mark)}
 const r=active.getBoundingClientRect(),n=nav.getBoundingClientRect();
 const module=document.body.dataset.module,show=r.bottom>=n.top&&r.top<=n.bottom;
 const width=r.width+'px',height=r.height+'px',left=(r.left-n.left+nav.scrollLeft).toFixed(2),top=(r.top-n.top+nav.scrollTop).toFixed(2);
 const transform='translate('+left+'px,'+top+'px)';
 const key=[width,height,left,top].join(' ');
 if(mark.hidden!==!show||sidebarMarkerModule!==module||sidebarMarkerKey!==key){
  const slide=show&&!mark.hidden&&sidebarMarkerModule===module&&navigationMotionEnabled();
  mark.style.transition=slide?'transform 180ms var(--ease-out)':'none';
  mark.style.width=width;mark.style.height=height;mark.style.transform=transform;mark.hidden=!show;
 }
 sidebarMarkerModule=module;sidebarMarkerKey=key;
}
async function loadSummaries(){
 if(summaryLoading)return;summaryLoading=true;
 try{summaryState=await api('summaries');summaryLoadError='';paintSummaries()}
 catch(e){summaryLoadError=e.message;paintSummaries()}
 finally{summaryLoading=false;clearTimeout(summaryPoll);if(summaryState.running&&!document.hidden)summaryPoll=setTimeout(loadSummaries,1200)}
}
async function requestSummary(scope){
 if(summaryStarting||summaryState.running)return;
 summaryStarting=true;summaryMessages.set(scope,'正在整理可预览的资料…');paintSummaries();
 try{
  const [data]=await Promise.all([api('summary_preview',{scope}),scope==='home'?refreshHomepage():null,refreshPurchases()]);
  $('home-detail-title').textContent='生成前预览';
  const title={current:'当前状态',next:'近期安排',purchase:'购买记录'};
  $('home-detail-content').innerHTML='<p class="tile-evidence">只发送勾选的段落。疑似健康内容默认不选，请核对后再生成。</p>'+
   data.documents.map((d,i)=>'<details class="desk-segments"><summary>'+esc(title[d.purpose]||d.purpose)+' · '+esc(d.title)+'</summary>'+d.parts.map(p=>'<label><input type="checkbox" data-send-part="'+esc(p.key)+'" '+(p.checked?'checked':'')+'><span>'+esc(p.text)+'</span></label>').join('')+'</details>').join('')+
   data.warnings.map(w=>'<p class="notice">'+esc(w)+'</p>').join('')+
   '<button id="summary-generate" type="button">确认并生成</button>';
  const checks=() => [...$('home-detail-content').querySelectorAll('[data-send-part]:checked')].map(x=>x.dataset.sendPart);
  const update=()=>{const count=checks().length;$('summary-generate').disabled=!count;$('summary-generate').textContent='发送 '+count+' 段并生成'};
  $('home-detail-content').onchange=()=>{if($('summary-generate'))update()};update();
  $('summary-generate').onclick=()=>generateSummary(scope,data.digest,checks());
  summaryMessages.delete(scope);
  if(!$('homedetail').open)$('homedetail').showModal();
 }catch(e){summaryMessages.set(scope,e.message);toast(e.message)}
 finally{summaryStarting=false;paintSummaries()}
}
async function generateSummary(scope,digest,selection){
 if(summaryStarting||summaryState.running)return;
 $('homedetail').close();summaryStarting=true;summaryMessages.set(scope,'正在提交…');paintSummaries();
 try{
  const r=await api('summary_refresh',{scope,digest,selection});
  if(r.status==='unchanged'){summaryMessages.set(scope,r.message);toast(r.message)}else summaryMessages.delete(scope);
  await loadSummaries();
 }catch(e){summaryMessages.set(scope,e.message);toast(e.message)}
 finally{summaryStarting=false;paintSummaries()}
}
function inspectSummary(scope,index){
 const record=cachedSummary(scope),item=record?.result?.items?.[index];
 const items=item?[item]:record?.result?.items||[];
 $('home-detail-title').textContent=item?'摘要依据':'摘要来源与提示';
 $('home-detail-content').innerHTML=items.map(i=>'<section class="summary-proof"><h3>'+esc(i.text)+'</h3><p class="tile-evidence">'+esc(summaryKind[i.kind])+'</p>'+i.evidence.map(e=>{
  const source=record.sources.find(s=>s.id===e.source_id);
  return '<blockquote>'+esc(e.quote)+'</blockquote><p class="tile-evidence">'+esc(source?.title||'来源')+(source?.heading?' · '+esc(source.heading):'')+(source?.excerpt?' · 使用所选片段，非全文分析':'')+'</p>'+(source?.path?'<button class="quiet" data-summary-open="'+esc(source.id)+'" data-proof-scope="'+esc(scope)+'">在Obsidian查看来源</button>':'');
 }).join('')+'</section>').join('')+(record?.result?.warnings||[]).map(w=>'<p class="notice">'+esc(w)+'</p>').join('');
 if(scope==='home'&&!item){
  const agenda=currentAgenda(homeState);
  if(agenda.length)$('home-detail-content').insertAdjacentHTML('afterbegin','<h3>近期安排 · 本地记录</h3>'+agenda.map(x=>'<p>'+esc(x.date)+' · '+esc(x.text)+' '+sourceButton(x.source,'原文')+'</p>').join(''));
 }
 if(!$('homedetail').open)$('homedetail').showModal();
}
document.addEventListener('click',e=>{
 const proof=e.target.closest('[data-summary-scope]');if(proof){inspectSummary(proof.dataset.summaryScope,Number(proof.dataset.summaryIndex));return}
 if(e.target.closest('#summary-home-details'))inspectSummary('home');
 const purchase=e.target.closest('[data-purchase-from-home]');if(purchase){selectModule('purchases');selectPurchase(purchase.dataset.purchaseFromHome)}
 const link=e.target.closest('[data-summary-open]');if(link){e.preventDefault();api('open_summary_note',{scope:link.dataset.proofScope,source:link.dataset.summaryOpen}).then(()=>toast('已在Obsidian打开来源')).catch(e=>toast(e.message))}
});
$('homeview').addEventListener('click',e=>{if(e.target.closest('#home-refresh')){e.stopPropagation();requestSummary('home')}});
$('purchase-refresh').onclick=()=>{if(purchaseSelectedId)requestSummary('purchase:'+purchaseSelectedId)};
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(summaryPoll);else loadSummaries()});
document.addEventListener('click',e=>{if(e.target.closest('#modulepanel,.module-rail,[data-home-queue],.module-entry,.home-collection-link'))scheduleSidebarSelection()});
document.addEventListener('scroll',e=>{if($('modulepanel').contains(e.target))scheduleSidebarSelection()},true);
window.addEventListener('resize',scheduleSidebarSelection);
$('ideasopen').prepend($('enqueue').querySelector('svg').cloneNode(true));
loadSummaries();
