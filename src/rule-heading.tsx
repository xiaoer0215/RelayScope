const numberedPrefix=/^(?:第\d+条|第\d+條|Article\s+\d+|Artikel\s+\d+|Статья\s+\d+|Điều\s+\d+|अनुच्छेद\s+\d+|المادة\s+\d+)[.．]?\s*/u

export function NumberedHeading({number,title,id}:{number:number,title:string,id?:string}){
  return <h2 className="rule-numbered-heading" id={id} tabIndex={id?-1:undefined}>
    <span>{String(number).padStart(2,"0")}&nbsp;</span>{title.replace(numberedPrefix,"")}
  </h2>
}
