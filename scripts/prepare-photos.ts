import {readdir,readFile,mkdir,writeFile,stat,mkdtemp,rm} from 'node:fs/promises';
import {resolve,join,extname,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import sharp from 'sharp';

const run=promisify(execFile);
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
export const preparePhotos=async({source,destination}:{source:string;destination:string})=>{
  const input=resolve(source),output=resolve(destination);
  if(input===output)throw new Error('输出目录必须与原图目录不同。');
  const names=(await readdir(input)).filter(name=>/\.(jpe?g|png|webp|heic|heif)$/i.test(name)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
  if(!names.length||names.length>20)throw new Error('目录中需要1–20张 JPG/PNG/WebP/HEIC/HEIF 照片。');
  const data=await Promise.all(names.map(async name=>{const path=join(input,name);if(!(await stat(path)).isFile())throw new Error(`不是普通照片文件：${name}`);const bytes=await readFile(path);if(bytes.length>12*1024*1024)throw new Error(`原图超过12 MB：${name}`);return{name,path,bytes};}));
  if(data.reduce((n,p)=>n+p.bytes.length,0)>120*1024*1024)throw new Error('整组原图超过120 MB。');
  await mkdir(output,{recursive:true});
  const existing=await readdir(output);
  if(existing.length)throw new Error('输出目录非空，请使用新的输出目录；原文件不会覆盖。');
  const working=await mkdtemp(join(tmpdir(),'life-sketch-photo-'));
  const manifest:{format:string;createdAt:string;files:{sourceName:string;sourceFormat:string;sourceSha256:string;sourceBytes:number;output:string;sha256:string;bytes:number;width:number;height:number;converted:boolean;orientationNormalized:boolean}[]}={format:'life-sketch-prepared-photos-v1',createdAt:new Date().toISOString(),files:[]};
  try {
    let total=0;
    for(let index=0;index<data.length;index++) {
      const item=data[index];let image=item.bytes,sourceFormat='';
      const brand=item.bytes.subarray(8,64).toString('ascii');
      if(/(avif|avis)/.test(brand)&&item.bytes.subarray(4,8).toString('ascii')==='ftyp')throw new Error(`不支持 AVIF：${item.name}`);
      const heif=item.bytes.subarray(4,12).toString('ascii').startsWith('ftyp')&&/(heic|heix|hevc|hevx|mif1|msf1)/.test(brand);
      try {sourceFormat=(await sharp(image,{limitInputPixels:100_000_000}).metadata()).format||'';} catch {if(!heif)throw new Error(`照片实际内容无法解码：${item.name}`);}
      if(heif||sourceFormat==='heif') {
        sourceFormat='heif';
        if(process.platform==='darwin') {
          const converted=join(working,`${index}.jpg`);
          try {await run('/usr/bin/sips',['-s','format','jpeg',item.path,'--out',converted],{maxBuffer:1024*1024});image=await readFile(converted);}catch {throw new Error(`HEIC 转换失败：${item.name}；请先使用系统照片应用导出 JPG。`);}
        } else {
          try {image=await sharp(image,{limitInputPixels:100_000_000}).rotate().jpeg({quality:94}).toBuffer();}catch {throw new Error(`此系统缺少 HEIC 解码器：${item.name}。请安装支持 HEIF 的 libvips，或先手动导出 JPG。`);}
        }
      } else if(!['jpeg','png','webp'].includes(sourceFormat))throw new Error(`不支持的实际图片格式：${item.name}`);
      const prepared=await sharp(image,{limitInputPixels:100_000_000}).rotate().jpeg({quality:94,mozjpeg:true}).toBuffer();
      const metadata=await sharp(prepared).metadata();
      if(!metadata.width||!metadata.height||prepared.length>12*1024*1024)throw new Error(`转换图片尺寸或大小不符合上传要求：${item.name}`);
      total+=prepared.length;if(total>120*1024*1024)throw new Error('转换后的整组照片超过120 MB。');
      const name=`${String(index+1).padStart(2,'0')}-${basename(item.name,extname(item.name)).replace(/[^\p{L}\p{N}_-]/gu,'_')}.jpg`;
      await writeFile(join(output,name),prepared,{flag:'wx'});
      manifest.files.push({sourceName:item.name,sourceFormat,sourceSha256:digest(item.bytes),sourceBytes:item.bytes.length,output:name,sha256:digest(prepared),bytes:prepared.length,width:metadata.width,height:metadata.height,converted:sourceFormat!=='jpeg',orientationNormalized:true});
    }
    await writeFile(join(output,'manifest.json'),`${JSON.stringify(manifest,null,2)}\n`,{flag:'wx'});
    return manifest;
  }finally {await rm(working,{recursive:true,force:true});}
};
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [source,destination]=process.argv.slice(2);
  if(!source||!destination){process.stderr.write('用法：npx tsx scripts/prepare-photos.ts <原照片目录> <新的输出目录>\n');process.exitCode=1;}
  else preparePhotos({source,destination}).then(result=>process.stdout.write(`已准备 ${result.files.length} 张照片，原图保持原样；转换记录见输出目录 manifest.json。\n`)).catch(error=>{process.stderr.write(`${error instanceof Error?error.message:'照片准备失败'}\n`);process.exitCode=1;});
}
