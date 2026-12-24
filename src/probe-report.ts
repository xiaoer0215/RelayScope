export type ProbeSource="merchant"|"operator"|"supplier"|"collector"
type PublicReport={id:string,testedAt:number,sameRun:boolean}
export type RelatedProbeReport={source?:ProbeSource,identity?:PublicReport,quick?:PublicReport}
