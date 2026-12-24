// Only the host updater imports this module. No URLs or image names come from the web app.
import {createHash} from "node:crypto"
import {createWriteStream} from "node:fs"
import {mkdtemp,rm} from "node:fs/promises"
import {join} from "node:path"
import {pipeline} from "node:stream/promises"

const repository="xiaoer0215/RelayScope"
const api="https://api.github.com/repos/"+repository
const headers={Accept:"application/vnd.github+json","User-Agent":"RelayScope-host-updater"}
const maxPackage=1024*1024*1024
const gitID=/^[a-f0-9]{40}$/
const digest=/^sha256:[a-f0-9]{64}$/
const versionTag=/^v(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})$/

async function githubJSON(fetcher,path){
  const response=await fetcher(api+path,{headers,redirect:"error",signal:AbortSignal.timeout(15000)})
  if(response.status!==200||response.redirected||!response.body)throw Error("GitHub unavailable")
  const chunks=[]
  let size=0
  for await(const chunk of response.body){
    if((size+=chunk.length)>512*1024)throw Error("Oversized GitHub response")
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"))
}

export async function latestUbuntuRelease(fetcher,expected){
  const release=await githubJSON(fetcher,"/releases/latest")
  if(release?.draft!==false||release.prerelease!==false||typeof release.tag_name!=="string"||
      !versionTag.test(release.tag_name)||typeof release.published_at!=="string"||
      !Number.isFinite(Date.parse(release.published_at)))throw Error("Invalid release")
  const version=release.tag_name.slice(1)
  if(expected&&version!==expected.version)throw Error("Newer release available")
  return release
}

export async function releaseCommit(fetcher,version){
  let ref=(await githubJSON(fetcher,"/git/ref/tags/v"+version)).object
  if(ref?.type==="tag"&&gitID.test(ref.sha))ref=(await githubJSON(fetcher,"/git/tags/"+ref.sha)).object
  if(ref?.type!=="commit"||!gitID.test(ref.sha))throw Error("Invalid release tag")
  return ref.sha
}

async function releaseTree(fetcher,target){
  if(await releaseCommit(fetcher,target.version)!==target.commit)throw Error("Release tag changed")
  const commit=await githubJSON(fetcher,"/git/commits/"+target.commit)
  if(commit?.sha!==target.commit||!gitID.test(commit.tree?.sha))throw Error("Invalid release tree")
  return commit.tree.sha
}

// The project files may have changed since the running container was created.
// Never replace it against a different data volume or database configuration.
export function verifyDeployment(config,current){
  const app=config?.services?.app
  const bindings=app?.volumes
  const mounts=current?.Mounts
  const environment=current?.Config?.Env
  if(!Array.isArray(bindings)||!Array.isArray(mounts)||!Array.isArray(environment))
    throw Error("无法核对现有应用的数据卷和配置。")
  for(const target of ["/app/.runtime","/var/run/mysqld"]){
    const binding=bindings.find(item=>item.target===target)
    const expected=config.volumes?.[binding?.source]?.name
    const mounted=mounts.find(item=>item.Destination===target)
    if(!expected||binding?.type!=="volume"||mounted?.Type!=="volume"||mounted.Name!==expected)
      throw Error("现有应用的数据卷与 Compose 配置不一致，请先核对原部署。")
  }
  for(const key of ["DB_CLIENT","DATA_MODE","SQLITE_PATH","MYSQL_SOCKET","MYSQL_DATABASE","MYSQL_USER"]){
    const expected=app.environment?.[key]
    const value=environment.find(item=>item.startsWith(key+"="))?.slice(key.length+1)
    if((expected??"")!==(value??""))throw Error("现有应用的数据库配置与 Compose 不一致，请先核对原部署。")
  }
}

function packageAsset(release,version,arch){
  const name="relayscope-v"+version+"-ubuntu-"+arch+".tar.gz"
  const url="https://github.com/"+repository+"/releases/download/v"+version+"/"+name
  const matches=release.assets?.filter(asset=>asset?.name===name)??[]
  const asset=matches[0]
  if(matches.length!==1||asset.state!=="uploaded"||asset.browser_download_url!==url||
      !Number.isSafeInteger(asset.size)||asset.size<1||asset.size>maxPackage||!digest.test(asset.digest))
    throw Error("Missing or invalid Ubuntu package")
  return {url,size:asset.size,digest:asset.digest}
}

async function download(fetcher,asset,file){
  const options={headers:{"User-Agent":headers["User-Agent"]},redirect:"manual",signal:AbortSignal.timeout(15*60*1000)}
  let response=await fetcher(asset.url,options)
  if(response.status===302){
    await response.body?.cancel()
    const target=new URL(response.headers.get("location"))
    if(target.origin!=="https://release-assets.githubusercontent.com"||target.username||target.password)
      throw Error("Unexpected release host")
    response=await fetcher(target.href,options)
  }
  if(response.status!==200||response.redirected||!response.body)throw Error("Package unavailable")
  const hash=createHash("sha256")
  let size=0
  await pipeline(response.body,async function*(source){
    for await(const chunk of source){
      if((size+=chunk.length)>asset.size)throw Error("Oversized package")
      hash.update(chunk)
      yield chunk
    }
  },createWriteStream(file,{flags:"wx",mode:0o600}))
  if(size!==asset.size||"sha256:"+hash.digest("hex")!==asset.digest)throw Error("Invalid package digest")
}

export async function loadUbuntuRelease({run,fetcher,workspace,release,target,arch=process.arch}){
  const platform={x64:"amd64",arm64:"arm64"}[arch]
  if(!platform)throw Error("Unsupported host architecture")
  const tree=await releaseTree(fetcher,target)
  const asset=packageAsset(release,target.version,platform)
  const folder=await mkdtemp(join(workspace,"release-"))
  try{
    const file=join(folder,"app.tar.gz")
    await download(fetcher,asset,file)
    const name="relayscope:release-"+tree
    const loaded=await run("docker",["image","load","--input",file],{timeout:600000})
    // The containerd store may report the fully-qualified Docker Hub reference.
    const references=loaded.split(/\r?\n/).map(line=>line.trim()).filter(line=>line.startsWith("Loaded image"))
    if(references.length!==1||!["Loaded image: "+name,"Loaded image: docker.io/library/"+name].includes(references[0]))
      throw Error("Unexpected release image")
    const details=JSON.parse(await run("docker",["image","inspect","--format","{{json .}}",name]))
    const labels=details?.Config?.Labels
    if(!digest.test(details?.Id)||details.Os!=="linux"||details.Architecture!==platform||
        labels?.["io.relayscope.source-tree"]!==tree||labels?.["org.opencontainers.image.version"]!==target.version)
      throw Error("Release image metadata mismatch")
    const tag="update-"+target.commit
    await run("docker",["image","tag",details.Id,"relayscope:"+tag])
    return {version:target.version,image:details.Id,tag}
  }finally{await rm(folder,{recursive:true,force:true})}
}
