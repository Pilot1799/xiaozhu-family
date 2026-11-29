import {createHash,createHmac,randomBytes,timingSafeEqual} from 'crypto';
import {db} from '@/lib/db';
import {generateRefreshToken,generateTokenId,storeRefreshToken,TOKEN_CONFIG} from '@/lib/refresh-token';
export const portal=process.env.HAPPY_ORIGIN||process.env.PIG_PUBLIC_ORIGIN||process.env.HAPPY_INTERNAL_URL||'http://127.0.0.1:8787';
// 本站公开 Origin：优先显式配置（KAN_URL / PIG_PUBLIC_ORIGIN），未配置时回退到请求自身 Origin（同源校验）。
export function siteOrigin(req:{headers:{get(name:string):string|null},url?:string}):string{const configured=process.env.KAN_URL||process.env.PIG_PUBLIC_ORIGIN;if(configured)return new URL(configured).origin;const host=req.headers.get('host');if(host)return (process.env.PIG_COOKIE_SECURE==='1'?'https://':'http://')+host;if(req.url)return new URL(req.url).origin;return 'http://localhost';}
export const secure=process.env.PIG_COOKIE_SECURE!=='0';
export const sessionName=secure?'__Host-pig_session':'pig_session';
export const flowName=secure?'__Host-pig_flow':'pig_flow';
export const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const sign=(x:string)=>createHmac('sha256',process.env.KAN_ACCESS_TOKEN||'').update('pig-flow:'+x).digest('hex');
export function newFlow(next='/'){const flow={state:randomBytes(32).toString('hex'),verifier:randomBytes(32).toString('hex'),expires:Date.now()+300000,next:next==='/listen/'?next:'/'};const payload=Buffer.from(JSON.stringify(flow)).toString('base64url');return {flow,cookie:payload+'.'+sign(payload)};}
export function readFlow(value:string){const [payload,sig]=value.split('.');const expected=sign(payload||'');if(!payload||!sig||sig.length!==expected.length||!timingSafeEqual(Buffer.from(sig),Buffer.from(expected)))throw new Error('登录跳转校验失败');const flow=JSON.parse(Buffer.from(payload,'base64url').toString());if(flow.expires<Date.now())throw new Error('登录链接已过期');return flow;}
export async function exchange(body:unknown){const r=await fetch((process.env.HAPPY_INTERNAL_URL||'http://127.0.0.1:18787')+'/api/sso/exchange',{method:'POST',headers:{Authorization:'Bearer '+process.env.KAN_ACCESS_TOKEN,'X-Pig-Service':'kan',Origin:portal,'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(10000)});const data=await r.json();if(!r.ok)throw new Error(data.error||'统一账号验证失败');return data;}
export async function sessionProfile(token:string){
 const r=await fetch((process.env.HAPPY_INTERNAL_URL||'http://127.0.0.1:18787')+'/api/sso/session',{headers:{Authorization:'Bearer '+process.env.KAN_ACCESS_TOKEN,'X-Pig-Service':'kan','X-Pig-Session':token},cache:'no-store',signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Object.assign(new Error('请重新登录'),{status:r.status});
 return r.json();
}
export async function currentSession(token:string){
 const data=await sessionProfile(token);if(!data.active)throw Object.assign(new Error('看剧权限已到期'),{status:403});return data;
}
export async function videoCookie(subject:string){
 if(!/^happy:[a-f0-9-]{36}$/.test(subject))throw new Error('账号身份无效');
 const username='pig_'+hash(subject).slice(0,28),oidcSub='pig:'+subject;
 let user=await db.getUserInfoV2(username);
 if(!user){try{await db.createUserV2(username,randomBytes(32).toString('hex'),'user',[],oidcSub);}catch{}user=await db.getUserInfoV2(username);}
 if(!user||user.role!=='user'||user.banned||user.oidcSub!==oidcSub)throw new Error('账号映射需管理员核对');
 const now=Date.now(),tokenId=generateTokenId(),refreshToken=generateRefreshToken(),refreshExpires=now+TOKEN_CONFIG.REFRESH_TOKEN_AGE;
 await storeRefreshToken(username,tokenId,{token:refreshToken,deviceInfo:'小猪统一账号',createdAt:now,expiresAt:refreshExpires,lastUsed:now});
 const identity={username,role:'user',timestamp:now};
 const signature=createHmac('sha256',process.env.PASSWORD||'').update(JSON.stringify(identity)).digest('hex');
 return encodeURIComponent(JSON.stringify({...identity,signature,tokenId,refreshToken,refreshExpires}));
}
