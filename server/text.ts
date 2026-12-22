import {z} from "zod"
import {AppError} from "./validation.ts"

export function visibleText(limit:number){return z.string().trim().max(limit).refine(v=>/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(v),"请填写实际内容")}
export function safeContent(value:string,publicText=false){
  if(/(?:\bsk-[\w-]{8,}|\bAIza[\w-]{20,}|\bBearer\s+[^\s*[]{6,}|(?:api[_ -]?key|令牌|password|密码|access_token|cookie)["']?\s*[:=：]\s*["']?[a-z0-9._~+-]{4,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<!\d)1[3-9]\d{9}(?!\d))/i.test(value))
    throw new AppError(400,"请先去除密钥、密码、手机号和邮箱等敏感信息")
  if(publicText&&/https?:\/\//i.test(value))throw new AppError(400,"公开内容请移除外部链接")
}
