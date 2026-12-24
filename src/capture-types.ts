import type {Protocol} from "./data.ts"

export type CaptureInput={
  revision:number,address:string,token:string,protocol:Protocol,model:string,id:string,label:string,aliases:string[],
  train?:number,holdout?:number,concurrency?:number,timeoutSeconds?:number,authorized:true
}
export type CaptureGroup={group:number,topModel:string,weight:number,passed:boolean}
export type CapturedReference={
  id:string,label:string,aliases:string[],model:string,protocol:Protocol,
  samples:number,numbers:number,capturedAt:number
}
export type CaptureJob={
  jobId:string,revision:number,id:string,label:string,aliases:string[],model:string,protocol:Protocol,
  status:"running"|"validating"|"ready"|"cancelled"|"failed"|"published",
  train:number,holdout:number,trainUsable:number,holdoutUsable:number,completed:number,total:number,
  groups:CaptureGroup[],startedAt:number,finishedAt?:number,error?:string
}
export type CaptureState={activeId:string,revision:number,items:CapturedReference[],job?:CaptureJob}

export const captureMessages={
  conflict:"请求型号、参考 ID 或别名与现有参考冲突。",
  capacity:"参考库已满，请先移除旧的自采参考。",
  pending:"已有采集任务，请先完成发布或取消。",
  missing:"采集任务不存在或已过期，请重新采集。",
  unavailable:"采集任务尚未通过验证。",
  protected:"仅可移除当前版本中的自采参考。",
  invalid:"请核对采集参数和接口授权。",
  training:"有效训练样本不足 30 份，未发布参考。",
  holdout:"独立验证样本不完整，未发布参考。",
  mismatch:"部分验证组的首选型号不符，未发布参考。",
  response:"采集接口未返回有效结果，请核对地址、型号和协议。",
  auth:"接口鉴权失败，请检查令牌权限",
  limited:"上游限流或额度不足，请稍后重试",
  timeout:"采集超时，请稍后重试。",
  changed:"参考库配置已更新，请刷新后重试",
  syncConflict:"上游参考与自采参考冲突，已保留当前版本。请先核对重复型号。",
  failure:"采集失败，请检查配置后重试。"
} as const
