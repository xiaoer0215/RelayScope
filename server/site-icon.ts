import sharp from "sharp"

export const iconByteLimit=2*1024*1024
// A 96 px RGBA PNG fits the existing MySQL TEXT field after base64 encoding.
const edge=96
const pngMagic="89504e470d0a1a0a"
function attribute(link:string,key:string){
  const pattern=new RegExp("\\s"+key+"\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))","i")
  const match=link.match(pattern)
  return (match?.[1]??match?.[2]??match?.[3]??"").trim()
}

// Candidates are either bounded data URIs or paths on the already verified HTTPS host.
export function iconCandidates(domain:string,html:string|undefined,declared:unknown[]){
  const origin="https://"+domain
  const paths=new Set<string>()
  function add(raw:unknown){
    if(typeof raw!=="string"||paths.size>=5)return
    const value=raw.trim()
    if(!value||value.length>Math.ceil(iconByteLimit/3)*4+80)return
    if(/^data:image\/(?:png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon|svg\+xml);base64,[a-z0-9+/]+={0,2}$/i.test(value)){
      paths.add(value)
      return
    }
    if(value.length>1024||/[\s\\\x00-\x1f]/.test(value))return
    let url:URL
    try{url=new URL(value.replace(/&amp;/gi,"&"),origin)}catch{return}
    if(url.origin!==origin||url.username||url.password||url.pathname.startsWith("//"))return
    if(!/\.(?:ico|png|webp|jpe?g|gif|svg)$/i.test(url.pathname)&&!/^\/(?:favicon|logo|icon)$/i.test(url.pathname))return
    paths.add(url.pathname+url.search)
  }
  for(const item of declared)add(item)
  for(const match of (html??"").matchAll(/<link\b[^>]{1,2048}>/gi)){
    if(paths.size>=5)break
    if(/(?:^|\s)(?:icon|apple-touch-icon(?:-precomposed)?)(?:\s|$)/i.test(attribute(match[0],"rel")))add(attribute(match[0],"href"))
  }
  paths.add("/favicon.ico")
  return [...paths]
}

const imageOptions={limitInputPixels:16_777_216,failOn:"error" as const,pages:1}
function icoImage(source:Buffer){
  const count=source.readUInt16LE(4)
  if(!count||count>64||source.length<6+16*count)return
  const entries=Array.from({length:count},(_,i)=>6+i*16)
  const size=(index:number)=>source[index]||256
  for(const offset of entries.sort((a,b)=>size(b)-size(a))){
    const start=source.readUInt32LE(offset+12)
    const length=source.readUInt32LE(offset+8)
    if(start<6+16*count||length<24||start+length>source.length)continue
    const image=source.subarray(start,start+length)
    if(image.subarray(0,8).toString("hex")===pngMagic)return sharp(image,imageOptions)
    // Older Windows icons use a bottom-up DIB followed by a one-bit transparency mask.
    const width=size(offset),height=size(offset+1)
    const bits=image.readUInt16LE(14)
    if(image.readUInt32LE(0)!==40||image.readInt32LE(4)!==width||image.readInt32LE(8)!==height*2||
      (bits!==32&&bits!==24)||image.readUInt32LE(16)!==0)continue
    const stride=Math.ceil(width*bits/32)*4,maskStride=Math.ceil(width/32)*4
    const mask=40+height*stride
    if(mask>length)continue
    const pixels=Buffer.alloc(width*height*4)
    let hasAlpha=false
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const input=40+y*stride+x*bits/8,out=((height-1-y)*width+x)*4
      pixels[out]=image[input+2]
      pixels[out+1]=image[input+1]
      pixels[out+2]=image[input]
      pixels[out+3]=bits===32?image[input+3]:0
      if(pixels[out+3])hasAlpha=true
    }
    if(!hasAlpha)for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const transparent=image[mask+y*maskStride+(x>>3)]&(128>>(x%8))
      pixels[((height-1-y)*width+x)*4+3]=transparent?0:255
    }
    return sharp(pixels,{raw:{width,height,channels:4}})
  }
}

export async function iconPng(bytes:Buffer){
  if(bytes.length<12||bytes.length>iconByteLimit)return
  const head=bytes.subarray(0,8).toString("hex")
  const ico=head.startsWith("00000100")
  const bitmap=head===pngMagic||head.startsWith("ffd8ff")||head.startsWith("47494638")||
    head.startsWith("52494646")&&bytes.toString("ascii",8,12)==="WEBP"
  if(!ico&&!bitmap){
    if(bytes.length>128*1024)return
    const svg=bytes.toString("utf8").trim()
    if(!/^(?:<\?xml[^>]*>\s*)?<svg\b/i.test(svg)||
      /<!|<\s*(?:script|style|image|use|foreignObject|filter|pattern|animate|fe\w+)\b|(?:href|on\w+)\s*=|@import|url\(\s*[^#]/i.test(svg))return
  }
  try{
    const image=ico?icoImage(bytes):sharp(bytes,imageOptions)
    if(!image)return
    const {data,info}=await image.timeout({seconds:2}).rotate()
      .resize(edge,edge,{fit:"inside",withoutEnlargement:bitmap||ico})
      .png({compressionLevel:8}).toBuffer({resolveWithObject:true})
    if(info.width<8||info.height<8||data.length>45000)return
    return data
  }catch{
    // Invalid or oversized images are optional. Try the next declared icon instead.
    return
  }
}
