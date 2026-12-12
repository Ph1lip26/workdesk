/* Manual local tools. No background model calls or remote refresh. */
let deskPinned=null,deskView=0,deskLocked=null;
const deskTables={purchases:'购买事项',illness_records:'生病记录',weight_records:'体重记录',weight_imports:'测量来源',videos:'收藏与素材索引',folders:'收藏夹',membership:'收藏夹关联'};
const panel=$('desk-dialog'),bodyDesk=$('desk-body');
function deskStart(title,html){
 deskView++;deskLocked=null;stepEdited=false;discardArmed=false;$('desk-title').textContent=title;bodyDesk.innerHTML=html;$('desk-msg').textContent='';
 if(!panel.open)panel.showModal();return deskView;
}
let stepEdited=false,discardArmed=false;
function closeDesk(){if(deskLocked)return;if(stepEdited&&!discardArmed){discardArmed=true;$('desk-msg').textContent='这一步尚未保存；再点关闭放弃编辑。';return}panel.close()}
$('desk-close').onclick=closeDesk;
bindEditor('desk-dialog',closeDesk,()=>deskLocked||stepEdited);
panel.addEventListener('input',e=>{if(e.target.id==='desk-step'){stepEdited=true;discardArmed=false}});
panel.addEventListener('close',()=>{if(panel.open)return;deskView++;deskLocked=null;stepEdited=false;discardArmed=false;bodyDesk.replaceChildren()});
function deskDoing(fn){return async e=>{
 if(deskLocked)return;const op=Symbol();deskLocked=op;const btn=e?.currentTarget;if(btn?.tagName==='BUTTON')btn.disabled=true;
 try{await fn(e)}catch(err){if(panel.open)$('desk-msg').textContent=err.message;else toast(err.message)}
 finally{if(deskLocked===op)deskLocked=null;if(btn?.tagName==='BUTTON')btn.disabled=false}
}}
function deskUpdatePin(value){deskPinned=value;paintSummaries()}
api('desk_pin_read',{}).then(x=>deskUpdatePin(x.pin)).catch(()=>{});
async function pinEditor(video,text){
 const {pin}=await api('desk_pin_read',{});deskUpdatePin(pin);
 deskStart('拿来试一次','<p class="tile-evidence">'+(pin?'首页只留一个自选行动。保存会替换「'+esc(pin.text)+'」。':'写下具体想试的一步。仅保存到本机，不生成新任务。')+'</p><label>下一步<textarea id="desk-step" maxlength="180" rows="3"></textarea></label><button id="desk-pin-save" class="primary">放到近期安排</button>');
 $('desk-step').value=text||'';$('desk-step').focus();
 $('desk-pin-save').onclick=deskDoing(async()=>{const r=await api('desk_pin',{video,text:$('desk-step').value,previous:pin});deskUpdatePin(r.pin);panel.close();toast('已放到首页「近期安排」')});
}
function deskTransfer(){
 deskStart('备份与迁移','<p>只迁移本机记录和库内笔记关联。含健康、购买等私人信息。默认加密，密码丢失无法找回。</p><p class="tile-evidence">不含登录凭证、缓存、模型、任务日志及知识库正文。请单独迁移知识库，并在设置里重新绑定。</p><label>备份密码（导出或导入加密文件前填写）<input type="password" autocomplete="new-password" maxlength="256" id="backup-key"></label><button id="desk-export">查看导出清单</button><label class="desk-file">选择备份预览<input type="file" id="desk-file" accept=".json"></label><div id="desk-review"></div>');
 $('desk-export').onclick=deskDoing(async()=>{
  const data=await api('desk_export',{});const blob=new Blob([JSON.stringify(data)],{type:'application/json'});
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('');
  if(blob.size>4*1024*1024)throw Error('备份超过当前导入上限，请使用离线迁移工具');
  $('desk-review').innerHTML='<ul>'+Object.entries(deskTables).map(([k,l])=>'<li>'+l+' · '+data.tables[k].length+'</li>').join('')+'<li>首页自选行动 · '+(data.pin?1:0)+'</li>'+'</ul><label><input type="checkbox" id="plain-backup">我确认保存明文，任何拿到文件的人均可读取</label><button id="desk-download">保存私人备份</button>';
  $('desk-download').onclick=deskDoing(async()=>{if(!window.workdesk?.savePersonalBackup)throw Error('请在桌面版保存私人备份');if(await window.workdesk.savePersonalBackup(digest,$('plain-backup').checked?null:$('backup-key').value)){$('backup-key').value='';$('desk-msg').textContent='已保存私人备份。'}});
 });
 $('desk-file').onchange=deskDoing(async()=>{
  $('desk-review').replaceChildren();const file=$('desk-file').files[0];if(!file)return;
  if(file.size>6*1024*1024)throw Error('文件超过 6 MB');
  const raw=JSON.parse(await file.text());
  const backup=raw.format==='workdesk-sealed/1'?await window.workdesk.openPersonalBackup(raw,$('backup-key').value):raw;
  $('backup-key').value='';
  if(new Blob([JSON.stringify(backup)]).size>4*1024*1024)throw Error('备份正文超过 4 MB');
  const p=await api('desk_restore_preview',{backup});
  $('desk-review').innerHTML='<p>目标：'+esc(p.vault)+' · '+p.missing+' 条文件关联缺失，不按已入库恢复。</p><p>不会覆盖已有记录。重复与冲突都跳过。</p><ul>'+Object.entries(p.counts).map(([k,x])=>'<li>'+(deskTables[k]||'首页自选行动')+'：新增 '+x.add+' · 相同 '+x.same+' · 冲突 '+x.conflict+'</li>').join('')+'</ul><button id="desk-restore">只恢复新增项</button>';
  $('desk-restore').onclick=deskDoing(async()=>{await api('desk_restore',{backup,digest:p.digest});panel.close();toast('新增记录已恢复；已有记录未覆盖');await Promise.allSettled([refresh(),refreshPurchases(),refreshHealth(),refreshIllness(),api('desk_pin_read',{}).then(x=>deskUpdatePin(x.pin))])});
 });
}
async function importIllness(){
 const h=homeState||await api('home'),sources=h.sources.filter(x=>x.available);
 deskStart('从笔记补录','<p class="tile-evidence">仅读取你选定的已绑定笔记，不使用模型。候选是原文线索，不是病历；核对事件日期后再保存。</p><select id="desk-source">'+sources.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.title)+'</option>').join('')+'</select><button id="desk-scan">查找候选</button><div id="desk-candidates"></div>');
 if(sources.some(s=>s.id===h.local_source))$('desk-source').value=h.local_source;
 $('desk-scan').onclick=deskDoing(async()=>{
  const key=$('desk-source').value;if(!key)throw Error('尚无可选的绑定来源');
  const {candidates}=await api('desk_illness',{source:key});const title=sources.find(s=>s.id===key)?.title;
  $('desk-candidates').innerHTML=candidates.map((x,i)=>'<details><summary>'+esc(x.day)+(x.duplicate?' · 同日已有记录':' · 待核对')+'</summary><p>'+esc(x.quote)+'</p><button data-import-row="'+i+'">核对并填写</button></details>').join('')||'<p>没有带明确日期的候选。</p>';
  $('desk-candidates').onclick=e=>{const b=e.target.closest('[data-import-row]');if(!b)return;const x=candidates[Number(b.dataset.importRow)];panel.close();openIllnessEditor();$('illness-day').value=x.day;$('illness-content').value=x.quote+'\n来源：'+title;illnessDirty=true;$('illness-symptoms').focus()};
 });
}
const phases={'transcribe.log':'语音转写','frames.log':'提取画面','review-frames.log':'定点补帧','codex-events.jsonl':'常规分析','codex-review-events.jsonl':'画面复核'};
async function receipt(id){
 const r=await api('desk_receipt',{id});const why={conflict:'口播和画面不一致',detail:'关键细节看不清',sequence:'步骤先后不明确'};
 deskStart('处理详情','<p>'+esc([r.route.final_model,r.route.final_effort].filter(Boolean).join(' · ')||'尚无最终模型回执')+'</p><p>'+esc(({failed:'复核失败，沿用初稿 · ',completed:'复核成功 · ',no_extra_frames:'无补充画面 · ',not_needed:'无需补帧 · '}[r.route.review_status]||'')+(why[r.route.review_reason]||'未记录补帧需求'))+'</p><ul>'+Object.entries(r.timings).sort((a,b)=>b[1]-a[1]).map(([k,v])=>'<li>'+esc(phases[k]||k)+' · '+esc(String(v))+' 秒</li>').join('')+'</ul><p class="tile-evidence">'+(!Object.keys(r.timings).length?'本条暂无分段计时。':'按耗时从长到短；仅统计实际执行过的阶段。')+(r.status==='failed'?' 手动重试会先检查素材和已验证的中间结果，不会跳过入库校验。':'')+'</p>');
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b)return;
 try{
  if(b.id==='desk-transfer')return deskTransfer();
  if(b.hasAttribute('data-illness-import'))return await importIllness();
  if(b.dataset.deskReceipt)return await receipt(b.dataset.deskReceipt);
  if(b.dataset.deskPin)return await pinEditor(b.dataset.deskPin,'');
  if(b.hasAttribute('data-pin-idea')){const row=ideaActiveRecord(),idea=row?.result?.ideas?.[Number(b.dataset.pinIdea)],source=row?.payload.sources.find(x=>idea?.evidence?.some(y=>y.source_id===x.id));if(source)return await pinEditor(source.video,idea.first_step.slice(0,180))}
  if(b.hasAttribute('data-pinned-source')&&deskPinned)await api('open_note',{video:deskPinned.video});
  if(b.hasAttribute('data-pin-done')&&deskPinned){const r=await api('desk_pin',{previous:deskPinned,clear:true});deskUpdatePin(r.pin);toast('已收起行动，来源笔记保留')}
 }catch(err){toast(err.message)}
});