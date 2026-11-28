import {first,type Db} from './db';
import {activeRule,matches,PROPERTY} from './workflow';
import {partnerStatus} from './partners';
export async function desk(d:Db){
 const property=await first(d,'SELECT * FROM properties WHERE id=$1',[PROPERTY]);
 const cases=await d.rows(`SELECT c.*,u.label,COALESCE((SELECT i.id FROM incident_cases ic JOIN incidents i ON i.id=ic.incident_id WHERE ic.case_id=c.id AND i.state<>'superseded' LIMIT 1),'') AS incident FROM cases c JOIN units u ON u.id=c.unit_id WHERE u.property_id=$1 ORDER BY (c.status='resolved'), c.opened DESC`,[PROPERTY]);
 const units=await d.rows(`SELECT u.id,u.label,a.name AS gateway FROM units u LEFT JOIN coverage cv ON cv.unit_id=u.id LEFT JOIN assets a ON a.id=cv.asset_id WHERE u.property_id=$1 ORDER BY u.label`,[PROPERTY]);
 const links=await d.rows('SELECT l.id,l.incident_id,l.case_id,l.rule_id FROM links l JOIN rules r ON r.id=l.rule_id WHERE active AND r.property_id=$1',[PROPERTY]);
 const positions=units.map(u=>{
  const active=cases.find(c=>c.unit_id===u.id&&c.status!=='resolved'&&c.category==='wifi');
  const restored=cases.find(c=>c.unit_id===u.id&&c.status==='resolved'&&links.some(l=>l.incident_id===c.incident));
  const linked=active&&links.some(l=>l.incident_id===active.incident);
  return {...u,status:active?(linked?'linked':'reported'):restored?'restored':'quiet'};
 });
 const tasks=await d.rows(`SELECT t.*,i.title AS incident_title,w.name AS worker,ARRAY(SELECT u.label FROM task_units tu JOIN units u ON u.id=tu.unit_id WHERE tu.task_id=t.id ORDER BY u.label) AS units,ARRAY(SELECT requires_id FROM dependencies WHERE task_id=t.id) AS requires FROM tasks t JOIN incidents i ON i.id=t.incident_id JOIN incident_properties ip ON ip.incident_id=i.id LEFT JOIN workers w ON w.id=t.worker_id WHERE i.state<>'superseded' AND ip.property_id=$1 ORDER BY (t.status='complete'),t.due`,[PROPERTY]);
 const events=await d.rows('SELECT * FROM events WHERE property_id=$1 ORDER BY created DESC LIMIT 80',[PROPERTY]);
 const rules=await d.rows('SELECT * FROM rules WHERE property_id=$1 ORDER BY version DESC',[PROPERTY]);
 const workers=await d.rows('SELECT * FROM workers WHERE property_id=$1 ORDER BY name',[PROPERTY]);
 const issues=await d.rows("SELECT kind,state,count(*)::int AS total FROM outbox WHERE state IN ('pending','retry','unknown') GROUP BY kind,state");
 return {property,cases,units:positions,tasks,events,rules,links,workers,issues,suggestions:await matches(d),rule:await activeRule(d),partners:partnerStatus(),now:new Date().toISOString()};
}
export async function caseDetail(d:Db,id:string){
 const c=await first(d,'SELECT c.* FROM cases c JOIN units u ON u.id=c.unit_id WHERE c.id=$1 AND u.property_id=$2',[id,PROPERTY]);if(!c)return null;
 const messages=await d.rows('SELECT m.* FROM case_messages cm JOIN messages m ON m.id=cm.message_id WHERE cm.case_id=$1 ORDER BY m.created,m.id',[id]);
 const events=await d.rows('SELECT * FROM events WHERE case_id=$1 OR incident_id IN (SELECT incident_id FROM incident_cases WHERE case_id=$1) ORDER BY created DESC',[id]);
 const facts=await first(d,`SELECT u.label AS apartment,p.name AS property,ARRAY(SELECT a.name FROM coverage cv JOIN assets a ON a.id=cv.asset_id WHERE cv.unit_id=u.id) AS gateways
  FROM units u JOIN properties p ON p.id=u.property_id WHERE u.id=$1`,[c.unit_id]);
 const related=await d.rows(`SELECT i.id,i.title,i.state,t.title AS task,t.team,t.status
  FROM incident_cases ic JOIN incidents i ON ic.incident_id=i.id LEFT JOIN tasks t ON t.incident_id=i.id
  WHERE ic.case_id=$1 AND i.state<>'superseded' ORDER BY t.due`,[id]);
 return {case:c,messages,events,facts,related};
}
