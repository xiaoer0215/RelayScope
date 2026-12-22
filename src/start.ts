import {initializeLanguage} from "./i18n"

async function boot(){
  try{
    if(!await initializeLanguage())return
    if(document.getElementById("root")?.hasAttribute("data-install"))await import("./install")
    else await import("./main")
  }catch(error){
    console.error("Application startup failed",error instanceof Error?error.name:"Error")
    const button=document.createElement("button")
    button.className="boot"
    button.textContent="语言资源加载失败，点击重试 · Could not load the page. Retry"
    button.onclick=()=>location.reload()
    document.getElementById("root")?.replaceChildren(button)
  }
}
void boot()
