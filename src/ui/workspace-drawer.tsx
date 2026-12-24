import {Dialog} from "@base-ui/react/dialog"
import {Menu,X} from "lucide-react"
import {useEffect,useState,type ReactNode} from "react"
import {tr,href} from "../i18n"
import {Brand} from "../visuals"
import {Button} from "./button"

export function WorkspaceDrawer({name,label,area,children}:{name:string,label:string,area:"account"|"ops",children:ReactNode}){
  const [open,setOpen]=useState(false)
  useEffect(()=>{
    if(!open)return
    const close=()=>setOpen(false)
    const media=window.matchMedia(area==="ops"?"(max-width:1100px)":"(max-width:830px)")
    media.addEventListener("change",close)
    window.addEventListener("popstate",close)
    window.addEventListener("hashchange",close)
    return ()=>{
      window.removeEventListener("popstate",close)
      window.removeEventListener("hashchange",close)
      media.removeEventListener("change",close)
    }
  },[open,area])
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger render={<Button variant="ghost" size="icon-lg" className={"workspace-toggle "+area+"-toggle"} aria-label={label}/>}>
      <Menu className="size-5"/>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-[110] modal-backdrop"/>
      <Dialog.Popup className={"workspace-drawer "+area+"-nav-drawer fixed inset-y-0 start-0 z-[111] flex w-[min(310px,calc(100vw-44px))] flex-col bg-card pb-[env(safe-area-inset-bottom)] shadow-xl outline-none"}>
        <header className="flex items-center justify-between gap-2 border-b border-border py-2.5 ps-[18px] pe-3.5">
          <a className="min-w-0" href={href("")} aria-label={name+" "+tr("首页")}><Brand name={name}/></a>
          <Dialog.Title className="sr-only">{label}</Dialog.Title>
          <Dialog.Close render={<Button variant="ghost" size="icon-lg" aria-label={tr("关闭")}/>}>
            <X className="size-5"/>
          </Dialog.Close>
        </header>
        <nav className={"workspace-links workspace-scroll min-h-0 flex-1 px-3.5 pt-3 pb-[18px] "+area+"-nav"} aria-label={label} onClick={event=>{
          if((event.target as Element).closest("a"))setOpen(false)
        }}>{children}</nav>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}
