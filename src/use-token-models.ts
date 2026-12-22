import {useCallback,useLayoutEffect,useRef,useState} from "react"
import {accountChanges,messageFor,post} from "./api"
import {baseAddress} from "./endpoint"
import {tr} from "./i18n"
import type {Protocol} from "./data"

type Status="idle"|"loading"|"ready"|"manual"
type ModelList={ids:string[],alias:string,status:Status,notice:string,protocols:Record<string,Protocol[]>}
const empty:ModelList={ids:[],alias:"",status:"idle",notice:"",protocols:{}}

// Only hold the previous form in this tab while navigating between SPA pages.
type Draft={address:string,protocol:Protocol,key:string,list:ModelList}
let draft:Draft|undefined
function discardDraft(){draft=undefined}
if(typeof window!=="undefined"){
  window.addEventListener("pagehide",discardDraft)
  accountChanges.addEventListener("change",discardDraft)
}
export function lastTestAddress(){return draft?.address??""}

export function useTokenModels(initialAlias:string,address:string,protocol:Protocol){
  const password=useRef<HTMLInputElement>(null)
  const timer=useRef<number|undefined>(undefined)
  const request=useRef<AbortController|null>(null)
  const [list,setList]=useState(empty)
  const [revision,setRevision]=useState(0)
  const stop=useCallback(()=>{
    window.clearTimeout(timer.current)
    request.current?.abort()
    request.current=null
  },[])
  const reset=useCallback(()=>{
    stop()
    setList(empty)
    setRevision(n=>n+1)
  },[stop])
  const clear=useCallback(()=>{
    discardDraft()
    if(password.current)password.current.value=""
    reset()
  },[reset])
  const latest=useRef({address,protocol,list})
  useLayoutEffect(()=>{latest.current={address,protocol,list}})
  useLayoutEffect(()=>{
    const field=password.current!
    const {address,protocol}=latest.current
    if(draft&&draft.protocol===protocol&&baseAddress(address,protocol)&&
      baseAddress(draft.address,protocol)===baseAddress(address,protocol)){
      field.value=draft.key
      setList(draft.list)
      setRevision(n=>n+1)
      discardDraft()
    }
    window.addEventListener("pagehide",clear)
    accountChanges.addEventListener("change",clear)
    return ()=>{
      stop()
      window.removeEventListener("pagehide",clear)
      accountChanges.removeEventListener("change",clear)
      const {list,...form}=latest.current
      if(field.value&&baseAddress(form.address,form.protocol)){
        draft={...form,key:field.value,list:list.status==="loading"?empty:list}
      }
      field.value=""
    }
  },[stop,clear])

  function read(address:string,protocol:Protocol,delay=0){
    stop()
    setRevision(n=>n+1)
    if(!baseAddress(address,protocol)||!password.current?.value.trim()){
      setList(empty)
      return
    }
    const preferred=list.alias.trim()||initialAlias
    setList({...empty,status:"loading"})
    const controller=request.current=new AbortController()
    // Read the input only at dispatch time. Timers and React state never retain the key.
    timer.current=window.setTimeout(async()=>{
      if(controller.signal.aborted||!password.current?.value.trim())return
      try{
        const {models,protocols={}}=await post<{models:string[],protocols?:Record<string,Protocol[]>}>("verification/models",{
          address,protocol,token:password.current.value.trim()
        },controller.signal)
        if(controller.signal.aborted)return
        if(models.length){
          const alias=models.includes(preferred)?preferred:models[0]
          setList({ids:models,alias,status:"ready",notice:"",protocols})
        }else{
          setList({...empty,status:"manual",notice:tr("接口返回的型号列表为空。你仍可以手动填写模型 ID。")})
        }
      }catch(error){
        if(!controller.signal.aborted)setList({...empty,status:"manual",notice:messageFor(error)})
      }finally{
        if(request.current===controller)request.current=null
      }
    },delay)
  }
  function toggle(){
    stop()
    setRevision(n=>n+1)
    setList(current=>current.status==="manual"
      ?current.ids.length?{...current,status:"ready",alias:current.ids.includes(current.alias)?current.alias:current.ids[0],notice:""}:empty
      :{...current,status:"manual",notice:""})
  }
  return {...list,revision,password,read,reset,clear,toggle,
    choose:(alias:string)=>setList(current=>({...current,alias}))}
}
