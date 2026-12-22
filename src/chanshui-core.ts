// Synchronous, in-memory bridge to the pinned offline Chanshui Go packages.
// Workers use the same module as the API. It has no imports for network access,
// host files, environment variables or process arguments.
export type Question={ID:string,Title:string,Prompt:string,Answer:string,LimitSec:number,MaxScore:number,Tags:string[]}
export type Grade={ID:string,Max:number,Earned:number,Half:boolean,Tags:string[]|null}
export type TokenObservation={probe:string,tokens:number}
export type TokenStep={
  Next:string[]|null,Claim:{expected:string[]|null,status:"consistent"|"inconsistent"|"uncertain",probability:number}|null,
  Top:{id:string,series?:string,matched:number,compared:number},Kind:string,Confidence:number,Unknown:number
}
export const iqInstruction="禁止使用任何工具。如题面包含简单编码（URL、十六进制 ASCII 或 Base64），请直接心算解码理解后再作答；可简要写出解码与推导，回答最后单独一行：最终答案: <短结论>。"
type ModuleExports={memory:WebAssembly.Memory,_initialize:()=>void,input:()=>number,run:(length:number)=>number,output:()=>number}
export function openChanshui(module:WebAssembly.Module){
  let api:ModuleExports
  const view=()=>new DataView(api.memory.buffer)
  const empty=()=>0
  const sizes=(count:number,size:number)=>{
    const mem=view()
    mem.setUint32(count,0,true)
    mem.setUint32(size,0,true)
    return 0
  }
  const unavailable=()=>8 // WASI EBADF. No preopened files or output streams.
  const wasi={
    args_sizes_get:sizes,environ_sizes_get:sizes,args_get:empty,environ_get:empty,sched_yield:empty,
    fd_close:unavailable,fd_write:unavailable,fd_fdstat_get:unavailable,fd_fdstat_set_flags:unavailable,
    fd_prestat_get:unavailable,fd_prestat_dir_name:unavailable,poll_oneoff:()=>52,
    proc_exit(){throw Error("Chanshui runtime stopped")},
    clock_time_get(clock:number,_precision:bigint,ptr:number){
      const ms=clock===0?Date.now():performance.now()
      view().setBigUint64(ptr,BigInt(Math.floor(ms*1e6)),true)
      return 0
    },
    random_get(ptr:number,size:number){
      for(let i=0;i<size;i+=65536)crypto.getRandomValues(new Uint8Array(api.memory.buffer,ptr+i,Math.min(size-i,65536)))
      return 0
    }
  }
  api=new WebAssembly.Instance(module,{wasi_snapshot_preview1:wasi}).exports as unknown as ModuleExports
  api._initialize()
  const encoder=new TextEncoder(),decoder=new TextDecoder()
  function call<T>(query:object):T{
    const bytes=encoder.encode(JSON.stringify(query))
    if(bytes.length>262144)throw Error("Chanshui input too large")
    const ptr=api.input()
    new Uint8Array(api.memory.buffer,ptr,bytes.length).set(bytes)
    const length=api.run(bytes.length)
    if(!length||length>262144)throw Error("Chanshui computation failed")
    const address=api.output()
    const value=JSON.parse(decoder.decode(new Uint8Array(api.memory.buffer,address,length)))
    if(value==null)throw Error("Invalid Chanshui request")
    return value as T
  }
  return {
    paper:(seed:number)=>call<Question[]>({Op:"paper",Seed:seed}),
    judge:(question:Question,text:string)=>call<Grade>({Op:"judge",Question:question,Text:text.slice(-32000)}),
    score:(grades:Grade[])=>call<number>({Op:"score",Grades:grades}),
    tokenize:(model:string,observations:TokenObservation[],maximum:number)=>
      call<TokenStep>({Op:"tokenizer",Model:model,Observations:observations,Maximum:maximum})
  }
}
export type Chanshui=ReturnType<typeof openChanshui>
