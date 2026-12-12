'use strict';
const crypto=require('node:crypto');
const derive=require('node:util').promisify(crypto.scrypt);
const format='workdesk-sealed/1';
async function key(password,salt){
  if(typeof password!=='string'||password.length<10||password.length>256)throw Error('请输入 10–256 位备份密码');
  return derive(password,salt,32,{N:65536,r:8,p:1,maxmem:96*1024*1024});
}
async function seal(text,password){
  const salt=crypto.randomBytes(16),iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',await key(password,salt),iv);
  const data=Buffer.concat([cipher.update(text,'utf8'),cipher.final(),cipher.getAuthTag()]);
  return JSON.stringify({format,blob:Buffer.concat([salt,iv,data]).toString('base64')});
}
async function open(pack,password){
  if(pack?.format!==format||typeof pack.blob!=='string'||pack.blob.length>6*1024*1024)throw Error('备份格式不匹配');
  const bytes=Buffer.from(pack.blob,'base64');
  if(bytes.length<45||bytes.length>4*1024*1024+44)throw Error('备份大小不正确');
  const decipher=crypto.createDecipheriv('aes-256-gcm',await key(password,bytes.subarray(0,16)),bytes.subarray(16,28));
  decipher.setAuthTag(bytes.subarray(-16));
  try{return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28,-16)),decipher.final()]).toString('utf8'))}
  catch{throw Error('备份密码不正确或文件损坏')}
}
module.exports={seal,open};
