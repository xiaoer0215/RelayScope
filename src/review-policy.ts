export const reviewContentMessage="请描述具体使用体验，不能只填数字、符号或重复内容。"
export const replyContentMessage="请填写有意义的回复，不能只填数字、符号或重复内容。"

// Check a normalized copy only. Preserve the wording, model IDs and HTTP codes in the review.
export function hasReviewContent(body:string,kind:"review"|"reply"="review"){
  const compact=body.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"")
  const letters=compact.replace(/\p{N}/gu,"")
  if(!letters)return false
  if(kind==="review"&&(new Set(letters).size<3||Array.from(compact).length<4))return false
  if(/^(?:\d+|[零〇一二三四五六七八九十百千万亿]+)$/u.test(compact))return false
  if(/^(.+?)\1+$/u.test(compact)||/^(.+?)\1+$/u.test(letters))return false
  if(/^(?:test|testing|asdf|qwerty|abcd|测试评价|随便写写|默认好评)$/u.test(letters))return false
  return true
}
