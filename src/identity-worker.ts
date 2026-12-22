import {loadIdentityReference} from "./identity-engine.ts"
import type {NumberSample} from "./identity-samples.ts"

async function initialize(){
  const response=await fetch("/api/v1/verification/identity-reference",
    {credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(60000)})
  if(!response.ok)throw Error("Detector unavailable")
  const bytes=await response.arrayBuffer()
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))
  if([...digest].map(n=>n.toString(16).padStart(2,"0")).join("")!==response.headers.get("X-Reference-SHA256"))throw Error("Detector checksum")
  const {index,analyze}=loadIdentityReference(new Uint8Array(bytes))
  self.onmessage=({data}:{data:{id:number,samples:NumberSample[]}})=>{
    try{self.postMessage({id:data.id,rank:analyze(data.samples)})}
    catch{self.postMessage({id:data.id,error:true})}
  }
  self.postMessage({ready:true,index})
}
void initialize().catch(()=>self.postMessage({error:true}))
