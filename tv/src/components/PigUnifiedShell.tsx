'use client';
import {createElement,useEffect,useRef,useState} from 'react';
import PigHomeCatalog, {type InitialCatalog} from './PigHomeCatalog';
import { usePigServiceNavigation } from './usePigServiceNavigation';
import PigReaderPane from './PigReaderPane';
import PigServiceHeader from './PigServiceHeader';
import {InstallAppProvider} from './InstallApp';
export default function PigUnifiedShell({children,initialCatalog}:{children:React.ReactNode;initialCatalog?:InitialCatalog}){
 const {path,switchService}=usePigServiceNavigation();
 const player=useRef<(HTMLElement & {pauseMusic?:()=>void;openDownloads?:()=>void}) | null>(null);
 const music=path.startsWith('/listen'),shell=!path.startsWith('/sso')&&!path.startsWith('/login')&&!path.startsWith('/register')&&!path.startsWith('/warning');
 const video=path==='/', reading=path==='/reading';
 const [visited,setVisited]=useState({video,reading});
 useEffect(()=>{
   if ((video && !visited.video) || (reading && !visited.reading))
     setVisited(previous=>({video:previous.video||video,reading:previous.reading||reading}));
 },[video,reading,visited]);
 useEffect(()=>{
   if (music || reading || video) document.title=music?'小猪音乐':reading?'小猪阅读':'小猪影视';
 },[music,reading,video]);
 useEffect(()=>{const stop=(event:Event)=>{if(event.target instanceof HTMLVideoElement)player.current?.pauseMusic?.();};document.addEventListener('play',stop,true);return()=>document.removeEventListener('play',stop,true);},[]);
 return <InstallAppProvider>{shell&&<PigServiceHeader activePath={path} switchService={switchService} onMusicDownloads={()=>player.current?.openDownloads?.()}/>}{createElement('pig-music-player',{ref:player,'data-view':music?'visible':'player',hidden:shell?undefined:'',suppressHydrationWarning:true})}
  {(video || visited.video) && (video || music || reading) && <div data-pig-video-pane="" hidden={!video}><PigHomeCatalog active={video} initialCatalog={initialCatalog} /></div>}
  {(reading || visited.reading) && shell && <PigReaderPane active={reading} />}
  {children}</InstallAppProvider>;
}
