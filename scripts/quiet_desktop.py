"""Run a Workdesk Windows GUI fixture on a new Win32 desktop. Never switch the input desktop."""
import ctypes as C
from ctypes import wintypes as W
import os, subprocess, sys, uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SUITES = {'native_smoke','summary_ui_smoke','integrated_ui_smoke','illness_smoke','native_setup_smoke'}
u, k = (C.WinDLL(d, use_last_error=True) for d in ('user32','kernel32'))
H, D, P, S = W.HANDLE, W.DWORD, C.c_void_p, W.LPWSTR
def api(dll, name, result, *args):
    f=getattr(dll,name); f.argtypes=args; f.restype=result; return f
def need(value):
    if not value: raise C.WinError(C.get_last_error())
    return value

class Startup(C.Structure):
    _fields_=[('cb',D),('reserved',S),('desktop',S),('title',S)]+[(x,D) for x in 'x y width height xchars ychars fill flags'.split()]+[('show',W.WORD),('cb2',W.WORD),('lp2',P),('stdin',H),('stdout',H),('stderr',H)]
class Process(C.Structure):
    _fields_=[('process',H),('thread',H),('pid',D),('tid',D)]
class Thread(C.Structure):
    _fields_=[(x,D) for x in 'size usage tid pid base delta flags'.split()]

close=api(k,'CloseHandle',W.BOOL,H)
close_desk=api(u,'CloseDesktop',W.BOOL,H)
def desktop_name(handle):
    buf=C.create_unicode_buffer(256); needed=D()
    need(api(u,'GetUserObjectInformationW',W.BOOL,H,C.c_int,P,D,C.POINTER(D))(handle,2,buf,C.sizeof(buf),C.byref(needed)))
    return buf.value
def input_name():
    h=need(api(u,'OpenInputDesktop',H,D,W.BOOL,D)(0,False,1))
    try:return desktop_name(h)
    finally:close_desk(h)
def verify(pid):
    expected=os.environ.get('WORKDESK_TEST_DESKTOP','')
    if not expected.startswith('WorkdeskTest-') or expected==input_name():return False
    # Inspect the invoking Electron process, not the Python helper's desktop.
    snap=api(k,'CreateToolhelp32Snapshot',H,D,D)(4,0)
    if snap==P(-1).value:return False
    row=Thread();row.size=C.sizeof(row)
    try:
        more=api(k,'Thread32First',W.BOOL,H,C.POINTER(Thread))(snap,C.byref(row))
        while more:
            if row.pid==pid:
                h=api(u,'GetThreadDesktop',H,D)(row.tid)
                if h and desktop_name(h)==expected:return True
            more=api(k,'Thread32Next',W.BOOL,H,C.POINTER(Thread))(snap,C.byref(row))
    finally:close(snap)
    return False

def run(suite):
    if suite not in SUITES:raise ValueError('Unknown fixture')
    home=Path(os.environ['WORKDESK_HOME']).resolve()
    if not home.is_relative_to(ROOT/'build') or (suite!='native_setup_smoke' and home!=ROOT/'build/native-test'):raise ValueError('Synthetic profile required')
    name='WorkdeskTest-'+uuid.uuid4().hex
    desktop=need(api(u,'CreateDesktopW',H,S,S,P,D,D,P)(name,None,None,0,0x01ff,None))
    try:
        if desktop_name(desktop)!=name or input_name()==name:raise RuntimeError('No isolated desktop')
        si=Startup();si.cb=C.sizeof(si);si.desktop=name
        pi=Process()
        exe=ROOT/'node_modules/electron/dist/electron.exe'
        args=C.create_unicode_buffer(subprocess.list2cmdline([str(exe),str(ROOT/'scripts'/(suite+'.cjs'))]))
        os.environ['WORKDESK_TEST_DESKTOP']=name
        report=home/('guard-'+name+'.json')
        os.environ['WORKDESK_GUARD_REPORT']=str(report)
        need(api(k,'CreateProcessW',W.BOOL,S,S,P,P,W.BOOL,D,P,S,C.POINTER(Startup),C.POINTER(Process))(str(exe),args,None,None,False,0,None,str(ROOT),C.byref(si),C.byref(pi)))
        try:
            if api(k,'WaitForSingleObject',D,H,D)(pi.process,0xffffffff)!=0:raise RuntimeError('Test wait failed')
            code=D();need(api(k,'GetExitCodeProcess',W.BOOL,H,C.POINTER(D))(pi.process,C.byref(code)))
            if code.value==78:
                print('Desktop guard:',report.read_text() if report.is_file() else 'no-verification-report',flush=True)
            return code.value
        finally:close(pi.thread);close(pi.process)
    finally:close_desk(desktop)

if __name__=='__main__':
    if len(sys.argv)==3 and sys.argv[1]=='--verify':
        try:ok=verify(int(sys.argv[2]))
        except OSError as e:
            print('desktop-api-'+str(e.winerror),flush=True);sys.exit(78)
        if not ok:print('desktop-mismatch-or-inaccessible',flush=True)
        sys.exit(0 if ok else 78)
    sys.exit(run(sys.argv[1]))
