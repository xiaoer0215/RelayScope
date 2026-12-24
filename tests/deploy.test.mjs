import test from "node:test"
import assert from "node:assert/strict"
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises"
import {join,resolve} from "node:path"
import {deploymentOptions,prepareDeployment,runDeployment} from "../scripts/deploy.mjs"
import {initializeSecrets} from "../scripts/init-secrets.mjs"

async function deploymentFixture(t,source){
  const root=resolve(".runtime")
  await mkdir(root,{recursive:true})
  const directory=await mkdtemp(join(root,"deploy-test-"))
  t.after(()=>rm(directory,{recursive:true,force:true}))
  if(source!==undefined)await writeFile(join(directory,".env"),source)
  return directory
}

test("部署参数明确区分数据库、检查和构建，拒绝未知与重复的数据库参数",()=>{
  assert.deepEqual(deploymentOptions([]),{check:false,build:true,help:false})
  assert.deepEqual(deploymentOptions(["--database=sqlite","--check","--no-build"]),{check:true,build:false,help:false,database:"sqlite"})
  assert.equal(deploymentOptions(["--database","mysql"]).database,"mysql")
  for(const args of [["--database"],["--database","postgres"],["--database","sqlite","--database=mysql"],["--force"]])
    assert.throws(()=>deploymentOptions(args))
})

test("两种全新部署自动准备各自配置与独立密钥，重复执行保持文件与凭据",async t=>{
  for(const driver of ["sqlite","mysql"]){
    const directory=await deploymentFixture(t)
    const first=prepareDeployment(directory,driver)
    assert.equal(first.driver,driver)
    assert.equal(first.createdSecrets,driver==="sqlite"?9:11)
    assert.equal(first.local,true)
    assert.equal(first.environment.DB_CLIENT,driver)
    assert.equal(first.environment.REDIS_URL,driver==="sqlite"?"":"redis://redis:6379")
    assert.equal(first.environment.COMPOSE_FILE,driver==="sqlite"?"compose.yaml:compose.sqlite.yaml":"compose.yaml")
    assert.equal(first.environment.RS_LOOPBACK_PUBLISH,"1")
    assert.equal(first.environment.TRUST_PROXY,"0")
    const path=join(directory,".secrets")
    const names=await readdir(path)
    assert.equal(names.includes("ops_setup"),false)
    assert.equal(names.includes("mysql_app"),driver==="mysql")
    assert.equal(names.includes("mysql_root"),driver==="mysql")
    const values=await Promise.all(names.map(name=>readFile(join(path,name),"utf8")))
    assert.equal(new Set(values).size,names.length)
    for(const value of values)assert.match(value,/^[a-f0-9]{64}$/)
    const original=await readFile(join(directory,".env"),"utf8")
    assert.equal(prepareDeployment(directory).createdSecrets,0)
    assert.equal(await readFile(join(directory,".env"),"utf8"),original)
    assert.deepEqual(await Promise.all(names.map(name=>readFile(join(path,name),"utf8"))),values)
  }
})

test("已有 MySQL 部署保留端口、卷、镜像和旧安装码，不允许隐式切换数据库",async t=>{
  const source="PUBLIC_ORIGIN='https://relay.example.com'\nTRUST_PROXY=1\nAPP_PORT=18890\nMYSQL_VOLUME=existing_mysql\nAPP_DATA_VOLUME=existing_app\nIMAGE_TAG=update-reviewed\n"
  const directory=await deploymentFixture(t,source)
  const secrets=join(directory,".secrets")
  await mkdir(secrets)
  await writeFile(join(secrets,"ops_setup"),"legacy-only")
  assert.throws(()=>prepareDeployment(directory,"sqlite"),/数据库类型保持不变/)
  assert.equal(await readFile(join(directory,".env"),"utf8"),source)
  const deployment=prepareDeployment(directory)
  assert.equal(deployment.driver,"mysql")
  assert.equal(deployment.environment.PUBLIC_ORIGIN,"https://relay.example.com")
  assert.equal(deployment.environment.MYSQL_VOLUME,"existing_mysql")
  assert.equal(deployment.environment.APP_DATA_VOLUME,"existing_app")
  assert.equal(deployment.environment.IMAGE_TAG,"update-reviewed")
  assert.equal(await readFile(join(secrets,"ops_setup"),"utf8"),"legacy-only")
  assert.equal(deployment.environment.COMPOSE_FILE,"compose.yaml")
  assert.ok((await readFile(join(directory,".env"),"utf8")).startsWith(source))
})

test("没有 .env 的目录已有 MySQL 数据库密钥时，默认沿用 MySQL",async t=>{
  const directory=await deploymentFixture(t)
  const path=join(directory,".secrets")
  await mkdir(path)
  await writeFile(join(path,"mysql_app"),"e".repeat(64))
  const deployment=prepareDeployment(directory)
  assert.equal(deployment.driver,"mysql")
  assert.equal(deployment.createdSecrets,10)
  assert.match(await readFile(join(path,"mysql_app"),"utf8"),/^e{64}$/)
})

test("部署拒绝不安全或含糊配置，失败时不生成密钥",async t=>{
  for(const source of [
    "APP_PORT=abc\n","PUBLIC_ORIGIN=http://example.com\n","PUBLIC_ORIGIN=https://user:secret@example.com\n",
    "PUBLIC_ORIGIN=https://example.com/path\n","TRUST_PROXY=1\n","RS_LOOPBACK_PUBLISH=0\n",
    "SETUP_ADMIN_IP=0.0.0.0/0\n","COMPOSE_FILE=custom.yaml\n","DATA_MODE=demo\n",
    "IMAGE_TAG=--pull\n","APP_PORT=18878\nAPP_PORT=18879\n","DB_CLIENT=postgres\n","MALFORMED LINE\n"
  ]){
    const directory=await deploymentFixture(t,source)
    assert.throws(()=>prepareDeployment(directory))
    assert.deepEqual(await readdir(directory),[".env"])
  }
  const directory=await deploymentFixture(t,"APP_PORT=18890\n")
  assert.equal(prepareDeployment(directory).origin,"http://127.0.0.1:18890")
})

test("无效的已有密钥不会被覆盖",async t=>{
  const directory=await deploymentFixture(t)
  const path=join(directory,"keys")
  await mkdir(path)
  await writeFile(join(path,"mysql_root"),"invalid")
  assert.throws(()=>initializeSecrets(path),/已有密钥文件无效/)
  assert.equal(await readFile(join(path,"mysql_root"),"utf8"),"invalid")
  assert.deepEqual(await readdir(path),["mysql_root"])
})

test("检查模式仅验证 Compose，正式执行只启动所选 app 及所需服务",async t=>{
  for(const [driver,check,build] of [["sqlite",true,true],["mysql",false,true],["sqlite",false,false]]){
    const directory=await deploymentFixture(t)
    const calls=[],messages=[]
    let chosen=0
    const deployment=await runDeployment({
      directory,options:{check,build},choose:async()=>{chosen++;return driver},log:message=>messages.push(message),
      async run(args,options){
        calls.push({args,options})
        if(args.includes("config"))return JSON.stringify({services:{app:{
          ports:[{host_ip:"127.0.0.1",published:"18878"}],environment:{
            RS_LOOPBACK_PUBLISH:"1",DB_CLIENT:driver,TRUST_PROXY:"0",PUBLIC_ORIGIN:"http://127.0.0.1:18878"
          }
        }}})
        assert.equal(Object.hasOwn(options.env,"mysql_root"),false)
        assert.equal(Object.hasOwn(options.env,"MYSQL_PASSWORD"),false)
        return ""
      }
    })
    assert.equal(chosen,1)
    assert.equal(deployment.driver,driver)
    assert.deepEqual(calls[0].args,["compose","version"])
    assert.equal(calls.length,check?2:3)
    if(!check){
      const args=calls[2].args
      assert.ok(args.includes(build?"--build":"--no-build"))
      assert.deepEqual(args.slice(-4),["--wait","--wait-timeout","1050","app"])
      assert.ok(!args.includes("--remove-orphans")&&!args.includes("--renew-anon-volumes"))
    }
    for(const message of messages)assert.doesNotMatch(message,/^[a-f0-9]{64}$/)
  }
})

test("Docker 子进程仅收到连接参数，环境密钥必须由 Compose 从文件读取",async t=>{
  const directory=await deploymentFixture(t)
  const previous={...process.env}
  Object.assign(process.env,{
    OPS_SETUP_CODE:"private-setup",
    MYSQL_PASSWORD:"private-database",
    AUTH_KEY:"private-auth",
    PAYMENT_SECRET:"private-payment",
    API_KEY:"private-api",
    DOCKER_HOST:"unix:///qa/docker.sock",
    DOCKER_CONFIG:"/qa/docker",
    DOCKER_CONTEXT:"desktop-linux"
  })
  try{
    const seen=[]
    await runDeployment({
      directory,options:{database:"sqlite",check:true},choose:async()=>{throw Error("should not prompt")},log:()=>{},
      async run(args,{env}){
        seen.push(env)
        if(args.includes("config"))return JSON.stringify({services:{app:{
          ports:[{host_ip:"127.0.0.1",published:"18878"}],environment:{
            RS_LOOPBACK_PUBLISH:"1",DB_CLIENT:"sqlite",TRUST_PROXY:"0",PUBLIC_ORIGIN:"http://127.0.0.1:18878"
          }
        }}})
        return ""
      }
    })
    assert.equal(seen.length,2)
    for(const env of seen){
      assert.equal(env.DOCKER_HOST,"unix:///qa/docker.sock")
      assert.equal(env.DOCKER_CONFIG,"/qa/docker")
      assert.equal(Object.hasOwn(env,"DOCKER_CONTEXT"),false)
      for(const name of ["OPS_SETUP_CODE","MYSQL_PASSWORD","AUTH_KEY","PAYMENT_SECRET","API_KEY","PUBLIC_ORIGIN","DB_CLIENT","REDIS_URL"])
        assert.equal(Object.hasOwn(env,name),false,name)
    }
  }finally{
    for(const name of ["OPS_SETUP_CODE","MYSQL_PASSWORD","AUTH_KEY","PAYMENT_SECRET","API_KEY","DOCKER_HOST","DOCKER_CONFIG","DOCKER_CONTEXT"]){
      if(previous[name]===undefined)delete process.env[name]
      else process.env[name]=previous[name]
    }
  }
})

test("最终 Compose 被覆盖为公网端口时拒绝启动",async t=>{
  const directory=await deploymentFixture(t)
  const calls=[]
  await assert.rejects(runDeployment({
    directory,options:{database:"sqlite",check:false,build:true},choose:async()=>{throw Error("should not prompt")},log:()=>{},
    async run(args,options){
      calls.push(args)
      if(args.includes("config"))return JSON.stringify({services:{app:{
        ports:[{host_ip:"0.0.0.0",published:"18878"}],environment:options.env
      }}})
      return ""
    }
  }),/端口或安装环境/)
  assert.equal(calls.length,2)
})
