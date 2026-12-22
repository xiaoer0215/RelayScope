import {watch} from "node:fs"
import {spawn} from "node:child_process"

// Build only the browser assets. Updating backend code must not kill an active job.
export function watchUI(){
  let timer,running=false,pending=false
  function schedule(){
    clearTimeout(timer)
    timer=setTimeout(build,650)
  }
  function build(){
    if(running){pending=true;return}
    running=true
    const child=spawn(process.execPath,["build.mjs"],{stdio:"inherit",windowsHide:true})
    child.on("error",error=>console.error("界面预览构建失败",error.message))
    child.on("close",status=>{
      running=false
      if(status!==0)console.warn("构建未成功，继续提供上一个预览版本。")
      if(pending){pending=false;schedule()}
    })
  }
  watch("src",{recursive:true,persistent:false},(_,name)=>{
    if(!name||/\.(?:tsx?|css|json)$/.test(name))schedule()
  })
  watch("build.mjs",{persistent:false},schedule)
  console.log("本机开发预览已启用，正在监听界面和本地化文件。")
}
