const fs=require('node:fs'),path=require('node:path'),os=require('node:os');

const tools={
  codex_path:['Codex.app','Contents/Resources/codex','codex'],
  obsidian_path:['Obsidian.app','Contents/MacOS/Obsidian','obsidian']
};
function executable(file){
  try{if(!fs.statSync(file).isFile())return false;fs.accessSync(file,fs.constants.X_OK);return true}
  catch{return false}
}
function resolveTool(kind,selected,check=executable){
  if(!Object.hasOwn(tools,kind)||typeof selected!=='string'||!path.isAbsolute(selected))return '';
  const [app,relative]=tools[kind];
  if(/\.app\/?$/i.test(selected)){
    if(path.basename(selected).toLowerCase()!==app.toLowerCase())return '';
    selected=path.join(selected,relative);
  }
  return check(selected)?selected:'';
}
function suggestTools(config,home=os.homedir(),check=executable){
  const proposed={...config};
  for(const [key,[app,,bin]] of Object.entries(tools)){
    if(proposed[key])continue;
    const candidates=['/opt/homebrew/bin','/usr/local/bin',path.join(home,'.local/bin')].map(dir=>path.join(dir,bin));
    for(const dir of ['/Applications',path.join(home,'Applications')])candidates.push(path.join(dir,app));
    for(const file of candidates){
      const actual=resolveTool(key,file,check);
      if(actual){proposed[key]=actual;break}
    }
  }
  return proposed;
}
function menu({show,settings,quit,navigate}){
  return [
    {label:'Workdesk',submenu:[{label:'打开工作台',click:show},
      {label:'连接设置…',accelerator:'Command+,',click:settings},{type:'separator'},
      {role:'hide'},{role:'hideOthers'},{role:'unhide'},{type:'separator'},
      {label:'退出 Workdesk',accelerator:'Command+Q',click:quit}]},
    {role:'editMenu'},
    {label:'前往',submenu:['home','douyin','purchases','health'].map((id,i)=>({
      id:'goto-'+id,label:['首页','抖音收藏','购买决策夹','个人健康'][i],
      accelerator:'Command+'+(i+1),click:()=>navigate(id)
    }))},
    {role:'windowMenu'}
  ];
}
module.exports={resolveTool,suggestTools,menu};
