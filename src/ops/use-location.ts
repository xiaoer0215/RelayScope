import {useEffect,useRef,useState} from "react"
import {opsLocation,readOpsLocation} from "./location"

export function useOpsLocation(){
  const [hash,setHash]=useState(()=>location.hash)
  useEffect(()=>{
    const read=()=>setHash(location.hash)
    window.addEventListener("hashchange",read)
    return ()=>window.removeEventListener("hashchange",read)
  },[])
  return {...readOpsLocation(hash),hash}
}

// Go back only when this list opened the dialog. A bookmarked review must close
// to its own list, even if the previous browser entry belongs to another site.
export function useReviewDialog(section:"claims"|"companies"|"offers"){
  const route=useOpsLocation()
  const opened=useRef("")
  const id=route.section===section&&route.view==="review"?route.id:""
  function open(next:string){
    const list=opsLocation(section)
    if(next){
      opened.current=location.hash===list?next:""
      location.hash=opsLocation(section,"review",next)
      return
    }
    if(!id||location.hash!==route.hash)return
    if(opened.current===id)history.back()
    else location.replace(list)
  }
  return [id,open] as const
}
