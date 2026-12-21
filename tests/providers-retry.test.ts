import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProviders,InvalidOutputError,MAX_ATTEMPTS,ProviderError,retryNote} from '../studio/providers';
import type {Project} from '../studio/types';

const project = (): Project => ({id:'project-one',name:'测试',createdAt:'2026-01-01',updatedAt:'2026-01-01',revision:1,observationVersion:1,visualVersion:1,timelineVersion:1,theme:'记录可见内容',background:'',settings:{mode:'agent',style:'colored-pencil-diary',targetDuration:30,transition:'cut'},photos:[{id:'photo-one',name:'一.png',order:0,original:'photos/one.png',thumbnail:'photos/thumb.png',bytes:10,width:1,height:1,visible:'桌上的茶杯',uncertain:'地点不确定',supplement:'这是茶'}],story:{version:1,observationVersion:1,title:'一杯茶',summary:'留下生活片刻',body:'茶杯静静放在桌上。',confirmed:true},storyboard:{version:1,storyVersion:1,scenes:[],unusedPhotos:[]},visual:{version:1,characters:[],locations:[],objects:[],notes:''},tasks:[],archives:[],logs:[]});
const completion = (content: string, finish = 'stop') => new Response(JSON.stringify({choices:[{finish_reason:finish,message:{content}}]}),{status:200,headers:{'content-type':'application/json'}});
const reply = (value: unknown) => completion(JSON.stringify(value));
const board = (photoIds: string[]) => ({scenes:[{text:'茶杯静静放在桌上。',visual:'茶杯',photoIds,characterIds:[],duration:6}],unusedPhotos:[],visual:{characters:[],locations:[],objects:[],notes:''}});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY8kAAAAASUVORK5CYII=','base64');
const workspace = async () => {const root=await mkdtemp(join(tmpdir(),'life-sketch-providers-retry-'));await mkdir(join(root,'photos'));await writeFile(join(root,'photos/thumb.png'),png);return root;};
const system = (init?: RequestInit) => String(JSON.parse(String(init?.body)).messages[0].content);
/** Whole request as text the model sees after the system prompt: every user text part, in order. */
const userText = (init?: RequestInit) => (JSON.parse(String(init?.body)).messages.slice(1) as {content:{type:string;text?:string}[]}[]).flatMap(m=>m.content).filter(p=>p.type==='text').map(p=>p.text).join('\n');
const lastPart = (init?: RequestInit) => {const body=JSON.parse(String(init?.body));return body.messages.at(-1).content.at(-1);};
const env = {TEXT_API_KEY:'private-key',TEXT_STREAM:'0'};

test('storyboard retries invalid output and succeeds on attempt 2 with the validation error as the final user part',async()=>{
  const prompts:string[]=[];const users:string[]=[];const lasts:any[]=[];const attempts:[number,string|undefined][]=[];
  const provider=createProviders({env,fetch:async(_url,init)=>{prompts.push(system(init));users.push(userText(init));lasts.push(lastPart(init));return reply(board(prompts.length===1?['wrong-photo']:['photo-one']));}});
  const result=await provider.storyboard(project(),new AbortController().signal,{onAttempt:(n,reason)=>attempts.push([n,reason])});
  assert.equal(prompts.length,2);
  assert.deepEqual(result.scenes[0].photoIds,['photo-one']);
  assert.equal(prompts[0],prompts[1],'system prompt is unchanged on retry (prefix cache friendly)');
  assert.ok(!users[0].includes('上一次输出不符合要求'));
  assert.ok(!prompts[1].includes('上一次输出不符合要求'));
  assert.deepEqual(lasts[1],{type:'text',text:retryNote('模型返回未知或重复的分镜照片 ID。')});
  assert.equal(lasts[1].text,'上一次输出不符合要求：模型返回未知或重复的分镜照片 ID。请修正后重新输出完整 JSON。');
  assert.ok(!users[1].includes('。。'));
  assert.deepEqual(attempts,[[1,undefined],[2,'模型返回未知或重复的分镜照片 ID。']]);
});

test('retryNote trims trailing punctuation and lets a hint replace the default fix instruction',()=>{
  assert.equal(retryNote('模型没有返回有效 JSON，请重新生成。 '),'上一次输出不符合要求：模型没有返回有效 JSON，请重新生成。请修正后重新输出完整 JSON。');
  assert.equal(retryNote('模型输出被截断','请精简内容后'),'上一次输出不符合要求：模型输出被截断。请精简内容后重新输出完整 JSON。');
});

test('observe gives up after 3 attempts with the last reason, building photo content once',async()=>{
  const root=await workspace();
  try {
    let calls=0;const reasons:(string|undefined)[]=[];const prefixes=new Set<string>();const notes:(string|undefined)[]=[];
    const provider=createProviders({env,fetch:async(_url,init)=>{
      calls++;const body=JSON.parse(String(init?.body));
      assert.equal(body.messages.length,2);
      const content=body.messages[1].content as any[];
      assert.equal(content[2].image_url.url,`data:image/png;base64,${png.toString('base64')}`);
      // Photo payload first, retry note (if any) strictly after it.
      prefixes.add(JSON.stringify([body.messages[0],content.slice(0,3)]));
      notes.push(content.length>3?content[3].text:undefined);assert.ok(content.length<=4);
      return calls===1?completion('不是 JSON'):reply({observations:[]});
    }});
    await assert.rejects(provider.observe(project(),root,new AbortController().signal,{onAttempt:(_n,reason)=>reasons.push(reason)}),(error:unknown)=>{
      assert.ok(error instanceof InvalidOutputError);assert.ok(error instanceof ProviderError);assert.equal((error as Error).name,'ProviderError');
      assert.match((error as Error).message,/^模型遗漏了照片观察/);assert.match((error as Error).message,/3 次/);assert.equal((error as ProviderError).uncertain,false);
      return true;
    });
    assert.equal(calls,MAX_ATTEMPTS);assert.equal(MAX_ATTEMPTS,3);
    assert.deepEqual(reasons,[undefined,'模型没有返回有效 JSON，请重新生成。','模型遗漏了照片观察，请重新生成。']);
    assert.equal(prefixes.size,1,'system prompt + photo payload prefix is identical on every attempt');
    assert.deepEqual(notes,[undefined,retryNote('模型没有返回有效 JSON，请重新生成。'),retryNote('模型遗漏了照片观察，请重新生成。')]);
  } finally {await rm(root,{recursive:true,force:true});}
});

test('truncated output is retried with a neutral reason and the shortening hint only in the retry note',async()=>{
  const notes:string[]=[];const reasons:(string|undefined)[]=[];
  const provider=createProviders({env,fetch:async(_url,init)=>{notes.push(userText(init));return notes.length===1?completion('{"title":"一','length'):reply({title:'一杯茶',summary:'片刻',body:'茶杯在桌上。'});}});
  assert.equal((await provider.story(project(),new AbortController().signal,{onAttempt:(_n,reason)=>reasons.push(reason)})).title,'一杯茶');
  assert.equal(notes.length,2);
  assert.deepEqual(reasons,[undefined,'模型输出被截断']);
  assert.ok(notes[1].endsWith('上一次输出不符合要求：模型输出被截断。请精简内容后重新输出完整 JSON。'));
  assert.equal(notes[1].split('重新输出完整 JSON').length,2,'fix instruction appears exactly once');
  assert.ok(!notes[1].includes('请修正后'));
});

test('a hint from a truncated attempt does not leak into the next, unrelated retry note',async()=>{
  const notes:string[]=[];let calls=0;
  const provider=createProviders({env,fetch:async(_url,init)=>{calls++;notes.push(userText(init));return calls===1?completion('{"title":"一','length'):calls===2?reply({title:'一杯茶'}):reply({title:'一杯茶',summary:'片刻',body:'茶杯在桌上。'});}});
  await provider.story(project(),new AbortController().signal);
  assert.equal(calls,3);
  assert.ok(notes[2].endsWith(retryNote('模型返回的简介无效，请重新生成或调整输入。')));
  assert.ok(!notes[2].includes('请精简内容'));
});

test('three truncated attempts give up with the neutral reason',async()=>{
  let calls=0;
  const provider=createProviders({env,fetch:async()=>{calls++;return completion('{"title":"一','length');}});
  await assert.rejects(provider.story(project(),new AbortController().signal),(error:unknown)=>{assert.ok(error instanceof InvalidOutputError);assert.match((error as Error).message,/^模型输出被截断（已自动尝试 3 次/);return true;});
  assert.equal(calls,3);
});

test('abort, HTTP and network errors are never retried',async()=>{
  const controller=new AbortController();let calls=0;
  const aborting=createProviders({env,fetch:async()=>{calls++;controller.abort();throw new DOMException('aborted','AbortError');}});
  await assert.rejects(aborting.story(project(),controller.signal),/任务已取消/);assert.equal(calls,1);
  const already=new AbortController();already.abort();let none=0;const attempts:number[]=[];
  await assert.rejects(createProviders({env,fetch:async()=>{none++;return reply({});}}).storyboard(project(),already.signal,{onAttempt:n=>attempts.push(n)}),/取消/);assert.equal(none,0);assert.deepEqual(attempts,[]);
  calls=0;
  const http=createProviders({env,fetch:async()=>{calls++;return new Response('private-key echoed',{status:500});}});
  await assert.rejects(http.storyboard(project(),new AbortController().signal),(error:unknown)=>{assert.ok(!(error instanceof InvalidOutputError));assert.match((error as Error).message,/HTTP 500/);assert.ok(!(error as Error).message.includes('private'));return true;});assert.equal(calls,1);
  calls=0;
  const network=createProviders({env,fetch:async()=>{calls++;throw new TypeError('fetch failed');}});
  await assert.rejects(network.storyboard(project(),new AbortController().signal),/请求中断/);assert.equal(calls,1);
  calls=0;
  await assert.rejects(createProviders({env:{TEXT_STREAM:'0'},fetch:async()=>{calls++;return reply({});}}).story(project(),new AbortController().signal),/尚未配置文本视觉服务/);assert.equal(calls,0);
});

test('preconditions fail before any attempt and throwing hooks do not break generation',async()=>{
  let calls=0;const attempts:number[]=[];
  const unconfirmed=project();unconfirmed.story!.confirmed=false;
  const provider=createProviders({env,fetch:async()=>{calls++;return calls===1?reply({title:'',summary:'',body:''}):reply({title:'一杯茶',summary:'片刻',body:'茶杯在桌上。'});}});
  await assert.rejects(provider.storyboard(unconfirmed,new AbortController().signal,{onAttempt:n=>attempts.push(n)}),/请先确认故事/);
  assert.equal(calls,0);assert.deepEqual(attempts,[]);
  const result=await provider.story(project(),new AbortController().signal,{onAttempt:()=>{throw new Error('ui exploded');},onPartial:()=>{throw new Error('ui exploded');}});
  assert.equal(result.body,'茶杯在桌上。');assert.equal(calls,2);
});
