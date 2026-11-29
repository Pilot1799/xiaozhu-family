'use client';

import { Fragment, useEffect, useState } from 'react';

import PigServiceHeader from './PigServiceHeader';
import { InstallAppButton, InstallAppProvider } from './InstallApp';
import { BackButton } from './BackButton';
import MobileBottomNav from './MobileBottomNav';
import MobileHeader from './MobileHeader';
import Sidebar from './Sidebar';
import { ThemeToggle } from './ThemeToggle';
import { UpdateNotification } from './UpdateNotification';
import { UserMenu } from './UserMenu';
import { VersionCheckProvider } from './VersionCheckProvider';

interface PageLayoutProps {
  children: React.ReactNode;
  activePath?: string;
  hideNavigation?: boolean; // 控制是否隐藏顶部和底部导航栏
}

const PageLayout = ({ children, activePath = '/', hideNavigation = false }: PageLayoutProps) => {
  useEffect(()=>{if(process.env.NEXT_PUBLIC_PIG_SSO_ENABLED!=='1')return;const timer=setInterval(()=>{fetch('/api/pig/status',{cache:'no-store'}).then(r=>{if(r.status===401||r.status===403){document.querySelectorAll('video,audio').forEach(el=>(el as HTMLMediaElement).pause());window.location.assign('/sso/start');}}).catch(()=>{});},60000);return ()=>clearInterval(timer);},[]);

  const [backgroundImage, setBackgroundImage] = useState('');
  const shouldShowSharedBackground = !hideNavigation && activePath !== '/play';


  useEffect(() => {
    if (typeof window === 'undefined' || !shouldShowSharedBackground) {
      setBackgroundImage('');
      return;
    }

    const homeBg = (
      window as Window & {
        RUNTIME_CONFIG?: {
          HOME_BACKGROUND_IMAGE?: string;
        };
      }
    ).RUNTIME_CONFIG?.HOME_BACKGROUND_IMAGE;
    if (!homeBg) {
      setBackgroundImage('');
      return;
    }

    const urls = homeBg
      .split('\n')
      .map((url: string) => url.trim())
      .filter((url: string) => url !== '');

    if (urls.length === 0) {
      setBackgroundImage('');
      return;
    }

    const randomIndex = Math.floor(Math.random() * urls.length);
    setBackgroundImage(urls[randomIndex]);
  }, [shouldShowSharedBackground]);

  const InstallWrapper = process.env.NEXT_PUBLIC_PIG_SSO_ENABLED === '1' ? Fragment : InstallAppProvider;
  return (
    <VersionCheckProvider>
      <InstallWrapper>
      <div className={`relative w-full min-h-screen overflow-hidden ${process.env.NEXT_PUBLIC_PIG_SSO_ENABLED==='1'?'pig-layout':''}`} >
        {shouldShowSharedBackground && backgroundImage && (
          <>
            <div
              className='absolute inset-0 pointer-events-none bg-cover bg-center bg-no-repeat opacity-45'
              style={{ backgroundImage: `url(${backgroundImage})` }}
            />
            <div className='absolute inset-0 pointer-events-none bg-white/50 dark:bg-gray-950/50' />
          </>
        )}

        {/* 移动端头部 */}
        {!hideNavigation && process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1' && (
          <MobileHeader showBackButton={['/play', '/live'].includes(activePath)} />
        )}

        {/* 主要布局容器 */}
        <div className='pig-grid relative z-10 flex md:grid md:grid-cols-[auto_1fr] w-full min-h-screen md:min-h-auto'>
          {/* 侧边栏 - 桌面端显示，移动端隐藏 */}
          {!hideNavigation && process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1' && (
            <div className='pig-sidebar hidden md:block'>
              <Sidebar activePath={activePath} />
            </div>
          )}

          {/* 主内容区域 */}
          <div className='relative min-w-0 flex-1 transition-all duration-300'>
            {/* 桌面端左上角返回按钮 */}
            {!hideNavigation && process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1' && ['/play', '/live'].includes(activePath) && (
              <div className='absolute top-3 left-1 z-20 hidden md:flex'>
                <BackButton />
              </div>
            )}

            {/* 桌面端顶部按钮 */}
            {!hideNavigation && process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1' && (
              <div className='absolute top-2 right-4 z-20 hidden md:flex items-center gap-2'>
                <ThemeToggle />
                <InstallAppButton />
                {process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1' && <UserMenu />}
                {process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1' && <UpdateNotification />}
              </div>
            )}

            {/* 主内容 */}
            <main
              className={`flex-1 md:min-h-0 mb-14 md:mb-0 md:mt-0 mt-[calc(3rem+var(--safe-top))] ${process.env.NEXT_PUBLIC_PIG_SSO_ENABLED==='1'?'pig-shell-host':''}`}
              style={{
                paddingBottom: 'calc(3.5rem + env(safe-area-inset-bottom))',
              }}
            >
              {!hideNavigation && process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1' && <PigServiceHeader />}
              {children}
            </main>
          </div>
        </div>

        {/* 移动端底部导航 */}
        {!hideNavigation && process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1' && (
          <div className='pig-bottom md:hidden'>
            <MobileBottomNav activePath={activePath} />
          </div>
        )}
      </div>
          </InstallWrapper>
    </VersionCheckProvider>
  );
};

export default PageLayout;
