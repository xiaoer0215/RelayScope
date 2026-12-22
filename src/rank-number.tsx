const outlines=[
  "M2 7.8 8.7 12 14 4.7 19.3 12 26 7.8 23 23H5Z",
  "M14 2 25 8V20L14 26 3 20V8Z",
  "M8 3H20L25 8V20L20 25H8L3 20V8Z",
  "M14 2 24 5V14Q24 21 14 26Q4 21 4 14V5Z",
  "M9 3H19Q25 3 25 9V19Q25 25 19 25H9Q3 25 3 19V9Q3 3 9 3Z"
]
export function RankNumber({rank}:{rank:number}){
  if(!rank||rank>5)return <b className="rank-no">{rank||"—"}</b>
  return <b className={"rank-no podium top-"+rank}>
    <svg viewBox="0 0 28 28" aria-hidden="true">
      <path d={outlines[rank-1]} strokeLinejoin="round"/>
      {rank===1&&<path d="M6 25.5H22" strokeLinecap="round"/>}
      {rank===2&&<path d="M6 9.8 14 5.5 22 9.8" strokeLinecap="round" stroke="white" fill="none"/>}
      {rank===3&&<path d="M7 8 10 5.5H18L21 8" strokeLinecap="round" stroke="white" fill="none"/>}
    </svg>
    <span>{rank}</span>
  </b>
}
