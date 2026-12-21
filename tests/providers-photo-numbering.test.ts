import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProviders} from '../studio/providers';
import type {Photo,Project} from '../studio/types';

// The UI labels photos "照片 1…N". Model notes such as "照片4未露脸" must use
// the same 1-based numbers, so prompts must never expose the 0-based order.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY8kAAAAASUVORK5CYII=','base64');
const photo=(id:string,order:number):Photo=>({id,name:`${id}.png`,order,original:`photos/${id}.png`,thumbnail:'photos/thumb.png',bytes:10,width:1,height:1,visible:`可见${order}`,uncertain:'',supplement:''});
const project=():Project=>({id:'p',name:'测试',createdAt:'2026-01-01',updatedAt:'2026-01-01',revision:1,observationVersion:1,visualVersion:1,timelineVersion:1,theme:'',background:'',settings:{mode:'api',style:'colored-pencil-diary',targetDuration:30,transition:'cut'},
  photos:[photo('second',1),photo('first',0)],story:{version:1,observationVersion:1,title:'t',summary:'',body:'b',confirmed:true},visual:{version:1,characters:[],locations:[],objects:[],notes:''},tasks:[],archives:[],logs:[]});
const reply=(value:unknown)=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]}),{status:200});

test('observation prompt numbers photos from 1 like the UI',async()=>{
  const root=await mkdtemp(join(tmpdir(),'life-sketch-numbering-'));
  try {
    await mkdir(join(root,'photos'));await writeFile(join(root,'photos/thumb.png'),png);
    let content:any[]=[];
    const provider=createProviders({env:{DEEPSEEK_API_KEY:'k'},fetch:async(_u,init)=>{content=JSON.parse(String(init?.body)).messages[1].content;return reply({observations:[{photoId:'first',visible:'a',uncertain:''},{photoId:'second',visible:'b',uncertain:''}]});}});
    await provider.observe(project(),root,new AbortController().signal);
    const evidence=JSON.parse(content[0].text);
    assert.deepEqual(evidence.photos.map((p:any)=>[p.photoId,p.photoNumber]),[['first',1],['second',2]]);
    assert.ok(evidence.photos.every((p:any)=>!('order' in p)));
    assert.match(content[1].text,/first，是第 1 张/);
    assert.match(content[3].text,/second，是第 2 张/);
  } finally {await rm(root,{recursive:true,force:true});}
});

test('storyboard evidence uses 1-based photo numbers',async()=>{
  const bodies:string[]=[];
  const provider=createProviders({env:{TEXT_API_KEY:'k'},fetch:async(_u,init)=>{bodies.push(JSON.parse(String(init?.body)).messages[1].content[0].text);return reply({scenes:[]});}});
  await assert.rejects(provider.storyboard(project(),new AbortController().signal));
  assert.ok(bodies.length>0);
  const evidence=JSON.parse(bodies[0]);
  assert.deepEqual(evidence.photos.map((p:any)=>[p.photoId,p.photoNumber]),[['first',1],['second',2]]);
  assert.match(evidence.photoNumbering,/从 1 开始/);
});
