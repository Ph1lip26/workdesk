"""Create an independent, initially empty Mac preview profile, never a Windows import."""
import json,os,sys
from pathlib import Path

def initialize(home):
    vault=home/'sandbox'
    config=home/'config.json'
    home.mkdir(mode=0o700,parents=True,exist_ok=True)
    if home.is_symlink() or vault.is_symlink() or config.is_symlink():
        raise ValueError('预览目录不能使用符号链接')
    expected={'vault_path':str(vault)}
    if config.exists() and json.loads(config.read_text(encoding='utf8'))!=expected:
        raise ValueError('预览目录已有其他配置，未覆盖。请先检查预览目录。')
    for name in ('处理文件','原始资料','输出文件'):
        folder=vault/name
        if folder.is_symlink():raise ValueError('预览子目录不能使用符号链接')
        folder.mkdir(parents=True,exist_ok=True)
    if not config.exists():
        with config.open('x',encoding='utf8') as f:json.dump(expected,f)
    layout=home/'homepage.json'
    if not layout.exists():
        with layout.open('x',encoding='utf8') as f:
            json.dump({'schema':1,'stage':{'title':'Mac 本地预览','focus':'体验导航和本地记录，未连接个人知识库。'}},f)

if __name__=='__main__':
    home=Path.home()/'Library/Application Support/workdesk-preview'
    if sys.platform!='darwin' or os.environ.get('WORKDESK_HOME')!=str(home):
        raise SystemExit('Use the Mac preview launcher')
    initialize(home)
