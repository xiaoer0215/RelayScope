import {Redis} from "ioredis"

// The managed MySQL stack provides Redis over its private network or a Unix socket.
// Local SQLite and existing deployments keep Fastify's in-process store.
export async function openRateStore(env:NodeJS.ProcessEnv){
  if(env.DB_CLIENT!=="mysql"||!env.REDIS_SOCKET&&!env.REDIS_URL)return
  let connected=false
  const redis=new Redis(env.REDIS_URL??"",{
    ...(env.REDIS_SOCKET?{path:env.REDIS_SOCKET}:{}),lazyConnect:true,connectTimeout:3000,commandTimeout:3000,
    enableOfflineQueue:false,maxRetriesPerRequest:1,
    retryStrategy:attempt=>connected?Math.min(attempt*500,5000):null
  })
  redis.on("error",()=>{if(connected)console.error("Redis 限流服务连接异常，正在重试")})
  try{
    await redis.connect()
    if(await redis.ping()!=="PONG")throw Error("Redis 连接检查失败")
    connected=true
    return redis
  }catch{
    redis.disconnect()
    throw Error("无法连接 Redis，请检查缓存服务。")
  }
}
