/** @jest-environment ./test/node-web-environment.cjs */
import { NextRequest } from 'next/server';
import { pigClientLogin } from './pig-client-login';
jest.mock('@/lib/pig-sso',()=>({portal:'https://happy.test',secure:true,sessionName:'__Host-pig_session',siteOrigin:(req:{url:string})=>new URL(req.url).origin,videoCookie:jest.fn(async()=> 'signed-video-cookie')}));
const originalFetch=global.fetch;
const request=(body:unknown,headers:Record<string,string>={})=>new NextRequest('https://home.example.test/api/login',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
afterEach(()=>{global.fetch=originalFetch;delete process.env.KAN_ACCESS_TOKEN;});
test('native client gets both cookies while upstream stays private and account-bound',async()=>{
  process.env.KAN_ACCESS_TOKEN='private-key';
  const fetcher=jest.fn(async()=>Response.json({subject:'happy:uuid',session:'private-session',active:true}));global.fetch=fetcher as typeof fetch;
  const r=await pigClientLogin(request({username:'member',password:'correct-password'}));
  expect(r.status).toBe(200);expect(await r.json()).toEqual({ok:true});
  expect(r.cookies.get('__Host-pig_session')?.value).toBe('private-session');expect(r.cookies.get('auth')?.value).toBe('signed-video-cookie');
  expect(r.headers.get('set-cookie')).toContain('Secure');expect(r.headers.get('set-cookie')).toContain('HttpOnly');
  const [url,init]=fetcher.mock.calls[0] as unknown as [string,RequestInit];expect(url).toContain('/api/sso/service-login');
  expect(JSON.parse(init.body as string)).toEqual({username:'member',password:'correct-password'});expect(init.redirect).toBe('error');
});
test.each([401,403,429,503])('central denial %s never issues a local TV session',async(status)=>{
  global.fetch=jest.fn(async()=>Response.json({error:'denied'},{status})) as typeof fetch;
  const r=await pigClientLogin(request({username:'member',password:'password'}));expect(r.status).toBe(status);expect(r.cookies.get('auth')).toBeUndefined();expect(r.cookies.get('__Host-pig_session')).toBeUndefined();
});
test('cross-origin browser login and malformed bodies are rejected before provider calls',async()=>{
  global.fetch=jest.fn() as typeof fetch;
  expect((await pigClientLogin(request({username:'member',password:'password'},{Origin:'https://evil.test'}))).status).toBe(403);
  expect((await pigClientLogin(request({username:'member',password:'password'},{'sec-fetch-site':'cross-site'}))).status).toBe(403);
  expect((await pigClientLogin(request({username:'member',password:[]}))).status).toBe(400);
  expect(global.fetch).not.toHaveBeenCalled();
});
