// A few punctuation marks are valid. Suppress only obvious replacement runs in
// public copies. Operators and the encoding diagnostic still see the stored text.
export function publicProfileText(text:string){
  if(!/[?\uFFFD]{3}/u.test(text))return text
  const marks=text.match(/[?\uFFFD]/gu)?.length??0
  const length=text.trim().length
  return marks===length||marks>=4&&marks*3>=length?"":text
}
