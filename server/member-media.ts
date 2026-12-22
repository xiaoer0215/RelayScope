import sharp from "sharp"
import {z} from "zod"
import {AppError} from "./validation.ts"

const maximum=3*1024*1024
export const imageData=z.string().min(1).max(4*maximum/3+48)
export const singleImageBody=4*maximum/3+8192
export async function cleanImage(value:string,avatar=false){
  const match=/^data:image\/(jpeg|png|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(value)
  if(!match)throw new AppError(400,"仅支持 JPG、PNG 和 WebP 静态图片。")
  const bytes=Buffer.from(match[2],"base64")
  if(bytes.length>maximum)throw new AppError(413,"每张图片不能超过 3 MB。")
  if(bytes.toString("base64")!==match[2])throw new AppError(400,"无法读取图片，请重新选择。")
  const magic=match[1]==="png"?bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex")):
    match[1]==="jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:
    bytes.toString("ascii",0,4)==="RIFF"&&bytes.toString("ascii",8,12)==="WEBP"
  if(!magic)throw new AppError(400,"图片格式与内容不符。")
  try{
    const input=sharp(bytes,{limitInputPixels:24000000,failOn:"error"})
    const meta=await input.metadata()
    if(meta.format!==match[1]||(meta.pages??1)>1)throw new Error("static only")
    const side=avatar?320:1680
    const output=await input.rotate().resize(side,side,{fit:avatar?"cover":"inside",withoutEnlargement:true})
      .timeout({seconds:5}).webp({quality:84}).toBuffer()
    if(output.length>maximum)throw new Error("size")
    return output.toString("base64")
  }catch{
    throw new AppError(400,"图片无法处理，请使用清晰的 JPG、PNG 或 WebP 静态图片。")
  }
}
