import {useEffect,useState} from "react"
import {messageFor,signInOptions} from "./api"
import type {AuthOptions} from "./sign-in-policy"

export function useAuthOptions(watch=false){
  const [options,setOptions]=useState<AuthOptions>()
  const [error,setError]=useState("")
  const [revision,reload]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    signInOptions(controller.signal).then(next=>{
      if(controller.signal.aborted)return
      setError("")
      setOptions(next)
    }).catch(e=>{if(!controller.signal.aborted)setError(messageFor(e))})
    return ()=>controller.abort()
  },[watch,revision])
  useEffect(()=>{
    if(!watch)return
    const refresh=()=>{if(!document.hidden)reload(n=>n+1)}
    document.addEventListener("visibilitychange",refresh)
    window.addEventListener("focus",refresh)
    window.addEventListener("pageshow",refresh)
    return ()=>{
      document.removeEventListener("visibilitychange",refresh)
      window.removeEventListener("focus",refresh)
      window.removeEventListener("pageshow",refresh)
    }
  },[watch])
  return {options,error,refresh:()=>reload(n=>n+1)}
}
