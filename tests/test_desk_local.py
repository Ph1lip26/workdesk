import datetime as dt,json,sys,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from core import Store
from health import Health
from illness import Illness
from purchases import Purchases
from home import Homepage
from desk_evidence import parts,choose,cues
from desk_transfer import merge,snapshot
from desk_ops import handle

class LocalTools(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name)
        self.vault=self.root/'vault';self.note=self.vault/'处理文件/status.md';self.note.parent.mkdir(parents=True)
        self.note.write_text('> **2025-01-02 健康实报**：头痛，原因未确认。',encoding='utf8')
        (self.root/'homepage.json').write_text(json.dumps(dict(schema=1,sources=[dict(id='bound',path='处理文件/status.md')])),encoding='utf8')
    def service(self,name):
        store=Store(self.root/name)
        return SimpleNamespace(store=store,home=Homepage(self.vault,self.root),health=Health(store),illness=Illness(store),purchases=Purchases(store,self.vault))

    def test_negative_and_later_cancellation(self):
        body='01-02 练习未完成。用户安排：01-04 练习。\n01-03 取消 01-04 练习。'
        self.assertEqual(cues(body,dt.date(2025,1,3),2025),(None,[]))
    def test_confirmed_agenda_and_window(self):
        body='| 日期 | 已确认的安排 |\n| 1/3 | 上午完成复习。[[#topic|新内容]]收尾。 |\n| 1/4—6 | 阅读 |'
        plans=cues(body,dt.date(2025,1,3),2025)[1]
        self.assertEqual([x['text'] for x in plans],['新内容收尾','1/4–6 · 阅读'])
    def test_restore_rechecks_note_location(self):
        a,b=self.service('a.db'),self.service('b.db')
        a.store.upsert(dict(id='1000000000000000001',title='example',kind='video'))
        a.store.execute("UPDATE videos SET note='处理文件/missing.md'")
        pack=snapshot(a.store);preview=merge(b,pack)
        self.assertEqual(preview['missing'],1)
        merge(b,pack,preview['digest'])
        self.assertFalse(snapshot(b.store)['tables']['videos'][0]['note'])
    def test_explicit_only(self):
        body='> **01-02 做题实报**：完成复习。用户安排：第 2 段 01-03 背。\n> **01-02 就医实报**：头痛。\n> **01-02 AI建议**：01-03 考试。'
        current,plans=cues(body,dt.date(2025,1,3),2025)
        self.assertEqual(current['text'],'做题实报');self.assertEqual(plans,[dict(date='2025-01-03',text='第 2 段 背')])
        self.assertEqual(cues(body,dt.date(2025,1,4),2025)[1],[])
    def test_deselected_data_never_enters_model_payload(self):
        d=dict(id='s1',text='完成复习。\n头痛，验尿。',record_id='',excerpt=False)
        rows=parts(d);self.assertEqual([p['checked'] for p in rows],[True,False])
        p=dict(documents=[d],records=[])
        out=choose(p,[rows[0]['key']]);self.assertNotIn('验尿',json.dumps(out,ensure_ascii=False))
        for keys in ([],['bad']):
            with self.assertRaises(ValueError):choose(p,keys)
    def test_blank_restore_roundtrip_conflict_and_atomicity(self):
        a,b=self.service('a.db'),self.service('b.db')
        a.health.save(dict(day='2025-01-02',unit='kg',value=70));a.illness.save(dict(day='2025-01-02',symptoms='合成记录'))
        a.purchases.save(dict(record=dict(title='试用品',status='waiting',origin='user')))
        a.store.upsert(dict(id='1000000000000000001',title='example',kind='video'),favorite=True)
        a.store.execute("update videos set note='处理文件/status.md'")
        handle(a,'desk_pin',dict(previous=None,video='1000000000000000001',text='test step'),self.root)
        data=snapshot(a.store);before=snapshot(b.store);preview=merge(b,data)
        self.assertEqual(snapshot(b.store),before)
        with self.assertRaises(ValueError):merge(b,data,'wrong')
        self.assertEqual(snapshot(b.store),before);merge(b,data,preview['digest'])
        self.assertEqual(snapshot(b.store),data)
        self.assertTrue(all(not v['add'] for v in merge(b,data)['counts'].values()))
        data['tables']['illness_records'][0]['symptoms']='conflict'
        self.assertEqual(merge(b,data)['counts']['illness_records']['conflict'],1)
        data['tables']['videos'][0]['note']='../escape.md'
        with self.assertRaises(ValueError):merge(b,data)
    def test_candidates_and_one_action_require_explicit_choice(self):
        s=self.service('local.db');id='1000000000000000001'
        data=handle(s,'desk_illness',{'source':'bound'},self.root)
        self.assertEqual(data['candidates'][0]['day'],'2025-01-02');self.assertEqual(s.illness.snapshot()['records'],[])
        with self.assertRaises(ValueError):handle(s,'desk_pin',dict(previous=None,video=id,text='try'),self.root)
        s.store.upsert(dict(id=id));s.store.execute("update videos set note='处理文件/status.md'")
        pin=handle(s,'desk_pin',dict(previous=None,video=id,text='try'),self.root)['pin']
        with self.assertRaises(ValueError):handle(s,'desk_pin',dict(previous=None,clear=True),self.root)
        self.assertIsNone(handle(s,'desk_pin',dict(previous=pin,clear=True),self.root)['pin'])
