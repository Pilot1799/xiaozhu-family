// Startup accounting and feedback carry content identifiers, never a stream URL.
async function post(path,data){
  const response=await fetch('/member-api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),keepalive:true,signal:AbortSignal.timeout(6500)});
  if(!response.ok)throw Error('暂时未能提交，请重试');
  return response.json();
}
export function startAttempt(kind,key=''){
  const token=globalThis.crypto?.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => ((c === 'x' ? Math.random()*16 : 8+Math.random()*4)|0).toString(16)), at=performance.now();
  let done=false;
  const report=event=>{void post('playback/event',{kind,key,token,event,ms:performance.now()-at}).catch(()=>{});};
  report('start');
  return event=>{if(done)return;done=true;report(event);};
}
export async function preferPlayable(kind,items,getKey){
  const key=item=>String(getKey(item)||'').normalize('NFKC').trim().toLowerCase().slice(0,180);
  const proven=new Set(await post('playback/proven',{kind,keys:items.map(key)}));
  return [...items].sort((a,b)=>Number(proven.has(key(b)))-Number(proven.has(key(a))));
}
export function playbackFeedback(subject){
  return post('support/ticket',{question:'播放失败反馈 · '+String(subject).slice(0,300)});
}
