import type {GroupRecord} from "./contracts.ts"
import type {Access,Enterprise,OwnProfile,ProfileCard,ReviewAction,ReviewReply} from "./access.ts"
export type Member={id:string,handle:string,joinedAt:number,points:number,credit:number,signed:boolean}
export type BusinessProfile={enabled:boolean,mainDomain:string|null,businessName:string|null,openedAt:number|null}
export type Message={id:string,kind:"announcement"|"direct",title:string,body:string,createdAt:number,read:boolean,section?:string|null,href?:string|null}
export type MessageSummary={unread:Record<string,number>,total:number}
export type Entry={entryId:string,event:string,points:number,credit:number,createdAt:number}
export type Order={id:string,cents:number,stage:"pending"|"paid"|"cancelled",channel:string,createdAt:number,paidAt:number|null}
export type Review={id:string,service:string,author:string,stars:number,body:string,stage:"approved"|"rejected",updatedAt:number,card?:ProfileCard,images?:string[],replies?:ReviewReply[],action?:ReviewAction,conflict?:"peer"|"owner"}
export type AppealStage="open"|"upheld"|"dismissed"|"closed"
export const appealLabels:Record<AppealStage,string>={open:"复核中",upheld:"申诉成立，已调整计分",dismissed:"维持原计分",closed:"已关闭"}
export type Appeal={id:string,review:string,service:string,version:number,stage:AppealStage,decision:string,createdAt:number,updatedAt:number}
export type AppealDetail=Appeal&{author:string,merchant:string,body:string,stars:number,issue:string,handling:string,usageLog:string,conflict?:Review["conflict"]|null,events:{actor:string,stage:AppealStage,time:number}[]}
export type Claim={id:string,service:string,applicant:string,domain:string,stage:"proof"|"pending"|"approved"|"rejected"|"revoked",proof?:string,createdAt:number,verifiedAt:number|null,note:string}
export type Offer={
  id:string,service:string,kind:"voucher"|"trial"|"credit",title:string,details:string,total:number,remaining:number,
  stage:"pending"|"approved"|"rejected"|"revoked",createdAt:number,group?:string,model?:string,amount?:number,
  delivery?:"voucher",calls?:number,callsLeft?:number,expiresAt?:number,note?:string,used?:boolean,
  claimPolicy?:"once"|"monthly",claimable?:boolean,claimId?:string,claimedAt?:number
}
export type Listing={id:string,service:string|null,name:string,domain:string,stage:"pending"|"approved"|"rejected",note:string,createdAt:number}
export type SavedProvider={service:string,domain:string,savedAt:number}
export type AccountData={profile?:OwnProfile,enterprise?:Enterprise,member:Member|null,business:BusinessProfile,favorites:SavedProvider[],messages:Message[],messageSummary?:MessageSummary,ledger:Entry[],orders:Order[],listings:Listing[],reviews:Review[],claims:Claim[],offers:Offer[],owned:string[],usage:Offer[],mode:"demo"|"live",payments:boolean}
export type Moderation={members:(Omit<Member,"signed">&{enabled:boolean,publicId?:string,nickname?:string,access?:Access})[],claims:Claim[],reviews:Review[],offers:Offer[],orders:(Order&{handle:string})[]}
export type Traffic={from:string,to:string,visitors:number,details:number,outbound:number,heat:number,days:{day:string,visitors:number,details:number,outbound:number}[],services:{service:string,details:number,outbound:number,heat:number}[]}
export type Engagement={dishonest?:boolean,heat:number,details:number,outbound:number,rating:number|null,reviews:number}
export type DirectoryStats=Record<string,Engagement>
export type SiteNotice={text:string,publishedAt?:number}
export type DeclaredModels={name:string,aliases:string[]}
export type ModelReadStatus="available"|"disabled"|"denied"|"unavailable"|"empty"|"oversized"
export type Detection={
  publicModelIds?:string[],
  name:string,domain:string,summary:string,platform:"New API"|"Sub2API"|"未识别",access:string,logoId?:string,
  rechargeRatio?:number,paymentMethods?:import("./commerce.ts").Commerce["methods"],checkedAt?:number,
  groups:GroupRecord[],unmatched:string[],info:string[],announcements?:string[],announcementTimes?:(number|null)[],
  previewId?:string,accountRead?:{
    at:number,groups:number,rates:number,modelSource?:ModelReadStatus,
    sources?:{plaza:ModelReadStatus,channels?:ModelReadStatus},
    unlinked?:{name:string,ratio:number|null,models:string[],protocol?:GroupRecord["protocol"],reason?:"models-unavailable"|"models-unmatched"|"protocol-unavailable"}[]
  }
}
export type VerifiedSubmission={id:string,info:Detection}
export const emptyEngagement:Engagement={heat:0,details:0,outbound:0,rating:null,reviews:0}
export const money=(v:number)=>"¥"+(v/100).toFixed(2)
export const stageNames={pending:"待审核",approved:"已通过",rejected:"未通过",revoked:"已撤销",proof:"待验证",paid:"已到账",cancelled:"已取消"}
export const offerTypes={voucher:"额度卡密",trial:"在线试用",credit:"额度卡密"}
