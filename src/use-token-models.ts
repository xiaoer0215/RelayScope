import {useCallback,useLayoutEffect,useRef,useState} from "react"
import {accountChanges,post,RequestError} from "./api"
import {modelListError} from "./model-list-error"
import {baseAddress,inferProtocol} from "./endpoint"
import {selectTokenModel} from "./verification-plan"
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
export function useTokenModels(initialAlias:string,address:string,protocol:Protocol,restoreAddress?:(address:string)=>void){
  const password=useRef<HTMLInputElement>(null)
  const timer=useRef<number|undefined>(undefined)
  const request=useRef<AbortController|null>(null)
  const [list,setList]=useState(empty)
  // A dismissed diagnostic must not reopen when a draft is restored or the model ID changes.
  const [failure,showFailure]=useState<{status:number|null}>()
  const [revision,setRevision]=useState(0)
  const stop=useCallback(()=>{
    window.clearTimeout(timer.current)
    request.current?.abort()
    request.current=null
  },[])
  const reset=useCallback(()=>{
    stop()
    showFailure(undefined)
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
    // The previous form writes its draft on unmount, after the next form's
    // first render. Resolve an unbound address here so target switches work.
    let {address,protocol}=latest.current
    if(draft&&!address&&restoreAddress){
      address=draft.address
      protocol=inferProtocol(address)
      restoreAddress(address)
    }
    if(draft&&draft.protocol===protocol&&baseAddress(address,protocol)&&
      baseAddress(draft.address,protocol)===baseAddress(address,protocol)){
      field.value=draft.key
      const restored=draft.list
      if(initialAlias&&restored.ids.length){
        setList({...restored,status:"ready",alias:selectTokenModel(restored.ids,initialAlias),notice:""})
      }else{
        setList(initialAlias&&restored.status==="manual"?{...restored,alias:initialAlias}:restored)
      }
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
  },[stop,clear,initialAlias,restoreAddress])

  function read(address:string,protocol:Protocol,delay=0){
    stop()
    showFailure(undefined)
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
          const alias=selectTokenModel(models,preferred)
          setList({ids:models,alias,status:"ready",notice:"",protocols})
        }else{
          setList({...empty,status:"manual",alias:preferred,notice:tr("接口返回的型号列表为空。你仍可以手动填写模型 ID。")})
        }
      }catch(error){
        if(controller.signal.aborted)return
        const notice=modelListError(error)
        if(error instanceof RequestError&&error.upstreamStatus!==undefined){
          showFailure({status:error.upstreamStatus})
        }
        setList({...empty,status:"manual",alias:preferred,notice})
      }finally{
        if(request.current===controller)request.current=null
      }
    },delay)
  }
  function toggle(){
    stop()
    setRevision(n=>n+1)
    setList(current=>current.status==="manual"
      ?current.ids.length?{...current,status:"ready",alias:selectTokenModel(current.ids,current.alias.trim()||initialAlias),notice:""}:empty
      :{...current,status:"manual",alias:current.alias||initialAlias,notice:""})
  }
  return {...list,revision,password,read,reset,clear,toggle,failure,dismissFailure:()=>showFailure(undefined),
    choose:(alias:string)=>setList(current=>({...current,alias}))}
}
