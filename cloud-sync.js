/* GOFO V2.0: read-only + editor codes enforced by Supabase RPC.
   Passwords never live in GitHub, URLs or localStorage. All cloud edits are granular.
   Server-side SQL is the source of truth. */
(()=>{'use strict';
 const cfg=window.GOFO_CLOUD_CONFIG||{};
 const url=String(cfg.supabaseUrl||'').trim().replace(/\/$/,'');
 const key=String(cfg.publishableKey||'').trim();
 const enabled=/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)&&!!key;
 window.GOFO_CLOUD_ENABLED=enabled;
 window.GOFO_ACCESS_ROLE=enabled?'locked':'demo';
 let pass='', role='locked', base=null, shadow=null, callbacks={}, queue=[], busy=false, pollTimer=null, deferred=false;
 const $=id=>document.getElementById(id);
 const deep=x=>JSON.parse(JSON.stringify(x));
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 function status(msg,kind='normal'){const el=$('cloudStatus');if(el){el.textContent=msg;el.dataset.kind=kind;}}
 function gate(show,title,help){const el=$('cloudGate');if(!el)return;el.hidden=!show;if(title)$('cloudTitle').textContent=title;if(help)$('cloudDescription').textContent=help;}
 async function rpc(name,args){
  let res;
  try{res=await fetch(`${url}/rest/v1/rpc/${name}`,{method:'POST',headers:{'Content-Type':'application/json',apikey:key},body:JSON.stringify(args),cache:'no-store'});}
  catch(e){throw Error('网络连接失败：'+e.message)}
  const obj=await res.json().catch(()=>({}));
  if(!res.ok){const err=Error(obj.message||`HTTP ${res.status}`);err.code=obj.code||'';throw err;}return obj;
 }
 function mapChanges(oldList=[],newList=[]){
  const a=new Map(oldList.map(x=>[String(x.id),x])),b=new Map(newList.map(x=>[String(x.id),x]));
  const ids=new Set([...a.keys(),...b.keys()]);const out=[];
  for(const id of ids){const before=a.get(id)||null,after=b.get(id)||null;if(!eq(before,after))out.push({id,before,after});}
  return out;
 }
 function delta(prev,next){
  const patch={stops:mapChanges(prev.stops||[],next.stops||[]),territories:mapChanges(prev.territories||[],next.territories||[])};
  for(const field of ['dsps','disabledRegistry'])if(!eq(prev[field]||[],next[field]||[]))patch[field]={before:prev[field]||[],after:next[field]||[]};
  const already=new Set((prev.activity||[]).map(x=>x.id));
  patch.activity=(next.activity||[]).filter(x=>!already.has(x.id));
  return patch;
 }
 function empty(p){return !p.stops.length&&!p.territories.length&&!p.dsps&&!p.disabledRegistry&&!p.activity.length;}
 function applyRemote(data,revision,{force=false}={}){
  if(!data||!Array.isArray(data.stops)||!Array.isArray(data.territories))throw Error('远端数据格式错误');
  base=deep(data);shadow=deep(data);
  if(force||!callbacks.isEditing||!callbacks.isEditing()){callbacks.onLoad(deep(data));deferred=false;}
  else deferred=true;
  if(revision!=null)window.GOFO_CLOUD_REVISION=Number(revision);
 }
 function setRole(r){
  role=r;window.GOFO_ACCESS_ROLE=r;
  document.body.classList.toggle('gofo-viewer',r==='viewer');
  document.body.classList.toggle('gofo-editor',r==='editor');
  const label=$('gofoRoleTag');if(label)label.textContent=r==='editor'?'✏️ 编辑模式':r==='viewer'?'👁️ 只读模式':'离线预览';
  const pw=$('gofoPasswordSettings');if(pw)pw.hidden=r!=='editor';
  if(callbacks.onRole)callbacks.onRole(r);
 }
 async function login(password){
  const v=await rpc('gofo_read',{p_passphrase:password});
  if(!['editor','viewer'].includes(v.role))throw Error('无效的访问身份');
  pass=password;setRole(v.role);
  if(v.data){applyRemote(v.data,v.revision,{force:true});}
  else{
   base=null;shadow=null;
   if(v.role==='viewer')status('共享数据库尚未导入数据，请联系编辑人员','warn');
   else status('数据库为空 · 请从「导入」上传私有数据','warn');
  }
  gate(false);if(v.data)status(v.role==='viewer'?'● 已连接 · 只读':'● 已连接 · 可以编辑','ok');
  if(pollTimer)clearInterval(pollTimer);
  pollTimer=setInterval(poll,12000);
 }
 async function poll(){
  if(!pass||busy||queue.length)return;
  try{
   const v=await rpc('gofo_read',{p_passphrase:pass});
   if(v.role!==role){setRole(v.role);}
   if(v.data&&(!base||!eq(v.data,base))){
     if(callbacks.isEditing&&callbacks.isEditing()){deferred=true;status('同事已更新数据 · 完成当前操作后刷新','warn');return;}
     applyRemote(v.data,v.revision,{force:true});status(role==='viewer'?'● 只读 · 已同步':'● 已同步','ok');
   }else if(deferred&&!callbacks.isEditing?.()){applyRemote(v.data,v.revision,{force:true});}
  }catch(e){
   if(/ACCESS_DENIED|EDITOR_ONLY/.test(e.message)){
     pass='';queue.length=0;setRole('locked');gate(true,'访问密码已更新','请使用新密码重新登录。');
     status('密码已更改 · 需要重新登录','error');
   }else status('网络不稳定 · 无法刷新','warn');
  }
 }
 async function flush(){
  if(busy||role!=='editor'||!pass)return;
  busy=true;
  while(queue.length){
   const job=queue.shift();
   status('正在保存到团队数据库…','warn');
   try{
    const result=job.initial
     ?await rpc('gofo_initialize',{p_passphrase:pass,p_data:job.snapshot})
     :await rpc('gofo_patch',{p_passphrase:pass,p_patch:job.patch});
    base=deep(result.data);window.GOFO_CLOUD_REVISION=Number(result.revision)||0;
    status('● 保存成功 · 已同步','ok');
   }catch(e){
    queue.length=0;
    status('保存失败 · 已取消未完成更改','error');
    let help=/STOP_CONFLICT|GROUP_CONFLICT/.test(e.message)
      ?'其他同事同时修改了同一个Stop或配置，本次修改未保存。请重新查看最新内容后再编辑。'
      :/EDITOR_ONLY|ACCESS_DENIED/.test(e.message)?'编辑密码已被修改，请重新登录。'
      :'数据库未保存成功：'+e.message;
    try{const current=await rpc('gofo_read',{p_passphrase:pass});if(current.data)applyRemote(current.data,current.revision,{force:true});}
    catch(_){gate(true,'连接失效','请检查网络或重新输入团队密码');setRole('locked');pass='';}
    alert(help);break;
   }
  }
  busy=false;
  if(base&&role==='editor'){
   if(!deferred)applyRemote(base,window.GOFO_CLOUD_REVISION,{force:!callbacks.isEditing?.()});
   else status('保存成功 · 完成当前编辑后更新','ok');
  }
 }
 async function changePassword(target,ownerSecret,newPassword){
  if(role!=='editor')throw Error('仅编辑模式可以修改密码');
  if(!ownerSecret||ownerSecret.length<12)throw Error('请输入站点负责人保管的管理密钥');
  if(newPassword.length<10||newPassword.length>128)throw Error('新密码长度需要10–128字符');
  const x=await rpc('gofo_change_password',{
   p_editor_password:ownerSecret,p_target_role:target,p_new_password:newPassword
  });
  if(target==='editor')pass=newPassword;
  status('● '+(target==='editor'?'编辑':'只读')+'密码已更新','ok');
  return x;
 }
 window.GOFO_CLOUD={enabled,
  boot(opts){callbacks=opts;
   if(!enabled){setRole('demo');gate(false);status('本地预览 · 不具备密码保护及多人同步','warn');return;}
   try{localStorage.removeItem('gofo-team-latest-backup');}catch(_){}
   setRole('locked');gate(true,'GOFO Freight Map · 请输入密码','编辑密码可以修改信息；只读密码只能查看。');
   status('等待密码登录','warn');
   const form=$('cloudLoginForm');
   form.addEventListener('submit',async e=>{
    e.preventDefault();const p=$('cloudPassword').value;if(!p)return;
    $('cloudLoginButton').disabled=true;$('cloudLoginError').textContent='';
    try{await login(p);$('cloudPassword').value='';}
    catch(err){$('cloudLoginError').textContent=/ACCESS_DENIED/.test(err.message)?'密码错误，请重新输入':('登录失败：'+err.message);status('未登录','error');}
    finally{$('cloudLoginButton').disabled=false;}
   });
   $('gofoChangePasswordForm').addEventListener('submit',async e=>{
    e.preventDefault();const form=e.currentTarget;
    const ownerSecret=$('gofoCurrentCode').value,code=$('gofoNewCode').value,repeat=$('gofoRepeatCode').value,target=$('gofoPasswordRole').value;
    const msg=$('gofoPasswordMessage');msg.textContent='';
    if(code!==repeat){msg.textContent='两次新密码不一致';return;}
    const btn=$('gofoPasswordSubmit');btn.disabled=true;
    try{await changePassword(target,ownerSecret,code);form.reset();msg.textContent='✅ 已修改成功。旧密码立即失效，请将新密码单独通知对应人员。';}
    catch(err){msg.textContent='修改失败：'+err.message;}
    finally{btn.disabled=false;}
   });
   $('gofoPasswordSettings').addEventListener('click',()=>{$('gofoPasswordDialog').showModal();});
   $('gofoPasswordClose').addEventListener('click',()=>{$('gofoPasswordDialog').close()});
  },
  queueSave(snapshot){
   if(!enabled)return false;
   if(role!=='editor'){alert('当前是只读模式，不能修改数据。请使用编辑密码重新登录。');return false;}
   if(!snapshot||!Array.isArray(snapshot.stops)||!Array.isArray(snapshot.territories))return false;
   const snap=deep(snapshot);
   if(shadow===null){queue.push({initial:true,snapshot:snap});shadow=snap;}
   else{const patch=delta(shadow,snap);shadow=snap;if(empty(patch))return true;queue.push({patch});}
   void flush();return true;
  },
  poll,refreshNow:poll,
  role:()=>role,
  photoPassword:()=>pass,
  isEditor:()=>role==='editor',
  changePassword
 };
})();
