export const heatSources=["visit","ratings","personal","probe_score","grants","monthly","revoke","freeze","restore","settlement"] as const
export type HeatSource=typeof heatSources[number]
export type HeatEntry={
  day:string
  effectiveDay:string
  source:HeatSource
  at:number|null
  amount:number
  credited:number
}
export type HeatLog={
  service:string
  domain:string
  from:string
  to:string
  heat:number
  frozen:boolean
  rawVisitHeat:number
  credited:number
  page:number
  pages:number
  size:number
  total:number
  rows:HeatEntry[]
}
