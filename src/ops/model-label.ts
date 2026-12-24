import {tr} from "../i18n"

// Only the generated suite name is UI copy. Keep custom suite titles verbatim.
export function modelCheckLabel(label:string,model:string){
  return label===model+" 检测"?tr("{{model}} 检测",{model}):label
}
