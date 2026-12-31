import type {Moderation,Detection} from "./community.ts"
import type {Model,Provider,Group} from "./data.ts"
import type {PlatformConfig} from "./config.ts"
import type {Sample} from "./health.ts"
import type {CheckBrief,Suite} from "./verification.ts"
import type {ScheduledPreset} from "./verification-plan.ts"

export type GroupRecord=Omit<Group,"models">&{modelIds:string[],autoAddModels?:boolean,catalogAutoGroup?:boolean}
export type SuggestedGroup=Pick<GroupRecord,"name"|"protocol"|"ratio"|"modelIds"|"autoAddModels">
export type ServiceRecord=Omit<Provider,"models"|"groups"|"protocols">&{
  groups:GroupRecord[],active:boolean,revision:number
}
// The directory summary uses model indexes into the catalog-level `models`
// array. Keeping the references numeric avoids repeating long model IDs for
// every provider while leaving the full service endpoint unchanged.
// Custom use text remains searchable. The detail endpoint supplies limits.
export type SummaryGroupRecord=Pick<GroupRecord,"id"|"name"|"protocol"|"ratio"|"planId">&{modelRefs:number[],use?:string}
export type SummaryListingDetails=Omit<NonNullable<Provider["listing"]>,"modelIds">&{modelRefs:number[]}
export type ServiceSummary=Omit<ServiceRecord,"intro"|"notice"|"contacts"|"announcements"|"groups"|"listing">&{
  groups:SummaryGroupRecord[],listing?:SummaryListingDetails
}
export type WebReading=Sample&{checkedAt?:number}
export type Measurement={line:string,service:string,group:string,model:string,sample:Sample,spans?:number[],schedule?:number[]}
export type PublicIndex={
  revision:number,mode:"live"|"demo",settings:PlatformConfig,services:ServiceRecord[],models:Model[],end:number,
  measurements:Measurement[],checks:CheckBrief[],currentWeb?:Record<string,WebReading>
}
export type PublicMeasurements=Pick<PublicIndex,"revision"|"end"|"measurements"|"currentWeb">
export type PublicSummaryIndex=Omit<PublicIndex,"services">&{services:ServiceSummary[]}
// The compact wire format shares identical route labels and ordered model
// sets across sites. Keep the multiplier and plan link local to each site.
export type RouteLabel=[id:string,name:string,protocol:Group["protocol"],use?:string]
export type RouteRef=[label:number,modelSet:number,ratio:number|null,planId?:string]
export type CompactService=Omit<ServiceSummary,"groups"|"listing">&{
  routes:RouteRef[],listing?:SummaryListingDetails|Pick<SummaryListingDetails,"website">
}
export type CompactCatalog=Omit<PublicSummaryIndex,"services">&{
  services:CompactService[],routeLabels:RouteLabel[],modelSets:number[][]
}
export type Submission={
  suggestedGroups?:SuggestedGroup[],
  id:string,name:string,domain:string,summary:string,group:string,ratio:number|null,detected?:Detection,submittedBy?:string,
  contacts?:Provider["contacts"],commerce?:Provider["commerce"],hasDedicated?:boolean,hasDedicatedToken?:boolean,tokenGroup?:string,applicantRole?:"owner"|"user",contactEmail?:string,message?:string,
  protocol:GroupRecord["protocol"],modelIds:string[],stage:"pending"|"approved"|"rejected",note:string,createdAt:number
}
export type ActivityRecord={time:number,actor:string,operation:string,resource:string,summary:string}
export type ProbePolicy={hours:number,revision:number}
export type GrantPlans={plans:{preset:ScheduledPreset,total:number,allowed:boolean,reason?:string}[]}
export type GrantInfo={id:string,source?:"operator"|"merchant"|"supplier"|"legacy"|null,firstRun?:number|null,lastRun?:number|null,reportId?:string|null,reportPublished?:number|null,reportScore?:number|null,repeatSuite?:boolean,website?:string|null,service:string,group:string,model:string,line:string,createdAt:number,expiresAt:number,consentedAt:number|null,revokedAt:number|null,summary:string,nextRun:number|null,suiteEnabled:boolean,nextSuite:number|null,preset:ScheduledPreset,tokenRevision:number}
export type SessionStatus={loggedIn:boolean,login:string,memberId:string|null,initialized:boolean,needsCode:boolean,csrf:string,access?:import("./access.ts").Access}
export type ManagementIndex={
  actor?:string
  access:import("./access.ts").Access
  pending:Partial<Record<"companies"|"reviews"|"risk"|"support",number>>
  archive:{accounts:number,records:number,links:{service:string|null,application:string|null,state:string|null}[]}
  community:Moderation,suites:Suite[],grants:GrantInfo[],vaultEnabled:boolean,probeLine:string,policy:ProbePolicy,worker:boolean,operatorTargets:boolean,probeOrigins:string[],version:string,
  driver:"sqlite"|"mysql",mode:"demo"|"live",revision:number,models:Model[],settings:PlatformConfig,
  applications:Submission[],audit:ActivityRecord[],services:ServiceRecord[],checks:CheckBrief[],checkTotals:{all:number,private:number,public:number},sampleCount:number
}
