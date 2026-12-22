import type {Executor} from "../database.ts"
import type {CheckResult} from "../../src/verification.ts"
import type {ReferenceLibrary} from "../../src/fingerprint-types.ts"
import {referenceSummary,targetStats} from "./statistics.ts"
import {activeBank,bankById} from "./repository.ts"

// Historical runs keep their own bank even if the active version has changed.
export async function reportWithStats(tx:Executor,report:CheckResult){
  const n=report.evidence.numeric
  if(!n?.claimedReferences.length||n.referenceNumbers!==undefined)return report
  const bank=await bankById(tx,n.bankId)
  if(!bank||bank.checksum!==n.checksum)return report
  return {...report,evidence:{...report.evidence,numeric:{...n,...targetStats(bank.numeric,n.claimedReferences)}}}
}

export async function referenceLibrary(tx:Executor):Promise<ReferenceLibrary>{
  const bank=await activeBank(tx)
  return {
    label:bank.label,source:bank.source,sourceCommit:bank.sourceCommit,
    references:bank.numeric.models.map(referenceSummary)
  }
}
