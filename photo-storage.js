/* Photos are private Supabase Storage objects, never base64 in shared JSON.
   Only available with a configured Supabase project and deployed gofo-photo Edge Function. */
(()=>{'use strict';
 const c=window.GOFO_CLOUD_CONFIG||{};
 const url=String(c.supabaseUrl||'').trim().replace(/\/$/,'');
 const endpoint=url+'/functions/v1/gofo-photo';
 const previews=new Map();
 const role=()=>window.GOFO_CLOUD?.role?.()||'locked';
 const password=()=>window.GOFO_CLOUD?.photoPassword?.()||'';
 async function call(action,body,contentType){
   const p=password();if(!p)throw Error('未登录或未配置团队密码');
   const headers={'x-gofo-passphrase':p,'x-gofo-action':action};
   if(contentType)headers['Content-Type']=contentType;
   const res=await fetch(endpoint,{method:'POST',headers,body,cache:'no-store'});
   if(!res.ok){const e=await res.json().catch(()=>({}));throw Error(e.error||`照片服务失败 HTTP ${res.status}`);}
   return res;
 }
 async function upload(blob){
   if(role()!=='editor')throw Error('只读人员不能上传照片');
   const fd=new FormData();fd.append('photo',blob,'gofo.jpg');
   const response=await call('upload',fd);return 'gofo-storage:'+(await response.json()).path;
 }
 async function getBlob(src){
   if(!src.startsWith('gofo-storage:'))throw Error('不是云端照片');
   const path=src.slice('gofo-storage:'.length);
   return (await call('download',JSON.stringify({path}),'application/json')).blob();
 }
 async function preview(src){
   if(previews.has(src))return previews.get(src);
   const blob=await getBlob(src),obj=URL.createObjectURL(blob);previews.set(src,obj);return obj;
 }
 function attrs(src){
   const val=String(src||'');
   if(!val.startsWith('gofo-storage:'))return `src="${val.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;')}"`;
   return `src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" data-gofo-photo="${encodeURIComponent(val)}"`;
 }
 function hydrate(root=document){
   root.querySelectorAll('img[data-gofo-photo]').forEach(async img=>{
     const src=decodeURIComponent(img.dataset.gofoPhoto||'');
     if(img.dataset.gofoLoading==='yes')return;img.dataset.gofoLoading='yes';
     try{img.src=await preview(src);}catch(e){img.alt='无法读取照片，请检查连接';img.title=e.message;}
   });
 }
 window.GOFO_PHOTO={upload,getBlob,preview,attrs,hydrate};
 document.addEventListener('DOMContentLoaded',()=>{
   hydrate();let scheduled=false;
   new MutationObserver(()=>{if(!scheduled){scheduled=true;queueMicrotask(()=>{scheduled=false;hydrate()})}}).observe(document.body,{childList:true,subtree:true});
 });
})();
