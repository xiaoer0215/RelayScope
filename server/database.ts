import {mkdirSync,readFileSync} from "node:fs"
import {dirname,resolve} from "node:path"
import type {PoolConnection,Pool,ResultSetHeader} from "mysql2/promise"

export type SqlValue=string|number|null
export type SqlRow=Record<string,string|number|null>
export interface Executor {
  driver:"mysql"|"sqlite"
  rows<T=SqlRow>(sql:string,args?:SqlValue[]):Promise<T[]>
  run(sql:string,args?:SqlValue[]):Promise<number>
}
export interface Database extends Executor{
  driver:"sqlite"|"mysql"
  transaction<T>(work:(tx:Executor)=>Promise<T>):Promise<T>
  close():Promise<void>
}
function mysqlExecutor(db:Pool|PoolConnection):Executor{
  return {
    driver:"mysql",
    async rows<T>(sql:string,args:SqlValue[]=[]){
      // Constant statements need no prepared handle. MySQL can invalidate
      // those handles during concurrent schema changes (ER_NEED_REPREPARE).
      const [data]=args.length?await db.execute(sql,args):await db.query(sql)
      return data as T[]
    },
    async run(sql,args=[]){
      const [info]=args.length?await db.execute<ResultSetHeader>(sql,args):await db.query<ResultSetHeader>(sql)
      return info.affectedRows
    }
  }
}
export function secret(env:NodeJS.ProcessEnv,name:string){
  return env[name+"_FILE"]?readFileSync(env[name+"_FILE"]!,"utf8").trimEnd():env[name]??""
}

export async function openDatabase(env:NodeJS.ProcessEnv):Promise<Database>{
  if(env.DB_CLIENT==="mysql"){
    const mysql=await import("mysql2/promise")
    const pool=mysql.createPool({
      socketPath:env.MYSQL_SOCKET||undefined,
      host:env.MYSQL_HOST||"db",port:Number(env.MYSQL_PORT||3306),
      user:env.MYSQL_USER||"relayscope",password:secret(env,"MYSQL_PASSWORD"),
      database:env.MYSQL_DATABASE||"relayscope",charset:"utf8mb4",timezone:"Z",
      connectionLimit:8,queueLimit:80,connectTimeout:10000,
      ssl:env.MYSQL_CA_FILE?{ca:readFileSync(env.MYSQL_CA_FILE),rejectUnauthorized:true,verifyIdentity:env.MYSQL_VERIFY_IDENTITY!=="0"}:undefined,
    })
    return {...mysqlExecutor(pool),driver:"mysql",
      async transaction<T>(work:(tx:Executor)=>Promise<T>){
        const conn=await pool.getConnection()
        try{
          await conn.beginTransaction()
          const data=await work(mysqlExecutor(conn))
          await conn.commit()
          return data
        }catch(err){
          await conn.rollback()
          throw err
        }finally{conn.release()}
      },
      close:()=>pool.end()
    }
  }
  if(env.DB_CLIENT&&env.DB_CLIENT!=="sqlite")throw Error("DB_CLIENT 需要为 sqlite 或 mysql")
  const file=env.SQLITE_PATH||resolve(".runtime/relayscope.db")
  if(file!==":memory:")mkdirSync(dirname(file),{recursive:true})
  const {DatabaseSync}=await import("node:sqlite")
  const conn=new DatabaseSync(file)
  try{conn.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;")}
  catch(error){conn.close();throw error}
  const sql:Executor={
    driver:"sqlite",
    async rows<T>(statement:string,args:SqlValue[]=[]){return conn.prepare(statement).all(...args) as T[]},
    async run(statement,args=[]){return Number(conn.prepare(statement).run(...args).changes)}
  }
  // Keep other requests off the SQLite connection until the transaction has committed.
  let wait=Promise.resolve()
  function exclusive<T>(work:()=>Promise<T>){
    const current=wait.then(work)
    wait=current.then(()=>undefined,()=>undefined)
    return current
  }
  return {driver:"sqlite",
    rows<T>(statement:string,args?:SqlValue[]){return exclusive(()=>sql.rows<T>(statement,args))},
    run(statement,args){return exclusive(()=>sql.run(statement,args))},
    transaction<T>(work:(tx:Executor)=>Promise<T>){
      return exclusive(async()=>{
        conn.exec("BEGIN IMMEDIATE")
        try{
          const data=await work(sql)
          conn.exec("COMMIT")
          return data
        }catch(e){conn.exec("ROLLBACK");throw e}
      })
    },
    close:()=>exclusive(async()=>conn.close())
  }
}

export async function batchInsert(tx:Executor,prefix:string,rows:SqlValue[][]){
  // Keep bulk fixture and backfill writes bounded without one network round trip per small page.
  const size=tx.driver==="mysql"?500:100
  for(let i=0;i<rows.length;i+=size){
    const chunk=rows.slice(i,i+size)
    const params="("+chunk[0].map(()=>"?").join(",")+")"
    await tx.run(prefix+" VALUES "+chunk.map(()=>params).join(","),chunk.flat())
  }
}
