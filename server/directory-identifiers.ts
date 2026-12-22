import {createHash} from "node:crypto"
import type {Protocol,Model} from "../src/data.ts"
import type {DeclaredModels} from "../src/community.ts"

// The route key is independent of the presentation suffix and upstream order.
export function discoveredGroupId(label:string,protocol:Protocol){
  return "grp-"+createHash("sha256").update(label+"/"+protocol).digest("hex").slice(0,12)
}

// Only the public directory retains the protocol detail. A site's account
// preview and a legacy list of aliases alone cannot prove a callable route.
export type PublicDeclaration=DeclaredModels&{protocols?:Partial<Record<Protocol,string[]>>}

export function modelLookup(models:Model[],aliases:Map<string,string>){
  const identifiers=new Map<string,string>()
  const alternatives=new Map<string,string|undefined>()
  for(const model of models){
    identifiers.set(model.alias.toLowerCase(),model.id)
    if(model.brand!=="claude")continue
    const alias=model.alias.toLowerCase()
    const alternate=alias.replace(/(\d+)([.-])(\d+)$/,(_,major,separator,minor)=>major+(separator==="."?"-":".")+minor)
    if(alternate!==alias)alternatives.set(alternate,alternatives.has(alternate)?undefined:model.id)
  }
  for(const [alias,id] of aliases)identifiers.set(alias.toLowerCase(),id)
  for(const model of models)if(!identifiers.has(model.name.toLowerCase()))identifiers.set(model.name.toLowerCase(),model.id)
  return (raw:string)=>{
    const full=raw.toLowerCase(),bare=full.split("/").at(-1)!
    return identifiers.get(full)??identifiers.get(bare)??alternatives.get(full)??alternatives.get(bare)
  }
}
