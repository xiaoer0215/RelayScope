import {useRef,useState} from "react"
import {ImagePlus,X} from "lucide-react"
import {tr} from "./i18n"
import {Button} from "./ui/button"

const mimeTypes=["image/jpeg","image/png","image/webp"]
export async function readPhoto(file:File){
  if(!mimeTypes.includes(file.type))throw new Error(tr("仅支持 JPG、PNG 和 WebP 静态图片。"))
  if(file.size>3*1024*1024)throw new Error(tr("每张图片不能超过 3 MB。"))
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result))
    reader.onerror=()=>reject(new Error(tr("无法读取图片，请重新选择。")))
    reader.readAsDataURL(file)
  })
}
const photoUrl=(item:string)=>item.startsWith("data:image/")?item:"/api/v1/review-images/"+item

export function ReviewPhotos({images=[]}:{images?:string[]}){
  const [current,select]=useState("")
  const dialog=useRef<HTMLDialogElement>(null)
  if(!images.length)return null
  return <div className="review-photos">
    {images.map((item,i)=><button aria-haspopup="dialog" type="button" key={i} onClick={()=>{select(item);dialog.current?.showModal()}}>
      <img loading="lazy" src={photoUrl(item)} alt={tr("查看评价图片 {{number}}",{number:i+1})}/>
    </button>)}
    <dialog ref={dialog} className="photo-viewer" aria-label={tr("评价图片")} onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
      <Button variant="outline" size="icon-sm" type="button" aria-label={tr("关闭")} onClick={()=>dialog.current?.close()}><X size={16}/></Button>
      {current&&<img src={photoUrl(current)} alt={tr("评价图片")}/>}
    </dialog>
  </div>
}
export function PhotoField({images,change,fail,reading,wait}:{images:string[],change:(items:string[])=>void,fail:(s:string)=>void,reading:boolean,wait:(s:boolean)=>void}){
  const input=useRef<HTMLInputElement>(null)
  return <div className="review-attachments">
    {images.map((item,i)=><span key={i}><img src={photoUrl(item)} alt={tr("评价图片")}/>
      <button type="button" aria-label={tr("移除图片 {{number}}",{number:i+1})} disabled={reading} onClick={()=>change(images.filter((_,n)=>n!==i))}><X size={13}/></button>
    </span>)}
    <input ref={input} type="file" hidden multiple accept={mimeTypes.join(",")} onChange={async e=>{
      const files=Array.from(e.currentTarget.files??[])
      e.currentTarget.value=""
      if(files.length+images.length>3)return fail(tr("每条评价最多添加 3 张图片。"))
      wait(true)
      try{change([...images,...await Promise.all(files.map(readPhoto))])}
      catch(err){fail((err as Error).message)}
      finally{wait(false)}
    }}/>
    {images.length<3&&<Button type="button" variant="outline" size="sm" onClick={()=>input.current?.click()} disabled={reading}><ImagePlus size={15}/>{tr("添加图片")}</Button>}
    <small>{tr("最多 3 张，每张不超过 3 MB。请遮挡密钥和个人信息。")}</small>
  </div>
}
