// A local avatar keeps account data off third-party image services.
const palettes=[
  ["#d8ecff","#4e8dcc","#265d91"],["#d4f6ec","#2ca58d","#086458"],["#fff0d9","#e99943","#a85519"],
  ["#eae5ff","#9172dd","#584ba2"],["#fedfde","#df7383","#ab405c"],["#def3fe","#36a1c6","#1d6597"],
  ["#f9e8d0","#b57d51","#77452c"],["#e9f5d9","#87ad59","#506e26"]
]
export function DefaultAvatar({seed}:{seed:number}){
  const [background,coat,outline]=palettes[seed%palettes.length]
  const ear=seed>>3&3
  const eyes=seed>>5&3
  const tilt=(seed>>7&15)-7
  const cheeks=!!(seed&2048)
  return <svg className="generated-avatar" aria-hidden="true" viewBox="0 0 64 64">
    <rect width="64" height="64" fill={background}/>
    <g transform={"rotate("+tilt+" 32 35)"}>
      <path fill={coat} d="M9 66 Q12 46 32 44 Q52 46 55 66Z"/>
      {ear===0?<path d="M11 29L12 9Q13 6 27 20M53 29L52 9Q51 6 37 20" fill={coat}/>:ear===1?
        <g fill={coat}><circle cx="16" cy="20" r="10"/><circle cx="48" cy="20" r="10"/></g>:ear===2?
        <path fill={coat} d="M21 26Q9 -1 21 3Q26 4 28 22M43 26Q55 -1 43 3Q38 4 36 22"/>:
        <path d="M15 26Q12 15 22 16L36 7L35 16Q49 14 50 26" fill={coat}/>}
      <rect x="10" y="16" width="44" height="38" rx="18" fill={coat}/>
      <rect x="14" y="24" width="36" height="26" rx="12" fill="#fffefa"/>
      <g fill="none" stroke={outline} strokeWidth="2.7" strokeLinecap="round">
        {eyes===0?<path d="M20 35q3-5 6 0m12 0q3-5 6 0"/>:eyes===1?<path d="M23 33v3M38 35q3-4 6 0"/>:<path d="M23 33v3M41 33v3"/>}
        <path d={eyes===3?"M29 40h6":"M28 40q4 5 8 0"} strokeWidth="2.2"/>
      </g>
      {cheeks&&<path stroke="#ffb3a4" strokeWidth="3" strokeLinecap="round" d="M19 40h3m20 0h3"/>}
      <path fill={outline} d="M24 55l8 4 8-4v8l-8-3-8 3Z"/>
    </g>
  </svg>
}
