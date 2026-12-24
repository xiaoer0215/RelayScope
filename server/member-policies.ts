import {AppError} from "./validation.ts"

export function requirePolicyAcceptance(accepted:unknown){
  if(accepted!==true)throw new AppError(400,"请先阅读并同意用户协议和隐私政策。")
}
