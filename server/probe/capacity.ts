// Chanshui v0.1.160 distinguishes exhausted accounts from bad parameters.
// Only inspect explicit error fields, never assistant text or request echoes.
const unavailable=/\b(?:no available (?:accounts?|channels?|upstreams?|providers?|nodes?)|rate[ _-]?limit(?:ed|ing| exceeded|_exceeded)?|(?:gateway[ _-])?concurrency[ _-]limit(?:[ _-]exceeded)?|too many requests|insufficient_quota|quota exceeded|resource_exhausted|server is busy|overloaded(?:_error)?)\b|无可用(?:账号|渠道|上游|节点)|暂无可用(?:账号|渠道|上游|节点)|限流|请求过于频繁|并发(?:数)?(?:超限|已满)|额度不足|配额不足/i
export function capacityError(error:unknown){
  const value=error as {message?:unknown,code?:unknown,type?:unknown,status?:unknown}
  const fields=typeof error==="string"?[error]:[value?.message,value?.code,value?.type,value?.status]
  return fields.some(field=>typeof field==="string"&&unavailable.test(field.slice(0,4096)))
}

// A temporary rate limit must never permanently close an owner's offer.
export function quotaExhausted(error:unknown){
  const value=error as {message?:unknown,code?:unknown,type?:unknown,status?:unknown}
  const fields=typeof error==="string"?[error]:[value?.message,value?.code,value?.type,value?.status]
  return fields.some(field=>typeof field==="string"&&/\b(?:insufficient_quota|insufficient_balance|billing_hard_limit_reached|credit_balance_too_low|balance (?:is )?(?:insufficient|exhausted)|(?:credit|account) balance (?:is )?too low|out of credits)\b|余额不足|账户欠费|额度(?:已)?耗尽|额度不足/i.test(field.slice(0,4096)))
}
