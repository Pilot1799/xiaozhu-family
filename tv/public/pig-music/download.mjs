import {plainSong,mergeSongs,songKey} from './music-core.mjs';
export function audioFilename(song){return ([song.name,song.singer].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').slice(0,180)||'小猪音乐')+'.mp3';}
export async function fetchAudioFile(url,{fetcher=fetch,signal,onProgress=()=>{},maxBytes=128*1024*1024}={}){
 const target=new URL(url);if(target.protocol!=='https:'||['localhost','127.0.0.1'].includes(target.hostname)||/^(?:10|169\.254|192\.168)\./.test(target.hostname)||/^172\.(?:1[6-9]|2\d|3[01])\./.test(target.hostname))throw Error('没有可下载的直连文件');
 const response=await fetcher(target.href,{signal,credentials:'omit',referrerPolicy:'no-referrer'});
 if(!response.ok||/(text\/|json)/i.test(response.headers.get('content-type')||'')){await response.body?.cancel();throw Error('音频文件暂时不可用');}
 const total=Number(response.headers.get('content-length'))||0;if(total>maxBytes){await response.body?.cancel();throw Error('文件较大，请使用下方音频文件入口保存');}
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>maxBytes)throw Error('文件较大，请使用下方音频文件入口保存');chunks.push(value);onProgress(size,total);}}catch(error){await reader.cancel().catch(()=>{});throw error;}
 if(size<1024)throw Error('音频文件不完整');return new Blob(chunks,{type:'audio/mpeg'});
}
export function createSongDownloader({api,onSaved=async()=>{},onExternal=async()=>{},document=globalThis.document}){
 const $=id=>document.getElementById(id),dialog=$('download-song');let controller=null,file=null,objectUrl='',owner=0,activeSong=null;
 function clear(){controller?.abort();controller=null;file=null;if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl='';owner++;}
 $('download-direct').onclick=()=>{if(activeSong)void onExternal(activeSong).catch(()=>{});};
 $('download-close').onclick=()=>dialog.close();dialog.addEventListener('close',clear);
 $('download-save').onclick=async()=>{
  if(!file)return;
  const apple=/iPad|iPhone|iPod/.test(navigator.userAgent)||(/Macintosh/.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
  try{if(apple&&navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:file.name});$('download-status').textContent='已打开系统保存选项。';return;}
   if(!objectUrl)objectUrl=URL.createObjectURL(file);const a=document.createElement('a');a.href=objectUrl;a.download=file.name;document.body.append(a);a.click();a.remove();$('download-status').textContent='已交给系统下载，可在“下载”或“文件”中查看。';
  }catch(error){if(error.name!=='AbortError')$('download-status').textContent='系统暂未完成保存，可以再点一次。';}
 };
 return {async open(song){
  clear();activeSong=song;const mine=owner;controller=new AbortController();$('download-save').hidden=true;$('download-direct').hidden=true;$('download-progress').hidden=false;$('download-progress').value=0;$('download-song-name').textContent=song.name+' · '+(song.singer||'');$('download-status').textContent='正在准备高码率 MP3…';dialog.showModal();
  let url='';try{const result=await api('music/url',{songInfo:plainSong(song),quality:'320k'},28000);if(mine!==owner)return;url=result.url;
   const fetchBlob=target=>fetchAudioFile(target,{signal:controller.signal,onProgress:(size,total)=>{if(mine!==owner)return;$('download-progress').value=total?size/total:0;$('download-status').textContent='正在下载到本机 · '+(size/1048576).toFixed(1)+' MB'+(total?' / '+(total/1048576).toFixed(1)+' MB':'');}});
   let blob;
   try{blob=await fetchBlob(url);}catch(firstError){
    if(firstError.name==='AbortError'||mine!==owner)throw firstError;
    $('download-status').textContent='正在寻找可保存的音频线路…';
    const matches=await api('music/search?'+new URLSearchParams({source:song.source==='wy'?'tx':'wy',name:song.name+' '+(song.singer||''),type:'song',page:'1',limit:'5'}),undefined,10000);
    const candidate=mergeSongs((matches.list||[]).map(s=>({...s,source:song.source==='wy'?'tx':'wy'}))).find(s=>songKey(s)===songKey(song));
    if(!candidate||mine!==owner)throw firstError;
    const alternate=await api('music/url',{songInfo:plainSong(candidate),quality:'320k'},28000);if(mine!==owner)return;
    if(alternate.url===url)throw firstError;blob=await fetchBlob(alternate.url);url=alternate.url;
   }
   if(mine!==owner)return;file=new File([blob],audioFilename(song),{type:'audio/mpeg'});$('download-save').hidden=false;$('download-progress').value=1;$('download-status').textContent='文件已准备好，点下方按钮保存。';try{await onSaved(song,blob);if(mine===owner)$('download-status').textContent='已缓存到这台设备，可在“下载与缓存”里播放和管理，也可另存为文件。';}catch{if(mine===owner)$('download-status').textContent='本机缓存空间不足，仍可点下方按钮保存文件。';}
  }catch(error){if(mine!==owner||error.name==='AbortError')return;$('download-progress').hidden=true;$('download-status').textContent='暂时不能直接保存。'+(url?'可打开音频文件，通过系统分享保存到“文件”。':error.message);if(url){$('download-direct').href=url;$('download-direct').hidden=false;}}
 }};
}
