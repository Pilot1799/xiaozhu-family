import {NextRequest,NextResponse} from 'next/server';
import {readFlow,exchange,videoCookie,sessionName,flowName,secure} from '@/lib/pig-sso';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 if(process.env.PIG_SSO_ENABLED!=='1')return new NextResponse('统一账号接入准备中',{status:503});
 try{
  const flow=readFlow(req.cookies.get(flowName)?.value||'');if(flow.state!==req.nextUrl.searchParams.get('state'))throw new Error('登录跳转校验失败');
  const data=await exchange({code:req.nextUrl.searchParams.get('code'),state:flow.state,verifier:flow.verifier});if(!data.active)throw new Error('看剧权限未开通或已到期');
  const auth=await videoCookie(data.subject);const res=new NextResponse(null,{status:302,headers:{Location:flow.next==='/listen/'?'/listen/':'/','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
  res.cookies.set('auth',auth,{path:'/',httpOnly:false,sameSite:'lax',secure,maxAge:14*86400});res.cookies.set(sessionName,data.session,{path:'/',httpOnly:true,sameSite:'lax',secure,maxAge:14*86400});res.cookies.set(flowName,'',{path:'/',maxAge:0,secure});return res;
 }catch{return new NextResponse('<!doctype html><meta charset="utf-8"><main style="font:16px system-ui;max-width:420px;margin:20vh auto"><h1>登录链接已失效或权限已变化</h1><p>请重新验证账号和看剧权限。</p><a href="/sso/start">重新进入小猪TV</a></main>',{status:401,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});}
}
