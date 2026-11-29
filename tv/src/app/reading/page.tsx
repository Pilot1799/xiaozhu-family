import PigCatalogSeed from '@/components/PigCatalogSeed';
import { redirect } from 'next/navigation';

export const metadata = { title: '小猪阅读' };
export default function ReadingPage() {
  if (process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1') redirect('/read/');
  return PigCatalogSeed({});
}
