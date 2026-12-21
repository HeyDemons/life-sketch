import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import sharp from 'sharp';
import {preparePhotos} from '../scripts/prepare-photos';

test('photo preparation preserves originals, normalizes orientation, and strips metadata',async()=>{
  const root=await mkdtemp(join(tmpdir(),'life-sketch-prep-'));
  try {
    const source=join(root,'originals'),destination=join(root,'prepared');await mkdir(source);
    const original=await sharp({create:{width:40,height:80,channels:3,background:'#654321'}}).jpeg().withMetadata({orientation:6}).toBuffer();
    await writeFile(join(source,'photo.jpg'),original);
    const result=await preparePhotos({source,destination});
    assert.equal(result.files.length,1);assert.equal(result.files[0].width,80);assert.equal(result.files[0].height,40);
    assert.deepEqual(await readFile(join(source,'photo.jpg')),original);
    const meta=await sharp(join(destination,result.files[0].output)).metadata();assert.equal(meta.orientation,undefined);assert.equal(meta.exif,undefined);
    await assert.rejects(preparePhotos({source,destination}),/非空/);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('photo preparation rejects disguised non-image content',async()=>{
  const root=await mkdtemp(join(tmpdir(),'life-sketch-prep-bad-'));
  try {await mkdir(join(root,'source'));await writeFile(join(root,'source/fake.jpg'),'this is not an image');await assert.rejects(preparePhotos({source:join(root,'source'),destination:join(root,'out')}),/无法解码/);}finally{await rm(root,{recursive:true,force:true});}
});
