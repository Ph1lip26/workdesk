import datetime as dt,json,re
from pathlib import Path
from desk_evidence import DATE,PRIVATE,dated
from home import plain
from desk_transfer import merge,snapshot
from storage import read_json

def candidates(service,key):
    home=service.home
    path=home.path(home.reference(key))
    if path.stat().st_size>1_000_000:raise ValueError('请选择小于 1 MB 的笔记')
    content=path.read_text(encoding='utf-8-sig')
    fm=re.search(r'(?m)^updated:\s*(20\d{2})-\d\d-\d\d',content[:3000])
    existing={r['day'] for r in service.illness.snapshot()['records']}
    results=[];seen=set()
    for line in content.splitlines():
        s=plain(line).lstrip(' #>|').strip()
        m=re.match(DATE,s)
        if not m or (not m[1] and not fm) or not PRIVATE.search(s):continue
        date=dated(m,int(fm[1]) if fm else 0)
        if not date or date>dt.date.today() or re.search('建议|假设',s[:35]):continue
        # Present a quote for human review; never auto-create a diagnosis or record.
        clip=s[:1250]
        if not PRIVATE.search(clip) or (date,clip) in seen:continue
        seen.add((date,clip));results.append(dict(day=date.isoformat(),quote=clip,duplicate=date.isoformat() in existing))
    return sorted(results,key=lambda x:x['day'],reverse=True)[:100]

def handle(s,name,p,root):
    if name=='desk_export':return snapshot(s.store)
    if name in ('desk_restore_preview','desk_restore'):
        token=p.get('digest')
        if name=='desk_restore' and (not isinstance(token,str) or not re.fullmatch('[0-9a-f]{64}',token)):raise ValueError('请先预览备份')
        if name=='desk_restore' and (s.ideas.busy or s.summaries.busy or s.sync_lock.locked() or s.note_check=='checking' or s.store.rows("SELECT id FROM jobs WHERE status IN ('queued','running') LIMIT 1")):raise ValueError('后台任务尚未结束，请空闲时恢复')
        return merge(s,p.get('backup'),token if name=='desk_restore' else None)
    if name=='desk_illness':return dict(candidates=candidates(s,p.get('source','')))
    if name=='desk_pin_read':return dict(pin=json.loads(s.store.setting('one_pinned_action','null')))
    if name=='desk_pin':
        old=json.loads(s.store.setting('one_pinned_action','null'))
        if p.get('previous')!=old:raise ValueError('当前行动已经变化，请重新打开')
        value=None
        if not p.get('clear'):
            video=p.get('video');text=p.get('text')
            if not isinstance(video,str) or not re.fullmatch(r'\d{15,22}',video) or not isinstance(text,str) or not 1<=len(text.strip())<=180:raise ValueError('请填写 1–180 字行动并选择已入库笔记')
            if not s.store.rows("SELECT id FROM videos WHERE id=? AND COALESCE(note,'')<>''",(video,)):raise ValueError('来源笔记不存在')
            value=dict(video=video,text=text.strip())
        s.store.set_setting('one_pinned_action',json.dumps(value,ensure_ascii=False));return dict(pin=value)
    if name=='desk_receipt':
        ident=p.get('id')
        if not isinstance(ident,str) or not re.fullmatch(r'[\da-f-]{32,36}',ident):raise ValueError('任务编号无效')
        rows=s.store.rows('SELECT stage,status FROM jobs WHERE id=?',(ident,))
        if not rows:raise ValueError('任务不存在')
        run=Path(root)/'data/jobs'/ident
        route=read_json(run/'analysis-models.json',{})
        return dict(**rows[0],timings=read_json(run/'stage-times.json',{}),route={k:route.get(k) for k in ('review_reason','review_status','final_model','final_effort')})
    raise ValueError('未知工具')
