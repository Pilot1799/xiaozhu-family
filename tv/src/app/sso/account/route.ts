import {NextRequest,NextResponse} from 'next/server';
import {sessionName,sessionProfile} from '@/lib/pig-sso';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 const headers={'Cache-Control':'no-store','Vary':'Cookie'};
 if(process.env.PIG_SSO_ENABLED!=='1')return NextResponse.json({error:'页面不存在'},{status:404,headers});
 const token=req.cookies.get(sessionName)?.value;
 if(!token)return NextResponse.json({error:'请先登录小猪账号'},{status:401,headers});
 try{
  // Session authentication remains mandatory; expired users may only read their own status.
  const p=await sessionProfile(token);
  return NextResponse.json({displayName:p.displayName,rights:p.rights,active:p.active,serverTime:Date.now()},{headers});
 }catch(error){
  const status=(error as {status?:number}).status===401?401:503;
  return NextResponse.json({error:status===401?'请重新登录':'权限暂时无法读取'},{status,headers});
 }
}
