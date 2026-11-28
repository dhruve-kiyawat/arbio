import { createRoot } from 'react-dom/client';
import Guest from './Guest';
import Desk from './Desk';
import './style.css';
const guest = /^\/(guest|stay)\//.test(location.pathname);
createRoot(document.getElementById('root')!).render(guest ? <Guest /> : <Desk />);
