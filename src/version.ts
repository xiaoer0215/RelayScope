export const appVersion="0.0.22"
export const applicationRepository="xiaoer0215/RelayScope"
export type ApplicationRelease={version:string,commit:string,publishedAt:number,newer:boolean}
export type UpdateStatus={
  state:"local-preview"|"offline"|"idle"|"running"|"succeeded"|"rolled-back"|"failed"
  version?:string,commit?:string,updatedAt?:number
}
