import type {Moderation,Review} from "../community.ts"

export type MemberRow=Moderation["members"][number]&{
  self:boolean,sites?:number,reviews?:number,checks?:number
}
export type MemberReview=Pick<Review,"id"|"service"|"stars"|"body"|"stage"|"updatedAt">
export type MemberCheck={id:string,service:string|null,model:string,testedAt:number,score:number|null,published:boolean}
export type MemberPage<T>={page:number,pages:number,size:number,total:number,rows:T[]}
