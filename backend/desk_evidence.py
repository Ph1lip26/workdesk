"""Local-only cues from explicit dates; never promotes a suggestion to a task."""
import datetime as dt
import re
from home import plain,table_rows

PRIVATE=re.compile(r'健康|就诊|验尿|发热|咽痛|咳嗽|疼痛|药物|生病|就医|头孢|处方|尿(?:频|痛|路|检|培养)|腹泻|头痛|头晕|用药|病历|体温|体重|发烧|心慌|月经|症状|诊断|治疗|用药|剂量|医院|服药|疾病')
DATE=r'(?<!\d)(?:(20\d{2})[-/年])?(\d{1,2})[-/月](\d{1,2})(?:日)?(?!\d)'
def dated(m,year):
    try:return dt.date(int(m[1] or year),int(m[2]),int(m[3]))
    except ValueError:return None

def dated_rows(body,day,year,*,confirmed=False):
    """Read a confirmed agenda or legacy table, never infer a date from a weekday."""
    header={}
    for row in table_rows(body):
        if '日期' in row:
            header={s:i for i,s in enumerate(row)}
            continue
        def cell(label,index):
            i=header.get(label,index)
            return row[i] if 0<=i<len(row) else ''
        if confirmed and ('已确认的安排' not in header or len(row)!=len(header)):continue
        if not confirmed and len(row)<4:continue
        dates=re.split(r'\s*(?:—|–|~|至|～)\s*',cell('日期',0))
        if len(dates)>2:continue
        match=re.fullmatch(DATE,dates[0])
        due=dated(match,year) if match else None
        if not due:continue
        end=due
        if len(dates)==2:
            tail=dates[1]
            if re.fullmatch(r'\d{1,2}日?',tail):tail=f'{due.month}/'+tail
            last=re.fullmatch(DATE,tail)
            end=dated(last,due.year) if last else None
            if not end or end<due:continue
        if end<day or due>day+dt.timedelta(days=6):continue
        status=cell('状态',2)
        task=cell('已确认的安排',-1) if confirmed else cell('任务',header.get('安排',3))
        note=cell('备注',4)
        if re.search('✅|取消|待定|^已?完成$|^已完成',status) or '✅' in cell('星期',1):continue
        if not confirmed and re.search('不重复|已提前完成|已取消|已完成',note):continue
        for item in (re.split('[。；;]',task) if confirmed else [task]):
            item=item.strip()
            if not item or item in ('—','-','无') or PRIVATE.search(item):continue
            if re.search(r'^(?:休息|待定|待安排|待确认|未安排|未记录|待补|不排|取消|已背)|已(?:提前)?完成|已取消|不重复|(?:^|上午|下午|晚上)完成',item):continue
            uncertain=bool(re.search('未完成|待确认|未收到|未报完成|未确认|待核实|待定',status+item+note))
            prefix=f'{dates[0]}–{dates[1]} · ' if len(dates)>1 else ''
            subday=re.match(r'(\d{1,2})\s*日(?:\s*|$)',item) if len(dates)>1 else None
            if subday and due.month==end.month:
                if not max(day,due).day<=int(subday[1])<=end.day:continue
                yield due.replace(day=int(subday[1])),item,note,uncertain
            else:yield max(day,due),prefix+item,note,uncertain

def cues(body,day,year):
    latest=None;plans=[];removed=[]
    for date,task,_,uncertain in dated_rows(body,day,year,confirmed=True):
        if not uncertain:plans.append(dict(date=date.isoformat(),text=task[:100]))
    for line in body.splitlines():
        line=plain(line).lstrip('> ').strip()
        m=re.match(DATE,line)
        if not m:continue
        recorded=dated(m,year)
        if not recorded or recorded>day:continue
        title,_,detail=line[m.end():].strip(' ：:').partition('：')
        if PRIVATE.search(line):continue
        for date_match in re.finditer(DATE,line[m.end():]):
            target=dated(date_match,recorded.year)
            if not target:continue
            tail=line[m.end()+date_match.end():].strip(' ：:')
            if '取消' in line[:m.end()+date_match.start()] or re.match('取消|已取消',tail) or re.match('[^，。；]{1,45}已取消',tail):
                what=re.split('[，。；;]',tail)[0].replace('已取消','').replace('取消','').strip(' ：:')
                if what:removed.append((target.isoformat(),what))
        if not re.search('未(?:能|曾|全部)?完成|尚未|没有完成|没完成|不算完成|未背|未做|取消|待定',line[:250]) and not re.search('建议|计划|安排|待核实',title) and re.search('实报|完成|已背|已做|已完成|已订正|已过关',line[:250]):
            if not latest or recorded.isoformat()>latest['date']:
                score=re.search(r'\d{1,3}(?:\.\d+)?\s*/\s*\d{2,3}',detail)
                event=re.split(r'[。；]',title or detail)[0]
                if score:event=re.sub(r'，?用户实报','',event)+' · '+score[0]
                latest=dict(date=recorded.isoformat(),text=event[:95])
        for part in re.split('[。；;]',line):
            if not re.search('用户安排|本人安排|我安排|用户计划|我计划|用户定',part) or re.search('建议|可能|假设|取消|预计|待确认',part):continue
            anchor=re.search('用户安排|本人安排|我安排|用户计划|我计划|用户定',part)
            for match in re.finditer(DATE,part):
                if match.start()<anchor.end():continue
                due=dated(match,recorded.year)
                if not due or not day<=due<=day+dt.timedelta(days=6):continue
                # Ranges describe a window, not two due dates.
                if re.search(r'[—–~至]\s*$',part[:match.start()]) or re.match(r'\s*[—–~至]',part[match.end():]):continue
                clause=re.split('[，,；;。]',part[match.end():])[0].strip(' ：:）)')
                if not clause or re.search('已完成|已背|取消|待定',clause):continue
                prefix=re.split('[，,：:]',part[:match.start()])[-1].strip()
                task=(prefix+' '+clause).strip() if len(prefix)<35 else clause
                item=dict(date=due.isoformat(),text=task[:100])
                if item not in plans:plans.append(item)
    plans=[x for x in plans if not any(x['date']==d and x['text']==s for d,s in removed)]
    return latest,sorted(plans,key=lambda x:x['date'])

def parts(doc):
    # Logical blocks (one table row or note paragraph per entry).
    return [dict(key=f"{doc['id']}:{i}",text=line,checked=not bool(PRIVATE.search(line)))
            for i,line in enumerate(doc['text'].splitlines()) if line.strip()]

def choose(payload, keys):
    if not isinstance(keys,list) or not keys or len(keys)>5000 or not all(isinstance(x,str) for x in keys):
        raise ValueError('请选择本次发送的段落')
    wanted=set(keys);seen=set();docs=[]
    for doc in payload['documents']:
        rows=[p for p in parts(doc) if p['key'] in wanted]
        if rows:
            seen.update(p['key'] for p in rows)
            docs.append(dict(doc,text='\n'.join(p['text'] for p in rows),excerpt=doc['excerpt'] or len(rows)!=len(parts(doc))))
    if seen!=wanted:raise ValueError('选择的段落已变化，请重新预览')
    return dict(payload,documents=docs,records=[x for x in payload['records'] if any(d['record_id']==x['id'] for d in docs)])
