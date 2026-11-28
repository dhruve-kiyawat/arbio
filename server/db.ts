import {PGlite} from '@electric-sql/pglite';
import pg from 'pg';
import {readFile, mkdir} from 'node:fs/promises';
import {randomBytes, scryptSync, timingSafeEqual} from 'node:crypto';

export type Row = Record<string,any>;
export interface Db { rows<T extends Row=Row>(sql:string, args?:any[]):Promise<T[]> }
export const id=(prefix:string)=>prefix+'-'+randomBytes(6).toString('hex');
export const iso=(minutes=0)=>new Date(Date.now()+minutes*60000).toISOString();
export const hashPin=(pin:string)=>{ const salt=randomBytes(12).toString('hex'); return salt+'.'+scryptSync(pin,salt,32).toString('hex'); };
export function verifyPin(pin:string,stored:string){const [salt,digest]=stored.split('.');return Boolean(digest)&&timingSafeEqual(Buffer.from(digest,'hex'),scryptSync(pin,salt,32));}
const wrap=(source:{query:Function}):Db=>({rows:async(sql,args=[]) => (await source.query(sql,args)).rows});
let pool:pg.Pool|undefined;
let embedded:PGlite|undefined;
let db:Db;
export async function connect(){
  if(process.env.DATABASE_URL){pool=new pg.Pool({connectionString:process.env.DATABASE_URL});db=wrap(pool);}
  else {const directory=process.env.RELAY_DATA_DIR||'.local/relay-pg';if(directory!=='memory://')await mkdir(directory,{recursive:true});embedded=new PGlite(directory);db=wrap(embedded);}
  const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
  if(pool)await pool.query(schema);else await embedded!.exec(schema);
}
export async function transaction<T>(fn:(d:Db)=>Promise<T>):Promise<T>{
  if(embedded)return embedded.transaction(tx=>fn(wrap(tx)));
  const client=await pool!.connect();
  try{await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(74892301)');const result=await fn(wrap(client));await client.query('COMMIT');return result;}
  catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
export const read=()=>db;
export async function close(){await pool?.end();await embedded?.close();}
export async function first(d:Db,sql:string,args:any[]=[]){return (await d.rows(sql,args))[0];}
export class Fault extends Error{constructor(public status:number,message:string){super(message);}}
export const check=(value:unknown,status:number,message:string)=>{if(!value)throw new Fault(status,message);};
