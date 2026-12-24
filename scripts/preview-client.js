// Served exclusively by the loopback preview. Keep unsaved forms and in-flight tests intact.
{
  const original=document.querySelector('meta[name="local-preview"]').content
  let edited=false,checking=false
  function remember(event){
    if(event.target.matches("input,textarea,select,[contenteditable]"))edited=true
  }
  document.addEventListener("input",remember,true)
  document.addEventListener("change",remember,true)
  function protectedPage(){
    return edited||document.hidden||document.querySelector("dialog[open],[role=dialog],[role=alertdialog],#verification-progress,[aria-busy=true],form fieldset:disabled,[contenteditable]:focus")||
      [...document.querySelectorAll('input[type=password],input[type=file],textarea')].some(el=>el.value)
  }
  async function check(){
    if(checking||protectedPage())return
    checking=true
    try{
      const res=await fetch("/__preview/version",{cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(3500)})
      if(!res.ok)return
      const next=await res.text()
      if(next!==original&&/^\d+\.\d+$/.test(next)&&!protectedPage())location.reload()
    }catch{
      // During a local server restart, retain the current page until the next check.
    }finally{checking=false}
  }
  setInterval(check,4500)
  document.addEventListener("visibilitychange",check)
}
