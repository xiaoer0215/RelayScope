export type Driver="sqlite"|"mysql"
export type Mode="live"|"demo"
export type InstallStatus={
  driver:Driver
  available:Driver[]
  redis:boolean
  defaultMode:Mode
  requiresHttps:boolean
  csrf:string
}
export type DatabaseCheck={ticket:string,driver:Driver,redis:boolean,mode?:Mode}
type Owner={ticket:string,login:string,password:string,mode:Mode}

export class InstallError extends Error{
  readonly status:number
  readonly code?:string
  constructor(message:string,status:number,code?:string){
    super(message)
    this.status=status
    this.code=code
  }
  get recheck(){
    return this.status===403&&(this.code==="INSTALL_SESSION_INVALID"||this.code==="INSTALL_CHECK_EXPIRED")
  }
}

export function installClient(origin:string,send:typeof fetch=fetch){
  const endpoint=new URL("/api/v1/install",origin)
  const unavailable="安装服务暂时不可用，请稍后重试。"
  async function request<T>(path:""|"/database"|"/finish",options:{csrf?:string,data?:unknown,signal?:AbortSignal}={}):Promise<T>{
    const response=await send(endpoint.href+path,{
      method:path?"POST":"GET",
      credentials:"same-origin",
      cache:"no-store",
      redirect:"error",
      referrerPolicy:"no-referrer",
      signal:options.signal,
      ...(path?{
        headers:{"Content-Type":"application/json","csrf-token":options.csrf??""},
        body:JSON.stringify(options.data)
      }:{})
    })
    if(response.status===404)throw new InstallError("",404)
    const result=await response.json().catch(()=>undefined)
    if(!response.ok||!result)
      throw new InstallError(typeof result?.error==="string"?result.error:unavailable,response.status,result?.code)
    return result as T
  }
  async function status(signal?:AbortSignal){
    const current=await request<InstallStatus>("",{signal})
    if(current.requiresHttps&&endpoint.protocol!=="https:")
      throw new InstallError("请使用部署配置的 HTTPS 地址打开安装向导，并确认反向代理正确传递原始主机和协议。",403)
    if(!current.csrf||!current.available?.includes(current.driver))throw new InstallError(unavailable,503)
    return current
  }
  async function check(current:InstallStatus,driver:Driver,refresh:(session:InstallStatus)=>void){
    const submit=(session:InstallStatus)=>request<DatabaseCheck>("/database",{csrf:session.csrf,data:{driver}})
    try{return await submit(current)}
    catch(error){
      // Only this explicit pre-handler rejection guarantees no check was run.
      if(!(error instanceof InstallError&&error.status===403&&error.code==="INSTALL_SESSION_INVALID"))throw error
      const session=await status(AbortSignal.timeout(15000))
      refresh(session)
      return submit(session)
    }
  }
  // Never replay an initialization request, including after a lost response.
  function finish(current:InstallStatus,data:Owner){
    return request<{ok:true}>("/finish",{csrf:current.csrf,data})
  }
  return {status,check,finish}
}
