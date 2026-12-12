"""Queue commands require an immediate transaction or a conditional update."""
import time
import uuid


class QueueStore:
    def set_pause(self,reason):
        with self.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            if reason=='shared' and c.execute("SELECT 1 FROM settings WHERE key='pause_reason' AND value='user'").fetchone():return
            c.executemany('INSERT OR REPLACE INTO settings VALUES(?,?)',[('paused','1' if reason else '0'),('pause_reason',reason)])
    def claim(self,job):
        with self.connect() as c:
            changed=c.execute('''UPDATE jobs SET status='running',stage='dedup',message='按精确视频ID查重',attempt=attempt+1,updated=?
                WHERE id=? AND status='queued' AND cancel=0 AND attempt=?
                AND NOT EXISTS(SELECT 1 FROM settings WHERE key='paused' AND value='1')''',(time.time(),job['id'],job['attempt']))
            return changed.rowcount==1
    def enqueue(self,ids,choice=None):
        added=[];skipped=[]
        with self.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            for vid in ids:
                a=c.execute('SELECT * FROM videos WHERE id=?',(vid,)).fetchone()
                if not a:raise ValueError('视频不在当前列表')
                old=c.execute("SELECT id FROM jobs WHERE video=? AND status IN ('queued','running','needs_review')",(vid,)).fetchone()
                if a['note'] or old:skipped.append(vid);continue
                jid=uuid.uuid4().hex;now=time.time()
                c.execute('INSERT INTO jobs(id,video,status,stage,message,created,updated,analysis_model,analysis_effort) VALUES(?,?,?,?,?,?,?,?,?)',(jid,vid,'queued','queued','等待处理',now,now,*(choice or ('',''))));added.append(jid)
        return dict(added=added,skipped=skipped)
