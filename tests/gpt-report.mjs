import {randomUUID} from "node:crypto"
import {makeEvidence} from "../server/fixtures.ts"
import {evaluate} from "../src/verification.ts"

export const targetModel="gpt-6.3-astra",peerModel="gpt-6.2-astra"

export function gptReport(target=.8446308834161497,runnerUp=.14799059372147855,failed=false,cache={known:false,passed:false,requests:1}){
  const model={alias:targetModel,id:"gpt"}
  const candidates=[{id:targetModel,weight:target,claimed:true},{id:peerModel,weight:runnerUp,claimed:false}]
    .map(row=>({...row,label:row.id,family:"gpt",familyName:"OpenAI GPT",similarity:.914075,score:0}))
  const evidence={...makeEvidence(model,"openai","aligned",0),kind:"full",engine:"chanshui",preset:"deep",
    vision:{strict:true,recognized:true,score:100},toolCheck:{state:failed?"invalid":"passed",requests:2},
    cache,reference:[],control:[],trials:[],
    numeric:{method:"chanshui",bankId:"sample",bankLabel:"GPT 参考库",sourceCommit:"0123456789abcdef",
      referenceNumbers:100,minimumSamples:3,usedSamples:10,targetWeight:target,
      claimedReferences:[targetModel],replay:[],familyAgreement:true,winningFamily:"gpt",familyCovered:true,variantConflict:false,
      state:"match",topWeight:target,candidates,reason:"首选候选与目标型号一致。",samples:[]}}
  const details=evaluate(evidence,model,"openai")
  return {id:randomUUID(),kind:"full",origin:"user",custom:true,private:true,published:false,
    score:details.score,verdict:details.verdict,scoreKind:"channel",suite:details.version,ability:100,testedAt:Date.now()-1000,
    service:"自定义接口",group:"",model:model.id,line:"",modelAlias:targetModel,details,evidence}
}
