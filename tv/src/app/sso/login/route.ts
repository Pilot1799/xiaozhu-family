import {NextRequest,NextResponse} from 'next/server';
import {portal,sessionName,secure,siteOrigin,videoCookie} from '@/lib/pig-sso';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const escape=(v:string)=>v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
function page(next:string,message='',status=200,username=''){return new NextResponse(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="referrer" content="same-origin"><meta name="theme-color" content="#f5f3ec"><title>小猪TV · 欢迎回来</title><style>*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;padding:24px;background:#f5f3ec;color:#315c46;font:16px system-ui;min-height:100dvh;display:grid;place-items:center}main{width:100%;max-width:400px;background:#fffdf7;border:1px solid #dfe3d5;border-radius:24px;padding:34px}img{width:56px}h1{font-size:28px;font-weight:600}p{font-size:13px;color:#7d8975;line-height:1.8}label{display:block;font-size:13px;margin:20px 0}input{display:block;width:100%;font:16px system-ui;margin-top:8px;padding:13px;border:1px solid #d8dfce;border-radius:10px;background:#fafaf3}button{font:16px system-ui;background:#315c46;color:white;border:0;border-radius:10px;padding:14px;width:100%;touch-action:manipulation}a{color:inherit}#error{color:#a35c43}</style><main><img src="/icons/pig-192.png" alt="小猪TV"><h1>欢迎回来。</h1><p>一个小猪账号，听歌，也看剧。</p><form method="post" action="/sso/login"><input type="hidden" name="next" value="${escape(next)}"><label>用户名<input name="username" value="${escape(username)}" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="128" required></label><label>密码<input name="password" type="password" autocomplete="current-password" maxlength="128" required></label><p id="error" role="status">${escape(message)}</p><button type="submit">登录</button></form><p>关闭 App 后仍会保持登录。</p></main><script>
const form=document.querySelector('form'),button=form.querySelector('button'),message=document.querySelector('#error');
form.addEventListener('submit',async(event)=>{
 event.preventDefault();if(button.disabled)return;button.disabled=true;button.textContent='正在登录…';message.textContent='';
 try{
  const response=await fetch(form.action,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body:new URLSearchParams(new FormData(form)),credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(20000)});
  const data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||'登录未成功，请重试');
  form.elements.password.value='';location.replace(data.next==='/listen/'?'/listen/':'/');
 }catch(error){message.textContent=error.name==='TimeoutError'?'连接暂时没有响应，请重试':error.message;button.disabled=false;button.textContent='登录';}
});
</script></html>`,{status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'same-origin','X-Frame-Options':'DENY'}});}
export async function GET(req:NextRequest){if(process.env.PIG_SSO_ENABLED!=='1')return new NextResponse('Not Found',{status:404});return new NextResponse(null,{status:302,headers:{Location:'/start','Cache-Control':'no-store'}});}
export async function POST(req:NextRequest){
 if(process.env.PIG_SSO_ENABLED!=='1')return new NextResponse('Not Found',{status:404});
 const origin=siteOrigin(req);
 const wantsJson=req.headers.get('accept')?.includes('application/json');
 let next='/',username='';
 const fail=(message:string,status:number)=>wantsJson?NextResponse.json({ok:false,error:message},{status,headers:{'Cache-Control':'no-store'}}):page(next,message,status,username);
 if(req.headers.get('origin')!==origin)return fail('请从当前页面登录',403);
 try{
  const raw=await req.text();if(raw.length>8192)return fail('登录信息过长',413);
  const data=new URLSearchParams(raw);username=(data.get('username')||'').trim().slice(0,128);next=data.get('next')==='/listen/'?'/listen/':'/';
  const response=await fetch((process.env.HAPPY_INTERNAL_URL||'http://127.0.0.1:18787')+'/api/sso/service-login',{method:'POST',headers:{Authorization:'Bearer '+process.env.KAN_ACCESS_TOKEN,'X-Pig-Service':'kan','X-Pig-Client-IP':req.headers.get('x-real-ip')||'unknown',Origin:portal,'Content-Type':'application/json'},body:JSON.stringify({username,password:data.get('password')}),cache:'no-store',signal:AbortSignal.timeout(12000)});
  const state=await response.json();if(!response.ok)return fail(state.error||'登录未成功，请重试',response.status);
  const auth=await videoCookie(state.subject);const result=wantsJson?NextResponse.json({ok:true,next},{headers:{'Cache-Control':'no-store'}}):new NextResponse(null,{status:303,headers:{Location:next,'Cache-Control':'no-store'}});
  result.cookies.set(sessionName,state.session,{path:'/',httpOnly:true,sameSite:'lax',secure,maxAge:14*86400});result.cookies.set('auth',auth,{path:'/',httpOnly:false,sameSite:'lax',secure,maxAge:14*86400});return result;
 }catch{return fail('连接暂时没有响应，请稍后重试',503);}
}
