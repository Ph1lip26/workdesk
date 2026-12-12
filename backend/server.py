"""Local-only UI and durable queue. No external inbound access or arbitrary file API."""
import argparse, hmac, json, os, secrets, threading
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlparse,parse_qs
from core import Service, ROOT, BUNDLE
from branding import brand_png, brand_mark
from appearance import read_mode

def own_profile():
    # The OS releases the lock on process exit, including abnormal shutdown.
    f=(ROOT/'data'/'workdesk.lock')
    f.parent.mkdir(parents=True,exist_ok=True)
    handle=f.open('a+b')
    try:
        if os.name=='nt':
            import msvcrt
            handle.seek(0);msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
        else:
            import fcntl
            fcntl.flock(handle,fcntl.LOCK_EX|fcntl.LOCK_NB)
        return handle
    except OSError:
        handle.close()
        raise RuntimeError('同一配置已有后台或无法取得独占锁，未启动第二个写入者') from None

PREVIEW_ACTIONS=frozenset({
    'shutdown','appearance','open_refresh','navigation_motion','module_order','home_layout',
    'purchase_save','health_save','health_delete','health_sync','illness_save','illness_delete',
    'refresh','douyin_models'
})

def main():
    p=argparse.ArgumentParser();p.add_argument('--port',type=int,default=8767);a=p.parse_args()
    offline=os.environ.get('WORKDESK_OFFLINE_PREVIEW')=='1'
    owner=own_profile()
    manager=os.environ.pop('WORKDESK_MANAGER','')
    def busy():
        return bool(service.note_check=='checking' or service.store.rows("SELECT id FROM jobs WHERE status IN ('queued','running') LIMIT 1") or service.sync_lock.locked() or service.auth_lock.locked() or service.ideas.busy or (getattr(service,'summaries',None) and service.summaries.busy))
    service=Service(defer_index=True);token=secrets.token_urlsafe(32);host=f'127.0.0.1:{a.port}';origin=f'http://{host}';service.origin=origin;command_lock=threading.Lock()
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def send(self,status,body,kind='application/json; charset=utf-8'):
            if isinstance(body,(dict,list)):body=json.dumps(body,ensure_ascii=False).encode('utf-8')
            elif isinstance(body,str):body=body.encode('utf-8')
            self.send_response(status);self.send_header('Content-Type',kind);self.send_header('Content-Length',str(len(body)));self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff');self.send_header('Referrer-Policy','no-referrer');self.send_header('X-Frame-Options','DENY');self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://*.douyinpic.com https://*.douyincdn.com https://*.byteimg.com https://*.douyin.com data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");self.end_headers();self.wfile.write(body)
        def allowed(self,api=False):
            if self.headers.get('Host')!=host:return False
            if self.headers.get('Origin') not in (None,origin):return False
            supplied=self.headers.get('X-Workbench-Token','')
            route=urlparse(self.path).path
            if not supplied.isascii():return False
            if manager and route in ('/api/shutdown','/api/idle'):return hmac.compare_digest(supplied,manager)
            if manager and route=='/api/desk_export' and hmac.compare_digest(supplied,manager):return True
            return not api or hmac.compare_digest(supplied,token)
        def do_GET(self):
            path=urlparse(self.path).path
            if not self.allowed(path.startswith('/api/')):self.send(403,dict(error='仅允许本机工作台访问'));return
            if path=='/':
                page=(BUNDLE/'static/index.html').read_text(encoding='utf-8').replace('__TOKEN__',token).replace('__APPEARANCE__',read_mode(ROOT))
                self.send(200,page,'text/html; charset=utf-8')
            elif path=='/health':self.send(200,dict(ok=True,service='workdesk',protocol=2,instance=os.environ.get('WORKDESK_INSTANCE','')))
            elif path=='/brand':
                image,kind=brand_mark(ROOT,BUNDLE/'static/brand.png')
                self.send(200,image,kind)
            elif path in ('/brand.png','/favicon.ico'):
                self.send(200,brand_png(ROOT,'mark.png' if path=='/brand.png' else 'icon.png',BUNDLE/'static/brand.png'),'image/png')
            elif path=='/api/idle':self.send(200,dict(idle=not busy()))
            elif path=='/api/state':
                query=parse_qs(urlparse(self.path).query)
                self.send(200,service.snapshot(catalog=query.get('catalog',[None])[0],jobs_revision=query.get('jobs',[None])[0],window=query if 'paged' in query else None))
            elif path=='/api/sync_status':self.send(200,service.sync_status())
            elif path=='/api/home':self.send(200,service.home.snapshot())
            elif path=='/api/summaries':self.send(200,service.summaries.snapshot())
            elif path=='/api/purchases':self.send(200,service.purchases.snapshot())
            elif path=='/api/health':self.send(200,service.health.snapshot())
            elif path=='/api/illness':self.send(200,service.illness.snapshot())
            elif path=='/api/actions':self.send(200,service.ideas.snapshot())
            elif path=='/api/preview':
                jid=parse_qs(urlparse(self.path).query).get('id',[''])[0];rows=service.store.rows('SELECT result FROM jobs WHERE id=?',(jid,));self.send(200,json.loads(rows[0]['result']) if rows and rows[0]['result'] else {})
            elif path in ('/desk-tools.js','/queue-confirm.js','/app.js','/home.js','/health.js','/illness.js','/summaries.js','/rail-order.js','/purchases.js','/shell.js','/theme.js','/action-ideas.js','/style.css','/appearance.css','/action-ideas.css'):
                self.send(200,(BUNDLE/'static'/path[1:]).read_bytes(),'text/javascript; charset=utf-8' if path.endswith('.js') else 'text/css; charset=utf-8')
            else:self.send(404,dict(error='不存在'))
        def do_POST(self):
            if not self.allowed(True):self.send(403,dict(error='访问被拒绝'));return
            try:length=int(self.headers.get('Content-Length','0'))
            except ValueError:self.send(400,dict(error='请求长度无效'));return
            limit=5*1024*1024 if urlparse(self.path).path in ('/api/desk_restore_preview','/api/desk_restore') else 100000
            if not 0<length<=limit:self.send(413,dict(error='请求过大或为空'));return
            try:
                data=json.loads(self.rfile.read(length));name=urlparse(self.path).path.removeprefix('/api/')
                if not isinstance(data,dict):raise ValueError('请求格式错误')
                if offline and name not in PREVIEW_ACTIONS:
                    raise ValueError('当前为 Mac 离线预览，请在完整构建版使用此功能。')
                if name in ('open_note','open_home_note','open_purchase_note','open_summary_note'):
                    if service.stop.is_set():raise ValueError('工作台正在退出')
                    self.send(200,service.action(name,data));return
                with command_lock:
                    if service.stop.is_set():raise ValueError('工作台正在退出，请重新打开后操作')
                    if name=='shutdown':
                        if busy():raise ValueError('有排队任务、处理任务、摘要生成、同步或登录检查，不能关闭')
                        # Close only the exact owned login worker, preserving its profile.
                        result=service.bridge.request('close',timeout=20)
                        if not result.get('ok'):raise RuntimeError('后台登录连接尚未关闭；未强制终止进程，请重试')
                        service.stop.set();self.send(200,dict(ok=True));threading.Thread(target=server.shutdown,daemon=True).start();return
                    result=service.action(name,data)
                self.send(200,result)
            except (ValueError,RuntimeError) as e:self.send(400,dict(error=str(e)))
            except Exception:self.send(500,dict(error='本机处理异常；已有数据保留，请检查任务日志'))
    server=ThreadingHTTPServer(('127.0.0.1',a.port),Handler)
    print(json.dumps(dict(service='workdesk',origin=origin),ensure_ascii=False),flush=True)
    threading.Thread(target=service.initialize,kwargs={'start_worker':False} if offline else {},daemon=True).start()
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:service.stop.set();server.server_close();owner.close()

if __name__=='__main__':main()
