import {createHash} from "node:crypto"
import type {Protocol} from "../src/data.ts"
export {modelLookup} from "../src/model-lookup.ts"
import type {DeclaredModels} from "../src/community.ts"

// The route key is independent of the presentation suffix and upstream order.
export function discoveredGroupId(label:string,protocol:Protocol){
  return "grp-"+createHash("sha256").update(label+"/"+protocol).digest("hex").slice(0,12)
}

// Only the public directory retains the protocol detail. A site's account
// preview and a legacy list of aliases alone cannot prove a callable route.
export type PublicDeclaration=DeclaredModels&{protocols?:Partial<Record<Protocol,string[]>>}
