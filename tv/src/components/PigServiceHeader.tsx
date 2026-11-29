'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {mountAccountMenu} from '@/lib/account-menu.mjs';
import {InstallAppButton} from './InstallApp';
import {DownloadManagementPanel} from './DownloadManagementPanel';
import PlayRecordsPanel from './PlayRecordsPanel';
import {useDownload} from '@/contexts/DownloadContext';
import { serviceLinks } from './usePigServiceNavigation';

export default function PigServiceHeader({onMusicDownloads,activePath,switchService}:{onMusicDownloads?:()=>void;activePath?:string;switchService?:(href:string)=>boolean}={}){
 const route=usePathname();
 const path=activePath??route;
 const [files,setFiles]=useState(false),[history,setHistory]=useState(false);
 const {setShowDownloadPanel}=useDownload();
 const accountMenu=useRef<HTMLDetailsElement>(null);
 useEffect(()=>mountAccountMenu(accountMenu.current,{endpoint:'/sso/account'}),[]);
 return <><header className='pig-shell'><span className="pig-mark" aria-hidden="true"><img src="/icons/pig-192.png" width="30" height="30" alt="" /></span><div className='pig-brand-row'><Link className='pig-brand' href='/'>
 {/* eslint-disable-next-line @next/next/no-img-element */}
 <img src='/pig-logo.svg' alt='' /><span><strong>小猪</strong><small>音乐 · 影视 · 阅读</small></span></Link><div className='pig-header-tools'><InstallAppButton /><details className='pig-account-menu' ref={accountMenu}><summary aria-label='账号菜单'>我的⌄</summary><div className='pig-account-popover'><div className='pig-account-access' data-account-access hidden aria-live='polite' /><button onClick={()=>{if(path.startsWith('/listen')&&onMusicDownloads)onMusicDownloads();else setFiles(true);}}>下载与缓存</button><button onClick={()=>setShowDownloadPanel(true)}>正在下载</button><button onClick={()=>setHistory(true)}>观影记录 · 最近10个</button><a href='/start'>账号与权限</a><a href='/sso/logout'>退出登录</a></div></details></div></div><nav className='pig-service-switch' aria-label='切换服务'>
 {serviceLinks.map(([href,label]) => <Link key={href} href={href} prefetch={false}
   aria-current={(href==='/' ? !['/listen','/reading'].includes(path) : path===href) ? 'page' : undefined}
   onClick={event=>{
     if(event.button!==0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
     if(switchService?.(href)) event.preventDefault();
   }}>{label}</Link>)}
 </nav></header>{!['/','/listen','/reading','/search','/under','/browse','/short-drama'].includes(path.replace(/\/$/,'')||'/') && <p className="pig-network-hint">如遇卡顿，请关闭代理</p>}<DownloadManagementPanel isOpen={files} onClose={()=>setFiles(false)}/>{history&&<PlayRecordsPanel isOpen={history} onClose={()=>setHistory(false)}/>}</>;
}
