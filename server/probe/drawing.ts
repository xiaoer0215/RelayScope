import {assessRide} from "./pelican-assessment.ts"
import sharp from "sharp"
import {AppError} from "../validation.ts"
import {pelicanScene} from "./pelican-svg.ts"

export {pelicanPrompt} from "./pelican-review.ts"
const invalid=()=>new AppError(422,"模型未返回可展示的完整 SVG 图形。")
export type PelicanImage={assessment?:import("../../src/pelican-review.ts").DrawingAssessment,review?:import("../../src/pelican-review.ts").DrawingReview,png:string,svg?:string,animated?:boolean}

// Older reports contain only base64 PNG data.
export function readPelican(value:string):PelicanImage{
  if(!value.startsWith("{"))return {png:value}
  const {png,svg,animated,review,assessment}=JSON.parse(value) as PelicanImage
  return {png,svg,animated,review,assessment}
}

export async function renderPelican(raw:string):Promise<PelicanImage>{
  const scene=pelicanScene(raw)
  const image=await rasterize(scene.still)
  return {assessment:assessRide(scene.svg),review:scene.review,png:image.toString("base64"),svg:Buffer.from(scene.svg).toString("base64"),animated:scene.animated}
}

export async function rasterizePelican(raw:string){
  return rasterize(pelicanScene(raw).still)
}
async function rasterize(svg:string){
  try{
    const png=await sharp(Buffer.from(svg),{limitInputPixels:2500000,failOn:"error"})
      .timeout({seconds:3}).resize(540,360,{fit:"contain",background:"#fff"}).flatten({background:"#fff"})
      .png({palette:true,colours:128,compressionLevel:9}).toBuffer()
    if(png.length>240000)throw invalid()
    const {channels}=await sharp(png).stats()
    if(channels.every(c=>c.stdev<2))throw invalid()
    return png
  }catch{throw invalid()}
}
