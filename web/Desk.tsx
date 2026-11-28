import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Activity, ArrowDown, ArrowUpRight, AudioLines, Bell, Building2, Cable, Check, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, ClipboardList, Clock3, DoorOpen, Headphones, House, Layers, Link2, ListChecks, MapPin, MessageSquare, Mic, Play, Plus, QrCode, Radio, Search, Send, Shield, Sparkles, Square, Users, Wifi, Wrench, X } from 'lucide-react';
import Building from './Building';
import { startDictation } from './voice';
import type { Rule } from '../server/rules';

type Item=Record<string,any>;
type Page='Overview'|'Cases'|'Field work'|'Playbooks'|'Insights';
const teamNames=['Guest care','Maintenance','Local team','Housekeeping'];
const statuses:Record<string,string>={open:'New',investigating:'Investigating',waiting_confirmation:'Awaiting guest',resolved:'Resolved',waiting:'Waiting',ready:'Ready',accepted:'Accepted',in_progress:'In progress',blocked:'Blocked',complete:'Complete'};
const sample='In this building, if two apartments on the same gateway lose Wi-Fi within 15 minutes, have the local team check the network cabinet. Tell guests we are investigating.';
const pages=[['Overview',House],['Cases',Layers],['Field work',Wrench],['Playbooks',ListChecks],['Insights',Activity]] as const;
const title=(x:string)=>({wifi:'Connectivity',housekeeping:'Housekeeping',comfort:'Comfort',other:'Guest care'}[x]||x);
const clock=(value:string)=>value?new Date(value).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'}):'—';
function elapsed(value:string){
 const mins=Math.max(0,Math.floor((Date.now()-Date.parse(value))/60000));return mins<1?'Just now':mins<60?mins+'m ago':Math.floor(mins/60)+'h ago';
}
async function api<T=Item>(path:string,body?:unknown):Promise<T>{
 const res=await fetch('/api'+path,body===undefined?undefined:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const result=await res.json();if(!res.ok)throw Error(result.error||'The request failed.');return result;
}
function Badge({value}:{value:string}){return <span className={'badge '+value.replaceAll(' ','-').toLowerCase()}>{statuses[value]||value}</span>;}
function Card({children, className=''}:{children:ReactNode,className?:string}){return <section className={'card '+className}>{children}</section>;}
function Dialog({children,heading,close,wide=false}:{children:ReactNode,heading:string,close:()=>void,wide?:boolean}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{ref.current?.showModal();},[]);
 return <dialog ref={ref} className={wide?'dialog wide':'dialog'} onCancel={close} onClick={e=>{if(e.target===e.currentTarget)close();}}>
  <div className="dialog-content"><header><h2>{heading}</h2><button className="icon-button" title="Close" onClick={close}><X size={20}/></button></header>{children}</div>
 </dialog>;
}
function Teach({data,close,done}:{data:Item,close:()=>void,done:(msg:string)=>void}){
 const [text,setText]=useState('');const [fields,setFields]=useState<Partial<Rule>|null>(null);
 const [examples,setExamples]=useState<Item[]|null>(null);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
 const [model,setModel]=useState('');const [recording,setRecording]=useState(false);const stop=useRef<(()=>void)|null>(null);
 useEffect(()=>()=>stop.current?.(),[]);
 const run=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');try{await fn();}catch(e){setError(String((e as Error).message));}finally{setBusy(false);}};
 const change=(key:keyof Rule,value:string|number)=>{setExamples(null);setFields(current=>({...current,[key]:value}));};
 const dictate=()=>void run(async()=>{
   if(stop.current){stop.current();stop.current=null;setRecording(false);return;}
   stop.current=await startDictation((next)=>setText(next),message=>{setError(message);setRecording(false);stop.current=null;});setRecording(true);
 });
 return <Dialog heading="Teach a rule" close={close} wide>
   <div className="teach-top"><div className="metric-icon lavender"><AudioLines size={21}/></div><div><strong>How do you handle a shared outage?</strong><p>Describe when to act, who should help, and what to tell the guest.</p></div></div>
   <label className="form-label">Operator instruction<textarea value={text} onChange={e=>{setText(e.target.value);setFields(null);setExamples(null);}} placeholder="In this building, if two apartments on the same gateway lose Wi-Fi…" rows={3}/></label>
   <div className="button-row">{data.partners.gradium&&<button className="secondary" onClick={dictate}>{recording?<Square size={15}/>:<Mic size={16}/>} {recording?'Finish dictation':'Dictate with Gradium'}</button>}
   {data.demo&&<button className="text-button" onClick={()=>{setText(sample);setFields(null);setExamples(null);}}>Use demo instruction</button>}
   <button className="primary" disabled={busy||recording||text.trim().length<3} onClick={()=>void run(async()=>{const draft=await api('/rules/draft',{text});setFields(draft.fields);setModel(draft.model||'');setExamples(null);})}><Sparkles size={16}/> Extract draft</button></div>
   {fields&&<div className="draft-panel">
    <div className="draft-header"><strong>Review the draft</strong><span className="badge">{model||'Local demo parser'}</span></div>
    <div className="fields">
     <label className="form-label">Property<input value={data.property.name} readOnly/></label>
     <label className="form-label">Signals<select value={fields.category==='wifi'&&fields.requireSameGateway?'wifi':''} onChange={e=>{setExamples(null);setFields({...fields,category:e.target.value==='wifi'?'wifi':undefined,requireSameGateway:e.target.value==='wifi'?true:undefined});}}><option value="">Select a trigger</option><option value="wifi">Wi-Fi reports · same gateway</option></select></label>
     <label className="form-label">Distinct apartments<input type="number" min="2" max="4" value={fields.minUnits??''} onChange={e=>change('minUnits',Number(e.target.value))}/></label>
     <label className="form-label">Within minutes<input type="number" min="1" max="240" value={fields.windowMinutes??''} onChange={e=>change('windowMinutes',Number(e.target.value))}/></label>
     <label className="form-label">Responsible team<select value={fields.team||''} onChange={e=>change('team',e.target.value)}><option value="">Choose a team</option>{teamNames.map(team=><option key={team}>{team}</option>)}</select></label>
     <label className="form-label">Field action<input value={fields.fieldAction||''} onChange={e=>change('fieldAction',e.target.value)}/></label>
    </div>
    <label className="form-label">Guest update<input value={fields.guestMessage||''} onChange={e=>change('guestMessage',e.target.value)}/></label>
    <div className="button-row">
     <button className="secondary" disabled={busy} onClick={()=>void run(async()=>{const next=await api('/rules/preview',{...fields,propertyId:data.property.id});setExamples(next.examples);})}><Play size={15}/> Try on past cases</button>
     <button className="primary" disabled={busy||!examples} onClick={()=>void run(async()=>{const rule=await api('/rules/publish',{spec:{...fields,propertyId:data.property.id},instruction:text});done('Published rule v'+rule.version+' for '+fields.team);})}><Check size={17}/> Publish rule</button>
    </div>
    {examples&&<div className="replay">{examples.map(ex=><div key={ex.name}><Badge value={ex.matched?'Matches':'Does not match'}/><strong>{ex.name}</strong><small>{ex.reason}</small></div>)}</div>}
   </div>}
   {error&&<div className="notice" role="alert">{error}</div>}
 </Dialog>;
}
function Login({demo,done,field=false}:{demo:boolean,done:()=>void,field?:boolean}){
 const [worker,setWorker]=useState(field?'luca':'mara');const [password,setPassword]=useState('');const [error,setError]=useState('');
 const signIn=async(e:FormEvent)=>{e.preventDefault();setError('');try{await api('/staff/login',{workerId:worker,password});done();}catch(e){setError((e as Error).message);}};
 return <div className="login"><Card><div className="brand login-brand"><img src="/relay.svg" alt=""/><strong>relay<span>.</span></strong></div>
 <h1>{field?'Field workspace':'Operations workspace'}</h1><p>Sign in to see your assigned work and guest cases.</p>
 <form onSubmit={signIn}>{demo?<label className="form-label">Demo staff member<select value={worker} onChange={e=>setWorker(e.target.value)}><option value="mara">Mara Fischer · Guest care</option><option value="luca">Luca Stein · Local team</option><option value="alex">Alex Weber · Maintenance</option><option value="nina">Nina Vogt · Housekeeping</option></select></label>:<>
 <label className="form-label">Staff ID<input value={worker} onChange={e=>setWorker(e.target.value)} required/></label><label className="form-label">Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required/></label></>}
 <button className="primary" type="submit">Sign in <ArrowUpRight size={16}/></button></form>{error&&<p role="alert" className="notice">{error}</p>}</Card></div>;
}
function TaskRow({task,actor,run,workers}:{task:Item,actor:Item,run:(path:string,body:Item,msg:string)=>Promise<void>,workers?:Item[]}){
 const [note,setNote]=useState('');const [edit,setEdit]=useState('');const [team,setTeam]=useState(task.team);const [worker,setWorker]=useState('');
 const next=({ready:'accepted',accepted:'in_progress',in_progress:'complete',blocked:'in_progress'} as Record<string,string>)[task.status];
 const nextLabel=({ready:'Accept',accepted:'Start',in_progress:'Complete',blocked:'Resume'} as Record<string,string>)[task.status];
 const action=(status:string)=>run('/tasks/'+task.id+'/transition',{status,note,version:task.version},'Task '+statuses[status].toLowerCase()).then(()=>{setNote('');setEdit('');});
 return <Card className="task-row"><div className="task-top"><div className="metric-icon lavender"><Wrench size={18}/></div><div><h3>{task.title}</h3><small>Apartment {task.units.join(' · ')} · {task.team} {task.worker?'· '+task.worker:''}</small></div><Badge value={task.status}/></div>
 <div className="task-meta"><span><Clock3 size={14}/> Due {clock(task.due)}</span><span>{task.id}</span></div>
 {task.status==='waiting'&&<p className="muted">Available once the upstream repair is complete.</p>}
 {task.reason&&<p className="notice">{task.reason}</p>}{task.evidence&&<p className="muted">Repair evidence · {task.evidence}</p>}
 {task.context?.map((item:Item,index:number)=><p key={index} className="task-context"><strong>{item.label}</strong> {item.symptom||item.title}</p>)}
 {['in_progress','accepted'].includes(task.status)&&edit&&edit!=='assignment'&&<label className="form-label">{edit==='blocked'?'Block reason':'Completion evidence'}<textarea rows={2} value={note} onChange={e=>setNote(e.target.value)} placeholder={edit==='blocked'?'What is preventing this work?':'What did you check or repair?'}/></label>}
 {edit==='assignment'&&<div className="fields"><label className="form-label">Team<select value={team} onChange={e=>{setTeam(e.target.value);setWorker('');}}>{teamNames.map(t=><option key={t}>{t}</option>)}</select></label><label className="form-label">Worker<select value={worker} onChange={e=>setWorker(e.target.value)}><option value="">Team queue</option>{workers?.filter(w=>w.team===team&&w.on_shift).map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label></div>}
 <div className="button-row">
 {next&&<button className="secondary" disabled={edit==='complete'&&!note.trim()} onClick={()=>{if(next==='complete'&&edit!=='complete')setEdit(next);else void action(next);}}>{nextLabel}</button>}
 {['accepted','in_progress'].includes(task.status)&&<button className="text-button" disabled={edit==='blocked'&&!note.trim()} onClick={()=>{if(edit==='blocked')void action('blocked');else setEdit('blocked');}}>{edit==='blocked'?'Confirm block':'Mark blocked'}</button>}
 {actor.role==='operator'&&task.status!=='complete'&&<button className="text-button" onClick={()=>{if(edit==='assignment')void run('/tasks/'+task.id+'/reassign',{team,workerId:worker||null,version:task.version},'Task reassigned').then(()=>setEdit(''));else setEdit('assignment');}}>{edit==='assignment'?'Save assignment':'Reassign'}</button>}
 </div></Card>;
}
function CasePanel({caseId,data,close,run}:{caseId:string,data:Item,close:()=>void,run:(path:string,body:Item,msg:string)=>Promise<void>}){
 const [detail,setDetail]=useState<Item>();const [draft,setDraft]=useState('');const [summary,setSummary]=useState('');const [tab,setTab]=useState('Conversation');
 const [internal,setInternal]=useState(false);const [error,setError]=useState('');const version=useRef('');
 useEffect(()=>{
  let active=true;
  const load=()=>void api('/cases/'+caseId).then(d=>{if(active)setDetail(d);}).catch(e=>{if(active)setError(e.message);});
  load();const interval=setInterval(load,1200);
  return()=>{active=false;clearInterval(interval);};
 },[caseId]);
 useEffect(()=>{
  if(!detail)return;
  const stamp=detail.messages.at(-1)?.id||'empty';
  if(version.current===stamp)return;
  version.current=stamp;
  let active=true;
  void api('/cases/'+caseId+'/suggest',{}).then(result=>{if(active)setSummary(result.summary);}).catch(()=>{});
  return()=>{active=false;};
 },[caseId,detail?.messages.at(-1)?.id]);
 const link=data.links.find((l:Item)=>l.case_id===caseId);
 return <Dialog heading={detail?.case.title||'Case details'} close={close} wide>
 {error&&<p className="notice" role="alert">{error}</p>}
 {detail&&<><div className="case-meta"><strong>Apartment {detail.case.unit_id}</strong><Badge value={detail.case.status}/><span>Owner · {detail.case.owner_team}</span><span>Next update · {clock(detail.case.next_update)}</span></div>
 <div className="case-tabs">{['Conversation','Timeline','Property context'].map(t=><button className={t===tab?'active':''} key={t} onClick={()=>setTab(t)}>{t}</button>)}</div>
 {tab==='Conversation'?<div className="case-conversation">{detail.messages.map((m:Item)=><div key={m.id} className={'bubble '+m.author}><small>{m.visibility==='internal'?'Private note':m.author} · {clock(m.created)}</small><p>{m.body}</p></div>)}</div>:tab==='Timeline'?<div className="timeline">{detail.events.map((e:Item)=><p key={e.id}><span>{clock(e.created)}</span>{e.description} · {e.actor}</p>)}</div>:<div className="context-panel">
  <strong>{detail.facts?.property} · Apartment {detail.facts?.apartment}</strong>
  <p className="muted">{detail.facts?.gateways.join(' · ')||'No shared equipment recorded'}</p>
  {detail.related.map((row:Item,index:number)=><div key={row.id+index} className="signal-task"><div><strong>{row.task||row.title}</strong><small>{row.team||'Guest care'}</small></div>{row.status&&<Badge value={row.status}/>}</div>)}
 </div>}
 <div className="assist"><Sparkles size={18}/><div><strong>Operator assist</strong><p>{summary||'Reviewing the latest conversation.'}</p></div></div>
 <label className="form-label">Reply<textarea value={draft} onChange={e=>setDraft(e.target.value)} rows={2} placeholder="Write a guest update"/></label>
 <label className="checkbox"><input type="checkbox" checked={internal} onChange={e=>setInternal(e.target.checked)}/> Internal note</label>
 <div className="button-row">
 <button className="secondary" onClick={()=>void run('/cases/'+caseId+'/takeover',{},'Guest care has taken over')}>Take over</button>
 <button className="secondary" onClick={()=>void api('/cases/'+caseId+'/suggest',{}).then(r=>setDraft(r.reply)).catch(e=>setError(e.message))}><Sparkles size={15}/> Draft reply</button>
 {link&&<button className="secondary" onClick={()=>void run('/incidents/unlink',{linkId:link.id},'Case separated from the shared repair')}>Undo link</button>}
 <button className="primary" disabled={!draft.trim()} onClick={()=>void run('/cases/'+caseId+'/reply',{text:draft,internal},internal?'Note saved':'Reply sent').then(()=>setDraft(''))}><Send size={15}/> {internal?'Save note':'Send reply'}</button>
 </div></>}
 </Dialog>;
}
function CaseTable({cases,onCase}:{cases:Item[],onCase:(id:string)=>void}){
 return <div className="table-wrap"><table><thead><tr><th>Case</th><th>Apartment</th><th>Priority</th><th>Status</th><th>Last update</th><th><span className="sr-only">Open</span></th></tr></thead><tbody>
 {cases.map(c=><tr key={c.id} onClick={()=>onCase(c.id)}>
 <td><button className="case-link" onClick={e=>{e.stopPropagation();onCase(c.id);}}>{c.category==='wifi'?<Wifi size={16}/>:c.category==='housekeeping'?<ClipboardList size={16}/>:<MessageSquare size={16}/>}<span>{c.title}<small>{title(c.category)}</small></span></button></td>
 <td>{c.label}</td><td><span className={'priority '+c.priority.toLowerCase()}><i/>{c.priority}</span></td><td><Badge value={c.status}/></td><td>{elapsed(c.updated)}</td><td><ChevronRight size={15}/></td></tr>)}
 </tbody></table>{cases.length===0&&<p className="empty">No cases match these filters.</p>}</div>;
}
function Metric({icon:Icon,label,value,caption,color}:{icon:typeof House,label:string,value:number|string,caption:string,color:string}){
 return <Card className="metric"><div className={'metric-icon '+color}><Icon size={19}/></div><div><div className="metric-label">{label}</div><strong>{value}</strong><small>{caption}</small></div></Card>;
}
function Insights({onFilter}:{onFilter:(query:string)=>void}){
 const [data,setData]=useState<Item>();
 useEffect(()=>{let active=true;const load=()=>void api('/insights').then(d=>{if(active)setData(d);}).catch(()=>{});load();const poll=setInterval(load,4500);return()=>{active=false;clearInterval(poll);};},[]);
 const m=data?.metrics||{};const duration=(s:number|null)=>s==null?'—':s<60?Math.round(s)+'s':Math.round(s/60)+'m';
 return <><div className="metrics"><Metric icon={Layers} label="Guest cases" value={m.cases??'—'} caption="Distinct reports" color="lavender"/><Metric icon={Cable} label="Incidents" value={m.incidents??'—'} caption="Distinct underlying problems" color="lime"/><Metric icon={CheckCircle2} label="Self-service fixes" value={m.selfService??m.self_service??'—'} caption="Confirmed by the guest" color="mint"/><Metric icon={Clock3} label="First staff action" value={duration(m.firstActionSeconds??m.avg_first_action_seconds)} caption="Average time" color="amber"/></div>
 <div className="two-columns"><Card className="padded"><h2>Cases by issue</h2><p className="muted">Select an issue to review related cases.</p><div className="bars">{data?.breakdown?.map((row:Item)=><button key={row.category} onClick={()=>onFilter(title(row.category))}><span>{title(row.category)}</span><i style={{width:`${Math.min(100,100*row.total/Math.max(1,...data.breakdown.map((r:Item)=>r.total)))}%`}}/><b>{row.total}</b></button>)}</div></Card>
 <Card className="padded"><h2>Guest recovery</h2><p className="muted">Operational events · {data?.source||'Loading'}</p><div className="insight-stat"><strong>{duration(m.recoverySeconds??m.avg_recovery_seconds)}</strong><span>Average time to guest confirmation</span></div><div className="insight-stat"><strong>{m.reopened??0}</strong><span>Reopened guest cases</span></div></Card></div></>;
}
export default function Desk(){
 const initial:Page=location.pathname==='/field'?'Field work':location.pathname==='/cases'?'Cases':location.pathname==='/playbooks'?'Playbooks':location.pathname==='/insights'?'Insights':'Overview';
 const [page,setPage]=useState<Page>(initial);const [info,setInfo]=useState<Item>();const [data,setData]=useState<Item>();
 const [auth,setAuth]=useState(false);const [checked,setChecked]=useState(false);const [error,setError]=useState('');const [toast,setToast]=useState('');
 const [filter,setFilter]=useState('All cases');const [query,setQuery]=useState('');const [selected,setSelected]=useState('204');const [caseId,setCaseId]=useState('');
 const [teach,setTeach]=useState(false);const [qr,setQr]=useState(false);const [showActivity,setShowActivity]=useState(false);
 const [qrUnit,setQrUnit]=useState('206');const [profile,setProfile]=useState(false);const [busy,setBusy]=useState(false);
 const field=initial==='Field work'&&location.pathname==='/field';
 const reload=useCallback(async()=>{
  try{
   const snapshot=await api(field?'/field':'/desk');setData(snapshot);setAuth(true);setError('');
  }catch(e){
   if(/sign in|access/i.test((e as Error).message)){setAuth(false);setData(undefined);}
   else setError((e as Error).message);
  }finally{setChecked(true);}
 },[field]);
 useEffect(()=>{void api('/info').then(setInfo).catch(e=>setError(e.message));void reload();},[reload]);
 useEffect(()=>{if(!auth)return;const poll=setInterval(()=>void reload(),1100);return()=>clearInterval(poll);},[auth,reload]);
 useEffect(()=>{if(!toast)return;const timeout=setTimeout(()=>setToast(''),4000);return()=>clearTimeout(timeout);},[toast]);
 const navigate=(target:Page)=>{setPage(target);setQuery('');setFilter('All cases');setProfile(false);};
 async function run(path:string,body:Item,msg:string){try{await api(path,body);await reload();setToast(msg);}catch(e){setToast((e as Error).message);}}
 if(error&&!data)return <div className="login"><Card className="padded"><h1>Relay</h1><p role="alert">{error}</p><button className="primary" onClick={()=>void reload()}>Retry</button></Card></div>;
 if(!checked||!info)return <main className="login" aria-live="polite">Loading Relay…</main>;
 if(!auth||!data)return <Login demo={info.demo} field={field} done={()=>void reload()}/>;
 const cases:Item[]=data.cases||[],tasks:Item[]=data.tasks||[], units:Item[]=data.units||[];
 const waiting=cases.filter(c=>c.status==='waiting_confirmation').length;
 const isOverdue=(c:Item)=>c.status!=='resolved'&&c.next_update&&Date.parse(c.next_update)<Date.now();
 const open=cases.filter(c=>c.status!=='resolved');
 const queue=cases.filter(c=>filter==='Open'?c.status!=='resolved':filter==='Needs attention'?c.human||isOverdue(c):filter==='Resolved'?c.status==='resolved':true)
  .filter(c=>!query||[c.title,c.label,title(c.category)].join(' ').toLowerCase().includes(query.toLowerCase()));
 const suggested=data.suggestions?.[0];
 const linked=data.links?.find((link:Item)=>units.some(u=>u.label===selected&&(u.status==='linked'||u.status==='restored'))) || data.links?.[0];
 const selectedUnit=units.find(u=>u.label===selected);
 const selectUnit=(unit:string)=>setSelected(unit);
 const qrLink='/guest/'+encodeURIComponent(qrUnit);
 const subtitle={Overview:'Track guest issues, shared incidents, and the teams resolving them.',Cases:'Review guest reports and follow every case through to resolution.','Field work':'Coordinate repairs, site checks, and guest requests.',Playbooks:'Review and teach the rules your team uses to handle guest issues.',Insights:'See where guests wait and which fixes work.'}[page];
 const operator=data.actor.role==='operator';
 return <div className="shell">
 <aside className="sidebar"><a href="/" className="brand"><img src="/relay.svg" alt=""/><strong>relay<span>.</span></strong></a>
 <div className="side-property"><div className="side-building"><Building2 size={18}/></div><div><strong>{data.property?.name||'Field workspace'}</strong><small>{data.property?.city||'Lindenhof Apartments'}</small></div><ChevronDown size={14}/></div>
 <nav aria-label="Operations">{pages.filter(([label])=>!field||label==='Field work').map(([label,Icon])=><button className={page===label?'nav-link current':'nav-link'} onClick={()=>navigate(label)} aria-label={label} title={label} key={label}><Icon size={18}/><span>{label}</span>{label==='Cases'&&<em>{open.length}</em>}</button>)}</nav>
 <div className="side-end">{operator&&!field&&<button className="nav-link" onClick={()=>{setQrUnit('206');setQr(true);}}><QrCode size={18}/><span>Guest QR codes</span></button>}
 <button className="profile" onClick={()=>setProfile(!profile)} aria-expanded={profile}><span className="avatar">{data.actor.name.split(' ').map((x:string)=>x[0]).slice(0,2).join('')}</span><span><strong>{data.actor.name}</strong><small>{data.actor.team}</small></span><ChevronDown size={14}/></button>
 {profile&&<div className="profile-menu"><a href={field?'/':'/field'}>{field?'Operations workspace':'Open field workspace'} <ArrowUpRight size={14}/></a>{info.demo&&<button onClick={()=>{setAuth(false);setProfile(false);}}>Switch demo user</button>}</div>}</div>
 </aside>
 <main className="workspace"><div className="topbar"><span><span className="crumb-icon"><Layers size={14}/></span> {field?'Staff':'Operations'} <ChevronRight size={12}/> <b>{page}</b></span><div><span className="live"><i/> Live workspace</span>{operator&&!field&&<button className="icon-button" title="Recent activity" onClick={()=>setShowActivity(true)}><Bell size={18}/></button>}</div></div>
 <div className="content">
 <header className="page-heading"><div><h1>{page==='Overview'?'Operations overview':page==='Field work'&&field?'My work':page}</h1><p>{subtitle}</p></div><div className="button-row">
 {page==='Overview'&&<button className="secondary" onClick={()=>setQr(true)}><QrCode size={17}/> Guest QR</button>}
 {operator&&!field&&['Overview','Playbooks'].includes(page)&&<button className="primary" onClick={()=>setTeach(true)}><AudioLines size={17}/> Teach a rule</button>}
 </div></header>
 {page==='Overview'&&<>
 <div className="metrics"><Metric icon={Layers} label="Open cases" value={open.length} caption="Across this property" color="lavender"/><Metric icon={CircleAlert} label="Needs attention" value={open.filter(c=>c.human||isOverdue(c)).length+(suggested?1:0)} caption="Operator decisions or overdue" color="amber"/><Metric icon={Wrench} label="Active field tasks" value={tasks.filter(t=>!['waiting','complete'].includes(t.status)).length} caption="Ready or in progress" color="mint"/><Metric icon={MessageSquare} label="Awaiting guest" value={waiting} caption="Confirmation pending" color="lime"/></div>
 <div className="overview-grid"><Card className="building-card"><header className="card-head"><div><h2>Building activity</h2><p><MapPin size={14}/> {data.property.name}</p></div><span className="building-live"><i/> Live</span></header>
 <Building units={units.map(u=>({label:u.label,status:u.status}))} selected={selected} onSelect={selectUnit}/>
 <footer className="building-footer"><div className="legend"><span><i className="lg-quiet"/>Quiet</span><span><i className="lg-report"/>Reported</span><span><i className="lg-link"/>Linked</span><span><i className="lg-restored"/>Restored</span></div>
 <button className="text-button" onClick={()=>{setQrUnit(selected);setQr(true);}}><QrCode size={15}/> Apartment {selected}</button></footer>
 </Card>
 <Card className="signals"><header className="card-head"><div><h2>Incident signals</h2><p>Evidence from this property</p></div><Radio size={20}/></header>
 {suggested?<div className="signal-callout"><div className="signal-title"><div className="metric-icon amber"><Link2 size={19}/></div><div><strong>Possible shared outage</strong><small>Rule v{suggested.version} matched</small></div></div>
 <p>{suggested.units.length} independent reports point to the same equipment.</p><ul><li><DoorOpen size={15}/> Apartments {suggested.units.join(' and ')}</li><li><Cable size={15}/> {suggested.gateway}</li><li><Clock3 size={15}/> {suggested.interval} minutes apart</li></ul>
 <button disabled={busy} className="primary" onClick={()=>{setBusy(true);void run('/incidents/link',{caseId:suggested.caseId,ruleId:suggested.ruleId,taskId:suggested.task_id},'Expanded the existing repair · '+suggested.team).finally(()=>setBusy(false));}}><Link2 size={16}/> Link to existing repair</button></div>
 :linked?<div className="signal-callout shared"><div className="signal-title"><div className="metric-icon lime"><Link2 size={19}/></div><div><strong>Shared repair</strong><small>One incident, individual guest cases</small></div></div>
 {tasks.filter(t=>t.incident_id===linked.incident_id).map(t=><div key={t.id} className="signal-task"><div><strong>{t.title}</strong><small>{t.team} · {t.units.join(' + ')}</small></div><Badge value={t.status}/></div>)}
 <button className="secondary" onClick={()=>navigate('Field work')}>View field work <ChevronRight size={15}/></button></div>
 :<div className="signal-placeholder"><div className="metric-icon lavender"><Radio size={20}/></div><strong>{selectedUnit?.status==='reported'?'An investigation is open':'No matching outage reports'}</strong><p>{selectedUnit?.status==='reported'?'Apartment '+selected+' is reporting a connection problem. Relay is looking for other reports on '+selectedUnit.gateway+'.':'Related reports will show here when they share equipment and match an active playbook.'}</p></div>}
 <div className="signal-rule"><ListChecks size={16}/><span><strong>Shared Wi-Fi reports</strong><small>{data.rule?'Rule v'+data.rule.version+' · '+data.rule.spec.team:'No rule published'}</small></span><button className="icon-button" title="Open playbooks" onClick={()=>navigate('Playbooks')}><ChevronRight size={17}/></button></div></Card></div>
 <Card><header className="card-head"><div><h2>Recent cases</h2><p>Guest conversations and next actions</p></div><button className="text-button" onClick={()=>navigate('Cases')}>All cases <ChevronRight size={16}/></button></header><CaseTable cases={cases.slice(0,5)} onCase={setCaseId}/></Card>
 </>}
 {page==='Cases'&&<Card><header className="card-head case-filters"><div className="case-tabs">{['All cases','Open','Needs attention','Resolved'].map(f=><button key={f} onClick={()=>setFilter(f)} className={f===filter?'active':''}>{f}</button>)}</div><label className="search"><Search size={16}/><input aria-label="Search cases" placeholder="Search cases" value={query} onChange={e=>setQuery(e.target.value)}/></label></header><CaseTable cases={queue} onCase={setCaseId}/></Card>}
 {page==='Field work'&&<div className="task-grid">{tasks.map(t=><TaskRow key={t.id} task={t} actor={data.actor} workers={data.workers} run={run}/>)}{!tasks.length&&<Card className="padded">No tasks available for this team.</Card>}</div>}
 {page==='Playbooks'&&<div className="two-columns"><Card className="padded"><div className="task-top"><div className="metric-icon lavender"><Wifi size={19}/></div><h2>Shared Wi-Fi reports</h2><Badge value={data.rule?'Active':'Draft'}/></div>
 {data.rule&&<><p>When {data.rule.spec.minUnits} apartments on the same gateway report a Wi-Fi problem within {data.rule.spec.windowMinutes} minutes.</p><div className="signal-task"><div><strong>{data.rule.spec.fieldAction}</strong><small>{data.rule.spec.team} · Version {data.rule.version}</small></div></div><p className="quote">{data.rule.spec.guestMessage}</p></>}
 <button className="primary" onClick={()=>setTeach(true)}><AudioLines size={16}/> Teach a rule</button></Card><Card className="padded"><h2>Published versions</h2><div className="timeline">{data.rules.map((r:Item)=><p key={r.id}><b>v{r.version}</b> {r.spec.team} · {r.spec.minUnits} apartments in {r.spec.windowMinutes} min</p>)}</div></Card></div>}
 {page==='Insights'&&<Insights onFilter={q=>{navigate('Cases');setQuery(q);}}/>}
 </div></main>
 {teach&&<Teach data={{...data,demo:info.demo}} close={()=>setTeach(false)} done={message=>{setTeach(false);setToast(message);void reload();}}/>}
 {caseId&&<CasePanel key={caseId} caseId={caseId} data={data} close={()=>setCaseId('')} run={run}/>}
 {qr&&<Dialog heading="Guest QR code" close={()=>setQr(false)}><div className="qr-content"><label className="form-label">Apartment<select value={qrUnit} onChange={e=>setQrUnit(e.target.value)}>{units.map(u=><option key={u.id} value={u.id}>{u.label}</option>)}</select></label>
 <img src={'/api/qr/'+encodeURIComponent(qrUnit)} alt={'QR pointer to apartment '+qrUnit}/><p>Scan to open guest support for apartment {qrUnit}.</p><div className="button-row"><a className="primary" href={qrLink} target="_blank" rel="noreferrer">Open guest page <ArrowUpRight size={15}/></a><a className="secondary" href={'/api/qr/'+encodeURIComponent(qrUnit)} download={'relay-'+qrUnit+'.png'}><ArrowDown size={16}/> Download PNG</a></div></div></Dialog>}
 {showActivity&&<Dialog heading="Recent activity" close={()=>setShowActivity(false)} wide><div className="timeline">{data.events.slice(0,30).map((e:Item)=><p key={e.id}><span>{clock(e.created)}</span>{e.description} · {e.actor}</p>)}</div></Dialog>}
 {toast&&<div className="toast" role="status"><span>{toast}</span><button className="icon-button" title="Dismiss message" onClick={()=>setToast('')}><X size={16}/></button></div>}
 </div>;
}
