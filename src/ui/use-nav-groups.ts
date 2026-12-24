import {useEffect,useState} from "react"

// Follow deep links and history without collapsing other sections the user opened.
export function useNavGroups(active:string,section:string,expand?:string[]){
  const [open,setOpen]=useState(()=>new Set([...(expand??[]),active]))
  useEffect(()=>{
    setOpen(previous=>previous.has(active)?previous:new Set([...previous,active]))
  },[active,section])
  function toggle(key:string){
    setOpen(previous=>{
      const next=new Set(previous)
      if(next.has(key))next.delete(key)
      else next.add(key)
      return next
    })
  }
  return {open,toggle}
}
