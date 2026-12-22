import {openChanshui} from "./chanshui-core.ts"
import manifest from "../server/data/chanshui.json" with {type:"json"}

async function initialize(){
  const response=await fetch("/assets/chanshui.wasm?v="+manifest.sha256.slice(0,16),
    {credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(60000)})
  if(!response.ok)throw Error("Detector unavailable")
  const bytes=await response.arrayBuffer()
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))
  if([...digest].map(n=>n.toString(16).padStart(2,"0")).join("")!==manifest.sha256)throw Error("Detector checksum")
  const core=openChanshui(await WebAssembly.compile(bytes))
  const paper=core.paper(crypto.getRandomValues(new Uint32Array(1))[0])
  self.onmessage=({data}:{data:{answers:string[]}})=>{
    try{
      if(!Array.isArray(data.answers)||data.answers.length!==paper.length||data.answers.some(a=>typeof a!=="string"||!a.trim()||a.length>32000))throw Error("Invalid answers")
      const grades=paper.map((q,i)=>core.judge(q,data.answers[i]))
      self.postMessage({result:{score:core.score(grades),grades:grades.map((g,i)=>({
        max:g.Max,earned:g.Earned,half:g.Half,answer:paper[i].Answer
      }))}})
    }catch{self.postMessage({error:true})}
  }
  self.postMessage({questions:paper.map(q=>({id:q.ID,title:q.Title,max:q.MaxScore,prompt:q.Prompt}))})
}
void initialize().catch(()=>self.postMessage({error:true}))
