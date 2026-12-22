import type {ModelPrice} from "./commerce.ts"

export type PriceSource={enabled:boolean,repository:string,ref:string,path:string,revision:number}
export type RepositoryQuote={alias:string,input:number,output:number,sourceUrl:string,asOf:string,releasedOn?:string}
export type RepositoryModel={alias:string,brand:string,input:number,output:number,sourceUrl:string,releasedOn?:string}
export type PriceDifference={model:string,name:string,revision:number,current?:ModelPrice,quote:RepositoryQuote,dateOnly?:boolean}
export type PricePreview={changes:PriceDifference[],unmatched:number,protected:number,unchanged:number,digest:string,readAt?:number}
export type ReleaseCheck={current:string,latest:string,newer:boolean,url:string}
export type PriceRollback={available:boolean,batchId?:string,createdAt?:number,count:number}
