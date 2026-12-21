import test from 'node:test';
import assert from 'node:assert/strict';
import {createProviders,InvalidOutputError,retryNote,sseData,storyPreview,STREAM_UNSUPPORTED_STATUSES} from '../studio/providers';
import type {Project} from '../studio/types';

const project = (): Project => ({id:'project-one',name:'测试',createdAt:'2026-01-01',updatedAt:'2026-01-01',revision:1,observationVersion:1,visualVersion:1,timelineVersion:1,theme:'记录可见内容',background:'',settings:{mode:'agent',style:'colored-pencil-diary',targetDuration:30,transition:'cut'},photos:[{id:'photo-one',name:'一.png',order:0,original:'photos/one.png',thumbnail:'photos/thumb.png',bytes:10,width:1,height:1,visible:'桌上的茶杯',uncertain:'',supplement:''}],tasks:[],archives:[],logs:[]});
const encoder=new TextEncoder();
const bytesOf = (chunks: (string|Uint8Array)[]) => chunks.map(c=>typeof c==='string'?encoder.encode(c):c);
const streamOf = (chunks: (string|Uint8Array)[], fail?: unknown) => {const parts=bytesOf(chunks);return new ReadableStream<Uint8Array>({pull(controller){const next=parts.shift();if(next)controller.enqueue(next);else if(fail)controller.error(fail);else controller.close();}});};
const collect = async (stream: ReadableStream<Uint8Array>) => {const out:string[]=[];for await (const data of sseData(stream))out.push(data);return out;};
const sse = (body: ReadableStream<Uint8Array>) => new Response(body,{status:200,headers:{'content-type':'text/event-stream; charset=utf-8'}});
const delta = (content: unknown, finish: string|null = null) => `data: ${JSON.stringify({choices:[{index:0,delta:{content},finish_reason:finish}]})}\n\n`;
const story = {title:'一杯茶',summary:'留下片刻',body:'茶杯静静放在桌上。\n午后的光落下来。'};
const storyChunks = () => {const json=JSON.stringify(story);const pieces:string[]=[];for(let i=0;i<json.length;i+=4)pieces.push(json.slice(i,i+4));return pieces;};
const env = {TEXT_API_KEY:'private-key'};

test('SSE parser handles split UTF-8, split CRLF, multi-line data, comments and a final event without blank line',async()=>{
  const chinese=encoder.encode('data: 茶杯\n\n');
  const split=[chinese.slice(0,8),chinese.slice(8)]; // cuts inside a 3-byte character
  const events=await collect(streamOf([
    ': keep-alive\n\n',
    ...split,
    'event: message\r\nid: 7\r\ndata: first line\r',
    '\ndata: second line\r\n\r\n',
    'data:no-space\n\n',
    ':ping\n\n\n',
    'retry: 1000\n\n',
    'data\n\n',
    'data: [DONE]',
  ]));
  assert.deepEqual(events,['茶杯','first line\nsecond line','no-space','','[DONE]']);
  assert.deepEqual(await collect(streamOf(['data: a\rdata: b\r\r'])),['a\nb']);
  assert.deepEqual(await collect(streamOf([': only comments\n\n'])),[]);
});

test('story streams SSE, emits throttled readable partials and validates the final JSON',async()=>{
  const partials:string[]=[];let request:any;
  const chunks=storyChunks();
  const provider=createProviders({env,fetch:async(_url,init)=>{
    request=JSON.parse(String(init?.body));assert.equal((init?.headers as Record<string,string>).Accept,'text/event-stream');
    return sse(streamOf([': keep-alive\n\n',`data: ${JSON.stringify({choices:[{delta:{role:'assistant',content:null}}]})}\n\n`,...chunks.map(c=>delta(c)),delta('','stop'),`data: ${JSON.stringify({choices:[],usage:{total_tokens:9}})}\n\n`,'data: [DONE]\n\n']));
  }});
  const result=await provider.story(project(),new AbortController().signal,{onPartial:text=>partials.push(text)});
  assert.deepEqual(result,story);
  assert.equal(request.stream,true);assert.deepEqual(request.response_format,{type:'json_object'});
  assert.ok(partials.length>=1);assert.ok(partials.length<chunks.length,'partials are throttled');
  assert.equal(partials.at(-1),`${story.title}\n\n${story.summary}\n\n${story.body}`);
  assert.ok(partials.every(p=>!p.startsWith('{')),'partials are readable text, not raw JSON');
});

test('story streaming falls back to a normal request when the stream fails before any token',async()=>{
  for (const failure of ['http','network','error-event','empty'] as const) {
    const bodies:any[]=[];
    const provider=createProviders({env,fetch:async(_url,init)=>{
      const body=JSON.parse(String(init?.body));bodies.push(body);
      if(body.stream){
        if(failure==='http')return new Response('nope',{status:400});
        if(failure==='network')throw new TypeError('fetch failed');
        if(failure==='error-event')return sse(streamOf([`data: ${JSON.stringify({error:{message:'private-key leaked'}})}\n\n`]));
        return sse(streamOf([': keep-alive\n\n']));
      }
      return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(story)}}]}),{headers:{'content-type':'application/json'}});
    }});
    assert.deepEqual(await provider.story(project(),new AbortController().signal,{onPartial:()=>{}}),story,failure);
    assert.equal(bodies.length,2,failure);assert.equal(bodies[0].stream,true);assert.equal(bodies[1].stream,undefined);
  }
});

test('a server that ignores stream:true and returns JSON is parsed without a second request',async()=>{
  let calls=0;
  const provider=createProviders({env,fetch:async()=>{calls++;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(story)}}]}),{headers:{'content-type':'application/json'}});}});
  assert.deepEqual(await provider.story(project(),new AbortController().signal,{onPartial:()=>{}}),story);assert.equal(calls,1);
});

test('stream interrupted after tokens is a transport error: no fallback and no retry',async()=>{
  for (const mode of ['error','eof'] as const) {
    let calls=0;const attempts:number[]=[];
    const provider=createProviders({env,fetch:async()=>{calls++;return sse(streamOf([delta('{"title":"一'),delta('杯')],mode==='error'?new TypeError('socket closed'):undefined));}});
    await assert.rejects(provider.story(project(),new AbortController().signal,{onPartial:()=>{},onAttempt:n=>attempts.push(n)}),(error:unknown)=>{assert.equal((error as Error).name,'ProviderError');assert.match((error as Error).message,/流式响应中断/);return true;});
    assert.equal(calls,1,mode);assert.deepEqual(attempts,[1]);
  }
});

test('aborting mid-stream cancels without fallback',async()=>{
  const controller=new AbortController();let calls=0;
  const provider=createProviders({env,fetch:async(_url,init)=>{
    calls++;const signal=init!.signal!;
    let sent=false;
    return sse(new ReadableStream<Uint8Array>({pull(stream){if(!sent){sent=true;stream.enqueue(encoder.encode(delta('{"title":"一')));return;}return new Promise<void>(resolve=>{signal.addEventListener('abort',()=>{stream.error(signal.reason);resolve();},{once:true});});}}));
  }});
  const pending=provider.story(project(),controller.signal,{onPartial:()=>controller.abort()});
  await assert.rejects(pending,/任务已取消/);assert.equal(calls,1);
});

test('invalid streamed JSON is retried through the validation loop',async()=>{
  const prompts:string[]=[];
  const provider=createProviders({env,fetch:async(_url,init)=>{
    const body=JSON.parse(String(init?.body));prompts.push(body.messages[1].content.at(-1).text);
    return sse(streamOf(prompts.length===1?[delta('{"title":"一杯茶"}','stop'),'data: [DONE]\n\n']:[...storyChunks().map(c=>delta(c)),delta('','stop')]));
  }});
  const partials:string[]=[];
  assert.deepEqual(await provider.story(project(),new AbortController().signal,{onPartial:t=>partials.push(t)}),story);
  assert.equal(prompts.length,2);assert.equal(prompts[1],retryNote('模型返回的简介无效，请重新生成或调整输入。'));
});

const completionResponse = () => new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(story)}}]}),{headers:{'content-type':'application/json'}});

test('a streaming-unsupported status falls back once and is remembered for later calls on the same instance',async()=>{
  assert.deepEqual([...STREAM_UNSUPPORTED_STATUSES],[400,404,405,415,422,501]);
  for (const status of STREAM_UNSUPPORTED_STATUSES) {
    const bodies:any[]=[];
    const provider=createProviders({env,fetch:async(_url,init)=>{const body=JSON.parse(String(init?.body));bodies.push(body);return body.stream?new Response('private-key echoed',{status}):completionResponse();}});
    assert.deepEqual(await provider.story(project(),new AbortController().signal,{onPartial:()=>{}}),story,String(status));
    assert.deepEqual(bodies.map(b=>b.stream),[true,undefined],String(status));
    assert.deepEqual(await provider.story(project(),new AbortController().signal,{onPartial:()=>{}}),story,String(status));
    assert.deepEqual(bodies.map(b=>b.stream),[true,undefined,undefined],`${status}: second call skips streaming`);
  }
  // A fresh instance tries streaming again.
  let streamed=0;
  const fresh=createProviders({env,fetch:async(_url,init)=>{if(JSON.parse(String(init?.body)).stream)streamed++;return completionResponse();}});
  await fresh.story(project(),new AbortController().signal,{onPartial:()=>{}});assert.equal(streamed,1);
});

test('stream-unsupported is not remembered when the non-stream fallback also fails',async()=>{
  const streams:boolean[]=[];let failing=true;
  const provider=createProviders({env,fetch:async(_url,init)=>{const stream=Boolean(JSON.parse(String(init?.body)).stream);streams.push(stream);return failing||stream?new Response('private-key echoed',{status:400}):completionResponse();}});
  await assert.rejects(provider.story(project(),new AbortController().signal,{onPartial:()=>{}}),(error:unknown)=>{assert.ok(!(error instanceof InvalidOutputError));assert.match((error as Error).message,/^文本视觉服务返回 HTTP 400。/);assert.ok(!(error as Error).message.includes('private'));return true;});
  assert.deepEqual(streams,[true,false]);
  failing=false;
  assert.deepEqual(await provider.story(project(),new AbortController().signal,{onPartial:()=>{}}),story);
  assert.deepEqual(streams,[true,false,true,false],'next call still tries streaming first');
});

test('a different endpoint is not affected by a remembered stream-unsupported endpoint',async()=>{
  const seen:{url:string;stream:boolean}[]=[];
  const vars:Record<string,string>={...env};
  const provider=createProviders({env:vars,fetch:async(url,init)=>{const stream=Boolean(JSON.parse(String(init?.body)).stream);seen.push({url:String(url),stream});return stream&&String(url).startsWith('https://api.deepseek.com')?new Response('',{status:404}):completionResponse();}});
  await provider.story(project(),new AbortController().signal,{onPartial:()=>{}});
  vars.TEXT_BASE_URL='https://other.example/v1';
  await provider.story(project(),new AbortController().signal,{onPartial:()=>{}});
  assert.deepEqual(seen.map(s=>s.stream),[true,false,true]);
  assert.equal(seen[2].url,'https://other.example/v1/chat/completions');
});

test('other HTTP statuses on the stream request throw like a normal request: no duplicate request, no retry',async()=>{
  for (const status of [401,402,403,429,500,502,503]) {
    let calls=0;const attempts:number[]=[];const streams:boolean[]=[];
    const provider=createProviders({env,fetch:async(_url,init)=>{calls++;streams.push(Boolean(JSON.parse(String(init?.body)).stream));return calls===1?new Response('private-key echoed',{status}):completionResponse();}});
    await assert.rejects(provider.story(project(),new AbortController().signal,{onPartial:()=>{},onAttempt:n=>attempts.push(n)}),(error:unknown)=>{
      assert.equal((error as Error).name,'ProviderError');assert.ok(!(error instanceof InvalidOutputError));
      assert.equal((error as Error).message,`文本视觉服务返回 HTTP ${status}。请检查本机配置并手动重试。`);
      assert.equal((error as {status?:number}).status,status);assert.equal((error as {uncertain?:boolean}).uncertain,false);
      return true;
    },String(status));
    assert.equal(calls,1,String(status));assert.deepEqual(attempts,[1],String(status));
    // Not remembered as stream-unsupported: the next call on the same instance streams again.
    assert.deepEqual(await provider.story(project(),new AbortController().signal,{onPartial:()=>{}}),story);
    assert.deepEqual(streams,[true,true],String(status));
  }
});

test('transient stream failures before the first token fall back but are not remembered',async()=>{
  const streams:boolean[]=[];
  const provider=createProviders({env,fetch:async(_url,init)=>{const stream=Boolean(JSON.parse(String(init?.body)).stream);streams.push(stream);if(stream)throw new TypeError('fetch failed');return completionResponse();}});
  await provider.story(project(),new AbortController().signal,{onPartial:()=>{}});
  await provider.story(project(),new AbortController().signal,{onPartial:()=>{}});
  assert.deepEqual(streams,[true,false,true,false]);
});

test('TEXT_STREAM=0 disables streaming',async()=>{
  let body:any;
  const provider=createProviders({env:{...env,TEXT_STREAM:'0'},fetch:async(_url,init)=>{body=JSON.parse(String(init?.body));return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(story)}}]}));}});
  await provider.story(project(),new AbortController().signal,{onPartial:()=>{}});assert.equal(body.stream,undefined);
});

test('storyPreview decodes partial JSON strings tolerantly',()=>{
  assert.equal(storyPreview(''),'');
  assert.equal(storyPreview('{"ti'),'');
  assert.equal(storyPreview('{"title":"一杯'),'一杯');
  assert.equal(storyPreview('{"title":"一杯茶","summary":"","body":"第一行\\n他说\\"好\\"\\u4e2d'),'一杯茶\n\n第一行\n他说"好"中');
  assert.equal(storyPreview('{"title":"茶","body":"半个转义\\'),'茶\n\n半个转义');
  assert.equal(storyPreview('{"title":"茶","body":"半个\\u4e'),'茶\n\n半个');
  assert.equal(storyPreview('plain prose'),'plain prose');
});

test('abort or timeout before the first streamed token never falls back or retries',async()=>{
  const controller=new AbortController();let calls=0;
  const aborting=createProviders({env,fetch:async()=>{calls++;controller.abort();throw new DOMException('aborted','AbortError');}});
  await assert.rejects(aborting.story(project(),controller.signal,{onPartial:()=>{}}),/任务已取消/);assert.equal(calls,1);
  calls=0;
  const hanging=createProviders({env:{...env,PROVIDER_TIMEOUT_MS:'30'},fetch:async(_url,init)=>{calls++;const signal=init!.signal!;return new Promise<Response>((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));}});
  const keepAlive=setTimeout(()=>{},5000); // AbortSignal.timeout timers are unref'd; keep the loop alive
  try {await assert.rejects(hanging.story(project(),new AbortController().signal,{onPartial:()=>{}}),/请求中断/);} finally {clearTimeout(keepAlive);}
  assert.equal(calls,1);
});
