// A click may come from an embedded browser or a plain HTTP page without
// async clipboard access. Keep the selection-based path in the same gesture.
export async function copyText(text:string):Promise<boolean>{
  try{
    if(navigator.clipboard?.writeText){
      await navigator.clipboard.writeText(text)
      return true
    }
  }catch{/* The host may still allow copying the current selection. */}
  if(typeof document.execCommand!=="function")return false

  const active=document.activeElement
  const container=active?.closest("dialog[open],[role=dialog],[role=alertdialog]")??document.body
  const selection=window.getSelection()
  const ranges=selection?Array.from({length:selection.rangeCount},(_,i)=>selection.getRangeAt(i).cloneRange()):[]
  const field=document.createElement("textarea")
  field.value=text
  field.readOnly=true
  field.tabIndex=-1
  field.className="clipboard-source"
  container.append(field)
  try{
    field.focus({preventScroll:true})
    field.select()
    field.setSelectionRange(0,field.value.length)
    return document.activeElement===field&&document.execCommand("copy")
  }catch{
    return false
  }finally{
    field.remove()
    if(active instanceof HTMLElement&&active.isConnected)active.focus({preventScroll:true})
    if(selection&&ranges.length){
      selection.removeAllRanges()
      for(const range of ranges)selection.addRange(range)
    }
  }
}
