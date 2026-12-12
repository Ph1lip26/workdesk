"""Assert that the actual packaged Mac executable boots its bundled backend."""
import json,os,re,subprocess,sys,time,urllib.request
from pathlib import Path

def management_headers(state,health,origin):
    if (health.get('service')!='workdesk' or health.get('protocol')!=2 or
        not state.get('instance') or health.get('instance')!=state['instance'] or
        not re.fullmatch('[a-f0-9]{64}',state.get('manager',''))):
        raise ValueError('Unverified local service')
    return {'Origin':origin,'X-Workbench-Token':state['manager'],'Content-Type':'application/json'}

def main():
    if sys.platform!='darwin':raise SystemExit('Packaged Mac boot check requires macOS')
    root=Path(__file__).resolve().parents[1];home=root/'build/mac-packaged-boot'
    if home.exists():raise RuntimeError('Use a fresh synthetic boot directory')
    app=root/'build/dist-mac/mac-arm64/Workdesk.app';exe=app/'Contents/MacOS/Workdesk'
    assert exe.is_file();home.mkdir();vault=home/'synthetic-vault'
    for name in ('处理文件','原始资料'):(vault/name).mkdir(parents=True,exist_ok=True)
    (home/'config.json').write_text(json.dumps(dict(vault_path=str(vault))),encoding='utf-8')
    env=dict(os.environ,WORKDESK_HOME=str(home));env.pop('ELECTRON_RUN_AS_NODE',None)
    env.pop('WORKDESK_PYTHON',None);env.pop('WORKDESK_CONFIG',None)
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}));origin=None;headers=None
    with (home/'boot.log').open('w') as log:
        process=subprocess.Popen([str(exe)],env=env,stdout=log,stderr=log)
        try:
            for _ in range(150):
                assert process.poll() is None,'Packaged executable exited; inspect synthetic boot.log'
                try:
                    state=json.loads((home/'backend.json').read_text());origin=f"http://127.0.0.1:{int(state['port'])}"
                    with opener.open(origin+'/health',timeout=1) as r:health=json.load(r)
                    headers=management_headers(state,health,origin)
                    break
                except (OSError,ValueError,KeyError):pass
                time.sleep(.2)
            else:raise RuntimeError('Actual packaged backend did not start')
            with opener.open(origin+'/',timeout=5) as r:page=r.read().decode('utf-8')
            assert state['manager'] not in page and 'workbench-token' in page
            request=urllib.request.Request(origin+'/api/idle',headers=headers)
            with opener.open(request,timeout=5) as r:assert json.load(r)['idle']
            assert (home/'data/state.sqlite3').is_file()
        finally:
            # Exercise the app's normal guarded shutdown; do not shut the backend down twice.
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=40)
        try:
            with opener.open(origin+'/health',timeout=2) as r:
                if json.load(r).get('instance')==state['instance']:
                    raise RuntimeError('Synthetic backend still running after quit')
        except OSError:pass
        (home/'result.json').write_text(json.dumps(dict(ok=True,actual_packaged_executable=True)),encoding='utf-8')
        print('PASS packaged Mac executable, bundled Python, management channel and safe quit')

if __name__=='__main__':main()
