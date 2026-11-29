import {NextRequest,NextResponse} from 'next/server';
import {newFlow,hash,secure,flowName,sessionName,currentSession,videoCookie} from '@/lib/pig-sso';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 if(process.env.PIG_SSO_ENABLED!=='1')return new NextResponse('统一账号接入准备中',{status:503});
 const next=req.nextUrl.searchParams.get('next')==='/listen/'?'/listen/':'/';
 const existing=req.cookies.get(sessionName)?.value;
 if(existing){try{const profile=await currentSession(existing);if(next==='/listen/'&&profile.rights?.ting?.needsLogin)return new NextResponse(null,{status:302,headers:{Location:'/sso/login?next=%2Flisten%2F','Cache-Control':'no-store'}});const auth=await videoCookie(profile.subject);const restored=new NextResponse(null,{status:302,headers:{Location:next,'Cache-Control':'no-store'}});restored.cookies.set('auth',auth,{path:'/',httpOnly:false,sameSite:'lax',secure,maxAge:14*86400});return restored;}catch(error){if((error as {status?:number}).status===undefined)return new NextResponse('账号验证暂不可用，请稍后重试',{status:503});}}
 const {flow,cookie}=newFlow(next);
 const location='/account/authorize?'+new URLSearchParams({service:'kan',state:flow.state,challenge:hash(flow.verifier)});
 const res=new NextResponse(null,{status:302,headers:{Location:location,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
 res.cookies.set(flowName,cookie,{path:'/',httpOnly:true,sameSite:'lax',secure,maxAge:300});return res;
}
