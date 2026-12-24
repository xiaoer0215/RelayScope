import type {Status} from "./health.ts"
import {slotMs,utcDay} from "./sample-series.ts"

export type WebsiteRun={first:number,last:number,status:Status}

// Both public access and owner notifications use the same failure evidence.
// A missing hour is not a failure. Never join two runs across a long sampling gap.
export function websiteAccess(runs:Iterable<WebsiteRun>,now:number):"open"|"paused"|"stopped"{
  let latest:number|undefined,previous=now
  let paused=false
  for(const {first,last,status} of runs){
    const maxGap=latest===undefined?3600000+slotMs:utcDay/2
    if(status!=="down"||previous-last>maxGap)break
    latest??=last
    if(latest-first>7*utcDay)return "stopped"
    if(latest-first>=utcDay)paused=true
    previous=first
  }
  return paused?"paused":"open"
}
