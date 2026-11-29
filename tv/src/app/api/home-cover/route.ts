import {readCatalogCover} from '@/lib/pig-cover.server';
import {NextRequest,NextResponse} from 'next/server';
export const runtime='nodejs';
export async function GET(request:NextRequest){
 const id=request.nextUrl.searchParams.get('id')||'';if(!/^[a-f0-9]{64}$/.test(id))return new NextResponse(null,{status:404});
 try{const data=await readCatalogCover(id);return new NextResponse(data,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff'}});}catch{return new NextResponse(null,{status:404});}
}
