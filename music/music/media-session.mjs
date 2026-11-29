// System transport buttons share exactly the same queue as the song detail.
export function createMusicMediaSession({audio,onNext,onPrevious,image,mediaSession=globalThis.navigator?.mediaSession,Metadata=globalThis.MediaMetadata}) {
 let active=false,lastPositionAt=0;
 const action=(name,handler)=>{try{mediaSession?.setActionHandler(name,handler);}catch{}};
 function position(){
  if(!mediaSession?.setPositionState)return;
  try{
   if(active&&Number.isFinite(audio.duration)&&audio.duration>0)mediaSession.setPositionState({duration:audio.duration,position:Math.max(0,Math.min(audio.duration,audio.currentTime||0)),playbackRate:audio.playbackRate||1});
   else mediaSession.setPositionState();
  }catch{}
 }
 function sync(){if(!mediaSession)return;try{mediaSession.playbackState=active?(audio.paused?'paused':'playing'):'none';}catch{}position();}
 function bind(){
  action('play',()=>audio.play().catch(()=>{}));action('pause',()=>audio.pause());
  action('previoustrack',onPrevious);action('nexttrack',onNext);
  // Disable the ±10 second controls; retain dragging the system progress bar.
  action('seekbackward',null);action('seekforward',null);
  action('seekto',({seekTime})=>{if(Number.isFinite(seekTime)&&Number.isFinite(audio.duration)){audio.currentTime=Math.max(0,Math.min(audio.duration,seekTime));position();}});
 }
 for(const event of ['play','pause','loadedmetadata','durationchange','ratechange','seeked','emptied'])audio.addEventListener(event,sync);
 audio.addEventListener('timeupdate',()=>{if(Date.now()-lastPositionAt>1000){lastPositionAt=Date.now();position();}});
 return {
  update(song){
   active=true;if(!mediaSession)return;bind();
   if(Metadata){try{mediaSession.metadata=new Metadata({title:song.name||'',artist:song.singer||'',album:song.albumName||'',artwork:image?[{src:image(song.img)}]:[]});}catch{}}
   sync();
  },
  clear(){active=false;if(mediaSession){try{mediaSession.metadata=null;}catch{}}for(const name of ['play','pause','previoustrack','nexttrack','seekbackward','seekforward','seekto'])action(name,null);sync();}
 };
}
