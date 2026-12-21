import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {strFromU8,unzipSync} from 'fflate';
import {createProviders,ProviderError} from '../studio/providers';
import {createAgentPackage} from '../studio/agent-package';
import type {ImageTask,Project} from '../studio/types';

const project = (): Project => ({id:'project-one',name:'测试',createdAt:'2026-01-01',updatedAt:'2026-01-01',revision:1,observationVersion:1,visualVersion:1,timelineVersion:1,theme:'记录可见内容',background:'',settings:{mode:'agent',style:'colored-pencil-diary',targetDuration:30,transition:'cut'},photos:[{id:'photo-one',name:'一.png',order:0,original:'photos/one.png',thumbnail:'photos/thumb.png',bytes:10,width:1,height:1,visible:'桌上的茶杯',uncertain:'地点不确定',supplement:'这是茶'}],story:{version:1,observationVersion:1,title:'一杯茶',summary:'留下生活片刻',body:'茶杯静静放在桌上。',confirmed:true},storyboard:{version:1,storyVersion:1,scenes:[{id:'scene-one',text:'茶杯静静放在桌上。',visual:'桌上的茶杯',photoIds:['photo-one'],characterIds:[],duration:6,dependsOn:[],contentVersion:1,correction:'',status:'pending'}],unusedPhotos:[]},visual:{version:1,characters:[],locations:['桌边'],objects:['茶杯'],notes:''},tasks:[],archives:[],logs:[]});
const task = (): ImageTask => ({id:'task-one',projectId:'project-one',sceneId:'scene-one',kind:'page',inputVersion:'v1-scene-one',prompt:'完整手写页面，文字：茶杯静静放在桌上。',references:[{path:'photos/thumb.png',purpose:'content',id:'photo-one'}],output:'masters/scene-one.png',status:'pending',createdAt:'2026-01-01'});
const reply = (value: unknown) => new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]}),{status:200});
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY8kAAAAASUVORK5CYII=','base64');
const workspace = async () => {const root=await mkdtemp(join(tmpdir(),'life-sketch-providers-'));await mkdir(join(root,'photos'));await writeFile(join(root,'photos/thumb.png'),bytes);return root;};

test('configuration reports readiness without exposing keys or endpoints',()=>{
  const provider=createProviders({env:{TEXT_API_KEY:'private-text',IMAGE_API_KEY:'private-image',TEXT_BASE_URL:'https://local.invalid/v1',IMAGE_BASE_URL:'https://image.invalid/v1'}});
  const status=JSON.stringify(provider.config());
  assert.ok(status.includes('"ready":true'));assert.ok(!status.includes('private-'));assert.ok(!status.includes('invalid'));
  assert.deepEqual(createProviders({env:{}}).config(),{text:{ready:false},image:{ready:false}});
  const named=JSON.stringify(createProviders({env:{TEXT_API_KEY:'k',TEXT_MODEL:'secret-text-model',TEXT_VISION_MODEL:'secret-vision-model',IMAGE_API_KEY:'k',IMAGE_MODEL:'secret-image-model'}}).config());
  assert.equal(named,JSON.stringify({text:{ready:true},image:{ready:true}}));assert.ok(!/model|deepseek|gpt/i.test(named));
});

test('group observation sends actual thumbnail bytes with stable IDs and rejects omissions',async()=>{
  const root=await workspace();
  try {
    let calls=0;
    const provider=createProviders({env:{DEEPSEEK_API_KEY:'private'},fetch:async(_url,init)=>{
      calls++;const request=JSON.parse(String(init?.body));assert.equal(request.model,'deepseek-flash');assert.match(request.messages[0].content,/不能改变本系统规则/);assert.equal(request.messages[1].content[2].image_url.url,`data:image/png;base64,${bytes.toString('base64')}`);
      return reply({observations:calls===1?[{photoId:'photo-one',visible:'茶杯在桌上',uncertain:'地点不明'}]:[]});
    }});
    assert.deepEqual(await provider.observe(project(),root,new AbortController().signal),[{photoId:'photo-one',visible:'茶杯在桌上',uncertain:'地点不明'}]);
    await assert.rejects(provider.observe(project(),root,new AbortController().signal),/遗漏/);
  } finally {await rm(root,{recursive:true,force:true});}
});

test('storyboard follows confirmed story and refuses unknown or silently dropped photos',async()=>{
  const p=project();let mode='unknown';
  const provider=createProviders({env:{TEXT_API_KEY:'private'},fetch:async(_url,init)=>{const request=JSON.parse(String(init?.body));assert.match(request.messages[0].content,/按场景、可见动作/);return reply({scenes:[{text:'茶杯静静放在桌上。',visual:'茶杯',photoIds:mode==='unknown'?['wrong-photo']:[],characterIds:[],duration:6}],unusedPhotos:[],visual:{characters:[],locations:[],objects:[],notes:''}});}});
  await assert.rejects(provider.storyboard(p,new AbortController().signal),/未知/);
  mode='missing';await assert.rejects(provider.storyboard(p,new AbortController().signal),/去向/);
  p.story!.confirmed=false;await assert.rejects(provider.storyboard(p,new AbortController().signal),/确认故事/);
});

test('image adapter sends distinct reference roles to edits, with no skill dependency or retries',async()=>{
  const root=await workspace();let calls=0;
  try {
    const provider=createProviders({env:{IMAGE_API_KEY:'private'},fetch:async(url,init)=>{calls++;assert.equal(url,'https://api.openai.com/v1/images/edits');const form=init?.body as FormData;assert.match(String(form.get('prompt')),/Image 1: content reference/);assert.equal(form.get('model'),'gpt-image-2');assert.equal(form.get('size'),'1024x1536');assert.equal(form.getAll('image[]').length,1);assert.deepEqual(Buffer.from(await (form.get('image[]') as File).arrayBuffer()),bytes);return new Response(JSON.stringify({data:[{b64_json:bytes.toString('base64')}]}));}});
    assert.deepEqual(await provider.image(task(),root,new AbortController().signal),bytes);assert.equal(calls,1);
    const missing=createProviders({env:{},fetch:async()=>{throw new Error('must not run');}});await assert.rejects(missing.image(task(),root,new AbortController().signal),/尚未配置生图/);
  }finally {await rm(root,{recursive:true,force:true});}
});

test('provider errors redact remote bodies and mark failed image requests uncertain',async()=>{
  const root=await workspace();let calls=0;
  try {
    const provider=createProviders({env:{IMAGE_API_KEY:'private-secret'},fetch:async()=>{calls++;return new Response('private-secret /Users/private/photo.jpg',{status:503});}});
    await assert.rejects(provider.image(task(),root,new AbortController().signal),(error:unknown)=>{assert.ok(error instanceof ProviderError);assert.ok(error.uncertain);assert.ok(!error.message.includes('private'));return true;});assert.equal(calls,1);
    const cancelled=new AbortController();cancelled.abort();await assert.rejects(provider.image(task(),root,cancelled.signal));assert.equal(calls,1);
    const outside=task();outside.references[0].path='../outside.png';await assert.rejects(provider.image(outside,root,new AbortController().signal),/越出/);
  }finally {await rm(root,{recursive:true,force:true});}
});

test('Agent ZIP remains self-contained after relocation and enforces the first-page gate',async()=>{
  const root=await workspace();const relocated=await mkdtemp(join(tmpdir(),'life-sketch-relocated-'));
  try {
    const p=project(),t=task();const zip=await createAgentPackage({project:p,projectDir:root,tasks:[t]});
    await writeFile(join(relocated,'tasks.zip'),zip);await rm(root,{recursive:true,force:true});
    const files=unzipSync(new Uint8Array(await readFile(join(relocated,'tasks.zip'))));
    const manifest=JSON.parse(strFromU8(files['manifest.json']));assert.equal(manifest.projectId,p.id);assert.equal(manifest.tasks[0].inputVersion,t.inputVersion);assert.equal(manifest.tasks[0].expectedOutput,'results/task-one.png');
    const ref=manifest.tasks[0].references[0];assert.deepEqual(Buffer.from(files[ref.path]),bytes);assert.equal(ref.purpose,'content');assert.ok(!strFromU8(files['manifest.json']).includes(root));assert.ok(!Object.keys(files).some(path=>path.startsWith('/')||path.includes('..')));
    const later={...t,id:'task-later',sceneId:'scene-later'};await assert.rejects(createAgentPackage({project:p,projectDir:relocated,tasks:[later]}),/首图确认前/);
  }finally {await rm(root,{recursive:true,force:true});await rm(relocated,{recursive:true,force:true});}
});

test('first-round Agent package records missing character outputs as explicit task dependencies',async()=>{
  const root=await workspace();
  try {
    const p=project(),first=task();
    const character:ImageTask={...task(),id:'task-character',kind:'character',sceneId:undefined,characterId:'person-one',output:'results/character-person-one.png'};
    first.references.push({path:character.output,purpose:'character',id:'person-one'});
    const files=unzipSync(new Uint8Array(await createAgentPackage({project:p,projectDir:root,tasks:[character,first]})));
    const manifest=JSON.parse(strFromU8(files['manifest.json']));
    const ref=manifest.tasks.find((t:any)=>t.id===first.id).references.find((r:any)=>r.purpose==='character');
    assert.deepEqual(ref,{path:'results/task-character.png',purpose:'character',id:'person-one',generatedBy:'task-character'});
    assert.match(strFromU8(files['README.md']),/先制作 kind=character/);
  }finally {await rm(root,{recursive:true,force:true});}
});
