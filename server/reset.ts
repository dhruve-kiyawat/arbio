import {connect,transaction,close} from './db';
import {demoMode,seed} from './seed';
if(!demoMode||process.env.DATABASE_URL)throw Error('Demo reset is available only for the local embedded fixture database. Stop the server before resetting.');
await connect();await transaction(async d=>{await d.rows('TRUNCATE properties,teams,reservations,sessions,incidents,outbox,commands CASCADE');await seed(d);});await close();console.log('Demo reset. Apartment 204 has an open report.');
