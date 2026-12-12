/* Freeze the selection, then wait for a verified model choice before spending quota. */
$('selected').onclick=()=>deskStart('已选作品 · '+selection.size,Array.from(selection,id=>'<p>'+esc(findVideo(id)?.title||'列表已变化，请刷新核对')+'</p>').join(''));
let enqueueIDs=[],enqueueBusy=false,retryId='',pickerReady=false;
function pickerLock(locked){
 pickerReady=!locked;
 $('enqueue-submit').disabled=locked;
}
$('picker-reload').onclick=()=>prepareModelPicker();
$('picker-auto').onclick=()=>{$('enqueue-model').value='';$('enqueue-model').onchange()};

let catalogRequest=0,lastAnalysis=null;
async function prepareModelPicker(){
 const seq=++catalogRequest,model=$('enqueue-model'),effort=$('enqueue-effort'),hint=$('enqueue-policy');
 model.replaceChildren(new Option('自动路由（推荐）',''));model.disabled=true;
 effort.replaceChildren(new Option('自动',''));effort.disabled=true;hint.textContent='正在读取本机可选模型…';
 pickerLock(true);$('model-fallback').hidden=true;
 let models={};
 try{models=(await api('douyin_models',{})).models||{}}catch{}
 if(seq!==catalogRequest||!$('enqueueconfirm').open)return;
 for(const id of Object.keys(models))model.add(new Option(id,id));
 model.disabled=!Object.keys(models).length;
 if(lastAnalysis&&models[lastAnalysis.model]?.includes(lastAnalysis.effort))model.value=lastAnalysis.model;
 const update=()=>{
  $('model-fallback').hidden=true;pickerLock(false);
  const levels=models[model.value]||[];
  effort.replaceChildren(...(levels.length?levels.map(v=>new Option(v,v)):[new Option('自动','')]));
  if(levels.length)effort.value=(model.value===lastAnalysis?.model&&levels.includes(lastAnalysis.effort)?lastAnalysis.effort:levels.includes('medium')?'medium':levels[0]);
  effort.disabled=!levels.length;
  hint.textContent=levels.length?'本批初次分析和补帧复核均使用所选组合。':'自动选择初次分析和复核配置。'+(model.disabled?' 当前未读到本机可选模型。':'');
 };
 model.onchange=update;update();
 if(model.disabled||(lastAnalysis&&!model.value)){
    pickerLock(true);$('model-fallback').hidden=false;
    hint.textContent=model.disabled?'没有读到模型目录，请重试或明确使用自动路由。':'上次组合已不可选，请重新选择。';
 }
}
function closeEnqueueConfirm(){if(!enqueueBusy)$('enqueueconfirm').close()}
$('enqueue').onclick=()=>{
 if(enqueueBusy||$('enqueueconfirm').open)return;
 retryId='';$('enqueue-title').textContent='加入知识库';
 enqueueIDs=[...selection].filter(id=>{const v=findVideo(id);return v&&eligible(v)});if(!enqueueIDs.length)return;
 const skipped=selection.size-enqueueIDs.length;
 $('selection-skipped').hidden=!skipped;$('selection-skipped').textContent=skipped+' 条已有笔记、已在队列或不再可用，不会重复提交。';
 $('enqueue-count').textContent=String(enqueueIDs.length);
 $('enqueue-error').hidden=true;$('enqueue-submit').textContent='开始处理';
 $('enqueueconfirm').showModal();prepareModelPicker();$('enqueue-cancel').focus({preventScroll:true});
};
$('enqueue-cancel').onclick=closeEnqueueConfirm;
$('enqueueconfirm').addEventListener('cancel',e=>{if(enqueueBusy)e.preventDefault()});
$('enqueueconfirm').addEventListener('close',()=>{enqueueIDs=[]});
$('enqueue-submit').onclick=async()=>{
 if(enqueueBusy||!pickerReady||!enqueueIDs.length)return;
 const ids=[...enqueueIDs];enqueueBusy=true;
 $('enqueue-submit').disabled=true;$('enqueue-cancel').disabled=true;
 $('enqueue-submit').setAttribute('aria-busy','true');$('enqueue-submit').textContent='正在加入队列…';$('enqueue-error').hidden=true;
 try{
  const model=$('enqueue-model').value;const analysis=model?{model,effort:$('enqueue-effort').value}:null;
  const modelLocked=$('enqueue-model').disabled,effortLocked=$('enqueue-effort').disabled;
   $('enqueue-model').disabled=$('enqueue-effort').disabled=true;
   let r;
   try{r=retryId?await api('retry',{id:retryId,analysis}):await api('enqueue',{ids,analysis})}
   finally{$('enqueue-model').disabled=modelLocked;$('enqueue-effort').disabled=effortLocked}
   lastAnalysis=analysis;
   if(retryId){enqueueBusy=false;$('enqueueconfirm').close();await refresh();toast('已按新配置排队');return}
  for(const id of ids)selection.delete(id);
  enqueueBusy=false;$('enqueueconfirm').close();await refresh();render();openQueuePage();
  toast('已加入 '+r.added.length+' 条；跳过 '+r.skipped.length+' 条重复项');
 }catch(error){$('enqueue-error').textContent=error.message;$('enqueue-error').hidden=false}
 finally{enqueueBusy=false;$('enqueue-submit').disabled=false;$('enqueue-cancel').disabled=false;$('enqueue-submit').removeAttribute('aria-busy');$('enqueue-submit').textContent='开始处理'}
};

function retryWithModel(id){
 const job=state.jobs.find(j=>j.id===id);if(!job||enqueueBusy)return;
 retryId=job.id;enqueueIDs=[job.video];$('enqueue-title').textContent='更换配置并重试';$('enqueue-count').textContent='1';
 $('selection-skipped').hidden=false;$('selection-skipped').textContent='更换配置后将重新分析，可能再次消耗额度。';
 $('enqueue-error').hidden=true;$('enqueue-submit').textContent='重试';$('enqueueconfirm').showModal();prepareModelPicker();$('enqueue-cancel').focus();return
}
