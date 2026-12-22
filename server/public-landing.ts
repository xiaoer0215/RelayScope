import https from "node:https"
import {publicHost} from "./network.ts"

type Host=Awaited<ReturnType<typeof publicHost>>
type Landing={code:number|"timeout"|"network"|"interrupted",body?:Buffer,location?:string,latencyMs?:number}

// Only the public home page may follow a redirect. Account, proof and API requests
// never use this function. Re-resolve and pin the host on a www / apex change.
export function landingRedirect(origin:string,current:URL,location:string){
  if(!location||location.length>2048||/[\x00-\x20\\]/.test(location))return
  let url:URL
  try{url=new URL(location,current)}catch{return}
  if(url.protocol!=="https:"||url.port||url.username||url.password||url.pathname.startsWith("//"))return
  if(url.hostname!==origin&&url.hostname!==(origin.startsWith("www.")?origin.slice(4):"www."+origin))return
  url.hash=""
  return url
}

async function requestPage(host:Host,path:string,signal:AbortSignal,firstOnly:boolean,started:number){
  return new Promise<Landing>(resolve=>{
    let receivedHeaders=false
    const failed=(error?:NodeJS.ErrnoException)=>{
      const expired=signal.aborted||error?.code==="ETIMEDOUT"||error?.code==="ESOCKETTIMEDOUT"
      resolve({code:expired?"timeout":receivedHeaders?"interrupted":"network"})
    }
    const req=https.request({...host,path,method:"GET",signal,headers:{Host:host.servername,Accept:"text/html,application/xhtml+xml",
      "User-Agent":firstOnly?"RelayScope/1.0 Website availability":"RelayScope/1.0 Public directory"}},res=>{
      receivedHeaders=true
      if(!res.statusCode){failed();res.destroy();return}
      const code=res.statusCode
      res.on("error",failed)
      res.on("aborted",()=>failed())
      if(code<200||code>=300){
        resolve({code,location:res.headers?.location})
        res.destroy()
        return
      }
      let size=0
      const limit=firstOnly?65536:384000
      const parts:Buffer[]=[]
      res.on("data",(chunk:Buffer)=>{
        const bytes=chunk.subarray(0,limit-size)
        size+=bytes.length
        if(firstOnly&&bytes.toString("utf8").trim()){
          resolve({code,body:bytes,latencyMs:Math.max(1,Math.min(12000,Math.round(performance.now()-started)))})
          res.destroy()
          return
        }
        if(!firstOnly)parts.push(bytes)
        if(size>=limit){
          resolve({code,body:Buffer.concat(parts)})
          res.destroy()
        }
      })
      res.on("end",()=>resolve({code,body:Buffer.concat(parts)}))
    })
    req.on("error",failed)
    req.end()
  })
}

export async function publicLanding(original:Host,signal:AbortSignal,firstOnly=false){
  let host=original
  let url=new URL("https://"+original.servername+"/")
  const seen=new Set<string>()
  const started=performance.now()
  for(;;){
    signal.throwIfAborted()
    seen.add(url.href)
    let page=await requestPage(host,url.pathname+url.search,signal,firstOnly,started)
    // Only the public GET is safe to repeat. Keep the same deadline and count both attempts in latency.
    if(firstOnly&&page.code==="network"&&!signal.aborted)
      page=await requestPage(host,url.pathname+url.search,signal,true,started)
    const next=page.location&&[301,302,303,307,308].includes(Number(page.code))&&landingRedirect(original.servername,url,page.location)
    if(!next||seen.size>=4||seen.has(next.href))return {host,page}
    if(host.servername!==next.hostname)host=await publicHost(next.hostname,signal)
    url=next
  }
}
