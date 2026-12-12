"""Portable personal records only. Never import SQL, jobs, credentials, or machine configuration."""
import datetime as dt
import hashlib,json,math,re
from pathlib import PurePosixPath

FIELDS={k:v.split() for k,v in {
    'purchases':'id revision created updated payload','illness_records':'id day symptoms content revision created updated',
    'weight_records':'id day grams revision created updated','weight_imports':'id source day grams',
    'videos':'id title author kind duration favorite favorite_position published_at seen note raw',
    'folders':'id name','membership':'folder video position'}.items()}
def fingerprint(data):return hashlib.sha256(json.dumps(data,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()

def snapshot(store):
    with store.connect() as c:
        c.execute('BEGIN')
        pin=c.execute("SELECT value FROM settings WHERE key='one_pinned_action'").fetchone()
        return dict(format='workdesk-personal/1',pin=json.loads(pin[0]) if pin else None,tables={t:[dict(x) for x in c.execute('SELECT '+','.join(cols)+' FROM '+t)] for t,cols in FIELDS.items()})

def validate(service,t,row):
    if not isinstance(row,dict) or set(row)!=set(FIELDS[t]):raise ValueError('备份字段不匹配')
    for k,v in row.items():
        if k in ('seen','duration'):
            if type(v) not in (float,int) or not math.isfinite(v) or v<0:raise ValueError('备份数值无效')
        elif k in ('revision','favorite','favorite_position','published_at','position','grams'):
            if v is None and k in ('favorite_position','position','published_at'):continue
            if type(v)!=int or not 0<=v<2**63 or (k=='grams' and not 1000<=v<=500000) or (k=='revision' and v<1) or (k=='favorite' and v>1):raise ValueError('备份数值无效')
        else:
            if not isinstance(v,str) or '\0' in v or len(v)>60000:raise ValueError('备份文本无效')
            if k in ('note','raw','source') and v:
                p=PurePosixPath(v)
                if not p.parts or '\\' in v or ':' in v or '..' in p.parts or p.parts[0] not in ('原始资料','处理文件','输出文件') or p.suffix!='.md':raise ValueError('仅支持库内相对笔记路径')
            if k=='day' and (dt.date.fromisoformat(v).isoformat()!=v or dt.date.fromisoformat(v)>dt.date.today()):raise ValueError('记录日期无效')
            if k in ('created','updated'):dt.datetime.fromisoformat(v)
            if k=='kind' and v not in ('images','video'):raise ValueError('作品类型无效')
            if k in ('id','folder','video'):
                pattern=(r'\d{15,22}' if t=='videos' or k=='video' else r'[\w-]{1,100}' if t in ('folders','membership') else r'[0-9a-fA-F-]{32,36}')
                if not re.fullmatch(pattern,v):raise ValueError('记录编号无效')
    if t=='purchases':
        obj=json.loads(row['payload'])
        if obj!=service.purchases.validate(obj):raise ValueError('购买记录包含未知或不规范的字段')
    if t=='illness_records' and (not row['symptoms'].strip() or len(row['symptoms'])>300 or len(row['content'])>10000):raise ValueError('症状记录格式不正确')

def merge(service,pack,confirm=None):
    if not isinstance(pack,dict) or pack.get('format')!='workdesk-personal/1' or not isinstance(pack.get('tables'),dict) or set(pack['tables'])!=set(FIELDS):raise ValueError('不是支持的 Workdesk 私人备份')
    adds={};counts={};available={};missing=0;blocked_weights=set()
    with service.store.connect() as c:
        c.execute('BEGIN IMMEDIATE' if confirm else 'BEGIN')
        for t,cols in FIELDS.items():
            rows=pack['tables'][t]
            if not isinstance(rows,list) or len(rows)>50000:raise ValueError('备份条目过多')
            keys=['folder','video'] if t=='membership' else ['id']
            key=lambda x:tuple(x[k] for k in keys)
            current={key(x):dict(x) for x in c.execute('SELECT '+','.join(cols)+' FROM '+t)}
            days={x['day'] for x in current.values() if 'day' in x}
            if t=='weight_records':
                blocked_weights={x['id'] for x in rows if isinstance(x,dict) and isinstance(x.get('id'),str)
                    and ((x['id'],) in current and current[(x['id'],)]!=x or (x['id'],) not in current and x.get('day') in days)}
            natural={(x['source'],x['day'],x['grams']) for x in current.values()} if t=='weight_imports' else set()
            same=conflict=0;added=[];seen=set()
            for row in rows:
                validate(service,t,row);k=key(row)
                if t=='videos' and k not in current:
                    row=dict(row)
                    for field in ('note','raw'):
                        if not row[field]:continue
                        dest=(service.home.vault/row[field]).resolve()
                        if not dest.is_relative_to(service.home.vault.resolve()) or not dest.is_file():
                            row[field]='';missing+=1
                if t=='membership' and ((row['video'],) not in available['videos'] or (row['folder'],) not in available['folders']):raise ValueError('收藏夹关联缺少来源项目')
                if k in seen:raise ValueError('备份中存在重复编号')
                seen.add(k)
                if k in current:
                    if current[k]==row:same+=1
                    else:conflict+=1
                elif t=='weight_records' and row['day'] in days:conflict+=1
                elif t=='illness_records' and any(x['day']==row['day'] and x['symptoms']==row['symptoms'] and x['content']==row['content'] for x in current.values()):same+=1
                elif t=='weight_imports' and row['id'] in blocked_weights:conflict+=1
                elif t=='weight_imports' and (row['source'],row['day'],row['grams']) in natural:conflict+=1
                else:
                    added.append(row)
                    if t=='weight_imports':natural.add((row['source'],row['day'],row['grams']))
            if t in ('videos','folders'):available[t]=set(current)|seen
            adds[t]=added;counts[t]={'add':len(added),'same':same,'conflict':conflict}
        pin=pack.get('pin')
        if pin is not None and (not isinstance(pin,dict) or set(pin)!={'video','text'} or not isinstance(pin['video'],str) or (pin['video'],) not in available['videos'] or not isinstance(pin['text'],str) or not 1<=len(pin['text'].strip())<=180):raise ValueError('首页行动缺少有效来源或内容')
        raw=c.execute("SELECT value FROM settings WHERE key='one_pinned_action'").fetchone()
        local=json.loads(raw[0]) if raw else None
        pin_ok=False
        if pin:
            found=c.execute('SELECT note FROM videos WHERE id=?',(pin['video'],)).fetchone()
            pin_ok=bool(found[0] if found else any(v['id']==pin['video'] and v['note'] for v in adds['videos']))
        insert_pin=bool(pin and not local and pin_ok)
        counts['pin']=dict(add=int(insert_pin),same=int(bool(pin and local==pin)),conflict=int(bool(pin and not insert_pin and local!=pin)))
        token=fingerprint([pack,counts,adds,missing,str(service.home.vault.resolve())])
        if confirm is not None:
            if token!=confirm:raise ValueError('预览后数据已变，请重新选择备份')
            for t,rows in adds.items():
                cols=FIELDS[t];sql='INSERT INTO '+t+'('+','.join(cols)+') VALUES('+','.join('?' for _ in cols)+')'
                c.executemany(sql,([row[k] for k in cols] for row in rows))
                if t=='videos':
                    c.executemany("UPDATE videos SET cover='',url=? WHERE id=?",((f"https://www.douyin.com/{'note' if row['kind']=='images' else 'video'}/{row['id']}",row['id']) for row in rows))
            if insert_pin:c.execute("INSERT OR REPLACE INTO settings VALUES('one_pinned_action',?)",(json.dumps(pin,ensure_ascii=False),))
    return dict(counts=counts,digest=token,missing=missing,vault=service.home.vault.name)
