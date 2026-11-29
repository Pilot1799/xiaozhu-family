import {Suspense} from 'react';
import PigCatalogSeed from '@/components/PigCatalogSeed';
import PigMusicSeed from '@/components/PigMusicSeed';
export const metadata={title:'小猪音乐'};
export default async function MusicPage() {
  if (process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1') return null;
  return <>{await PigCatalogSeed({})}<Suspense fallback={null}>
    {/* @ts-expect-error React 18 JSX does not type async Server Components. */}
    <PigMusicSeed />
  </Suspense></>;
}
