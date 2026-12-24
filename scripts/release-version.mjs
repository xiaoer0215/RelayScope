import {readFileSync,writeFileSync} from "node:fs"
import {join} from "node:path"
import {fileURLToPath} from "node:url"

// Keep the host updater's three numeric components and eight-digit limit.
const versionPattern=/^(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})$/
const sourcePattern=/^export const appVersion="([0-9.]+)"$/m
const readmePattern=/^当前源码版本为 `([0-9.]+)`/m

export function prepareVersion(directory,previousTag){
  const decoder=new TextDecoder("utf-8",{fatal:true})
  const read=file=>decoder.decode(readFileSync(join(directory,file)))
  const version=read("VERSION").trim(),manifest=read("package.json")
  const source=read("src/version.ts"),readme=read("README.md"),pkg=JSON.parse(manifest)
  if(!versionPattern.test(version)||pkg.name!=="relayscope"||pkg.version!==version||
    source.match(sourcePattern)?.[1]!==version||readme.match(readmePattern)?.[1]!==version)
    throw Error("VERSION, package.json, src/version.ts and README.md must declare the same release")
  if(previousTag===undefined)return "v"+version
  const previous=previousTag.slice(1)
  if(!previousTag.startsWith("v")||!versionPattern.test(previous))throw Error("Invalid previous release tag")
  const [major,minor,patch]=previous.split(".")
  const next=major+"."+minor+"."+(Number(patch)+1)
  if(!versionPattern.test(next))throw Error("Patch number exceeds the updater limit")
  if(version===next)return "v"+next
  if(version!==previous)throw Error("Release must advance exactly one patch from "+previousTag)

  const updated=manifest.replace(/^  "version":\s*"[0-9.]+"/m,'  "version": "'+next+'"')
  if(JSON.parse(updated).version!==next)throw Error("Cannot locate the package version")
  const files={
    "VERSION":next+"\n",
    "package.json":updated,
    "src/version.ts":source.replace(sourcePattern,'export const appVersion="'+next+'"'),
    "README.md":readme.replace(readmePattern,"当前源码版本为 `"+next+"`")
  }
  for(const [file,text] of Object.entries(files))writeFileSync(join(directory,file),text,"utf8")
  return "v"+next
}

if(import.meta.main){
  const args=process.argv.slice(2)
  if(args.length&&(args.length!==2||args[0]!=="--from"))throw Error("Usage: node scripts/release-version.mjs [--from vX.Y.Z]")
  console.log(prepareVersion(fileURLToPath(new URL("../",import.meta.url)),args[1]))
}
