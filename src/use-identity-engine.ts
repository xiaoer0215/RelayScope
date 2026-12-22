import {useEffect,useRef,useState} from "react"
import type {IdentityIndex} from "./identity-engine"
import type {ModelRanking,NumberSample} from "./identity-samples"

declare const IDENTITY_WORKER_VERSION:string
export function useIdentityEngine(){
  const [revision,reload]=useState(0)
  const [status,change]=useState<"loading"|"ready"|"working"|"failed">("loading")
  const [index,setIndex]=useState<IdentityIndex>({engine:"chanshui",commit:"",source:"",label:"",minimum:80,models:[]})
  const [rank,setRank]=useState<ModelRanking>()
  const id=useRef(0)
  const worker=useRef<Worker|null>(null)
  useEffect(()=>{
    change("loading")
    let engine:Worker
    try{engine=new Worker("/assets/identity-worker.js?v="+IDENTITY_WORKER_VERSION)}
    catch{change("failed");return}
    worker.current=engine
    const fail=()=>{
      if(worker.current!==engine)return
      engine.terminate()
      worker.current=null
      change("failed")
    }
    engine.onerror=engine.onmessageerror=fail
    engine.onmessage=({data})=>{
      if(worker.current!==engine)return
      if(data.ready){setIndex(data.index);setRank(undefined);change("ready");return}
      if(data.id!=null&&data.id!==id.current)return
      if(!data.rank||data.error){fail();return}
      setRank(data.rank);change("ready")
    }
    return ()=>{worker.current=null;engine.terminate()}
  },[revision])
  return {status,rank,index,retry:()=>reload(n=>n+1),clear:()=>{
    id.current++
    setRank(undefined)
    if(status==="working")change("ready")
  },run:(samples:NumberSample[])=>{
    if(status!=="ready"||!worker.current)return
    change("working")
    setRank(undefined)
    worker.current.postMessage({id:++id.current,samples})
  }}
}
