import {initializeLanguage,language} from "./i18n"
import {ensurePageStyles} from "./page-styles"
import type {Language} from "./public-paths"

declare const LOCALE_RETRY:Record<Language,string>

async function boot(){
  try{
    if(!await initializeLanguage())return
    if(document.getElementById("root")?.hasAttribute("data-install")){
      await ensurePageStyles("setup")
      await import("./install")
    }
    else await import("./main")
  }catch(error){
    console.error("Application startup failed",error instanceof Error?error.name:"Error")
    const button=document.createElement("button")
    button.className="boot"
    button.textContent=typeof LOCALE_RETRY==="undefined"?"Could not load the page. Retry":LOCALE_RETRY[language]
    button.onclick=()=>location.reload()
    document.getElementById("root")?.replaceChildren(button)
  }
}
void boot()
