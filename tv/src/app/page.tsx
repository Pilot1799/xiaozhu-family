import { Suspense } from 'react';
import PigMusicSeed from '@/components/PigMusicSeed';
import PigHomeCatalog from '@/components/PigHomeCatalog';

export default async function Home() {
  if (process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1') return <PigHomeCatalog />;
  return (
    <>
    <Suspense fallback={null}>
      {/* @ts-expect-error React 18's JSX types predate async Server Components. */}
      <PigMusicSeed />
    </Suspense>
    </>
  );
}
