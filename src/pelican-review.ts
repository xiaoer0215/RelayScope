export const reviewLabels={wheels:"完整双轮",pedals:"蹼足与踏板",profile:"侧视一致性",bill:"长喙与喉囊"} as const
export type ReviewKey=keyof typeof reviewLabels
export type DrawingReview=Partial<Record<ReviewKey,{pass:boolean,basis:string}>>
export const measurementLabels={wheels:"双轮位置与边界",pedals:"双足跟随与踏板相位",profile:"鸟车同步翻转",bill:"长喙与喉囊比例",motion:"循环动作"} as const
export type DrawingCheck=keyof typeof measurementLabels
export const actionLabels={sprint:"俯身蹬踏",wheelie:"翘头时后轮贴地",drift:"漂移时后轮火花",flip:"腾空后翻一周",landing:"落地并回到骑行姿态"} as const
export type RideAction=keyof typeof actionLabels
export type RideState="pass"|"fail"|"unknown"
export type DrawingAssessment={
  version:1|2|3
  verdict:"clear"|"suspect"|"unknown"
  samples:number
  checks:Record<DrawingCheck,RideState>
  actions?:Record<RideAction,RideState>
}
export const rideVerdicts={clear:"未见明显降智迹象",suspect:"疑似降智",unknown:"暂无法判断"} as const
