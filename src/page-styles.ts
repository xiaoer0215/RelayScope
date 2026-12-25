import {pathParts} from "./public-paths.ts"

export const pageStyles=["home","account","ops","site","verify","docs","install"] as const
export type PageStyle=typeof pageStyles[number]

export function pageStyle(path:string):PageStyle{
  const {path:route}=pathParts(path.replace(/^#\//,"").split(/[?#]/,1)[0])
  switch(route.split("/",1)[0]){
    case "":case "home":case "providers":case "ranking":case "status":case "models":case "model":return "home"
    case "account":case "login":case "register":case "saved":case "submit":case "offers":return "account"
    case "ops":case "supplier":return "ops"
    case "site":case "report":case "reports":return "site"
    case "verify":case "check":return "verify"
    case "setup":return "install"
    default:return "docs"
  }
}

const pending=new Map<PageStyle,Promise<HTMLLinkElement>>()
let navigation=0

// Load the destination without affecting the current page. Only the newest
// navigation can switch the cascade, even if earlier requests finish later.
export async function ensurePageStyles(path:string){
  const id=++navigation
  const name=pageStyle(path)
  const manifest=document.querySelector<HTMLMetaElement>('meta[name="page-styles"]')
  if(!manifest)return // Legacy HTML already links the complete stylesheet.
  const version=manifest.dataset[name]
  if(!version||!/^[0-9a-f]{16}$/.test(version))throw Error("Invalid stylesheet version")
  let link=document.querySelector<HTMLLinkElement>('link[data-page-style="'+name+'"]')
  if(!link?.sheet||pending.has(name)){
    if(!pending.has(name)){
      link?.remove()
      const next=document.createElement("link")
      next.rel="stylesheet"
      next.media="not all"
      next.dataset.pageStyle=name
      next.href="/assets/styles/"+name+".css?v="+version
      pending.set(name,new Promise<HTMLLinkElement>((resolve,reject)=>{
        next.onload=()=>resolve(next)
        next.onerror=()=>{next.remove();reject(Error("Failed to load stylesheet"))}
        document.head.append(next)
      }).finally(()=>pending.delete(name)))
    }
    link=await pending.get(name)!
  }
  if(id!==navigation)return
  for(const item of document.querySelectorAll<HTMLLinkElement>("link[data-page-style]")){
    item.media=item===link?"all":"not all"
  }
}
