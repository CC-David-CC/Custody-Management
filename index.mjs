const escape = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function select(label,name,rows) {
  return '<label>'+escape(label)+'<select name="'+name+'" required>'+rows.map(([id,text])=>
    '<option value="'+escape(id)+'">'+escape(text)+'</option>').join('')+'</select></label>';
}
function input(label,name) {
  return '<label>'+escape(label)+'<input required maxlength="1000" name="'+name+'"></label>';
}
function form(action,fields,ids={}) {
  const hidden=Object.entries(ids).map(([key,id])=>'<input type="hidden" name="'+key+'" value="'+escape(id)+'">').join('');
  return '<form data-command="'+action+'">'+hidden+fields+'<button>'+action+'</button></form>';
}
function render(state) {
  const {facilities,incidents,episodes}=state;
  const names=new Map(facilities.map(f=>[f.id,f.name]));
  const staffed=new Set(facilities.filter(f=>f.staffed).map(f=>f.id));
  const choices=facilities.map(f=>[f.id,f.name]);
  let html='';
  if (incidents.length && choices.length) {
    html+='<section><h3>Refer for admission</h3>';
    for (const order of state.orders.filter(o=>o.purpose==='admission')) {
      html+='<p>Issued admission order · Incident '+escape(order.incident)+' · '+escape(order.person)+'</p>'+
        form('Refer',select('Receiving facility','facility',choices),{incident:order.incident,order:order.id,person:order.person});
    }
    html+='<details><summary>Enter a referral by reference</summary>'+form('Refer',select('Assigned incident','incident',incidents.map(i=>[i.id,i.title]))+
      input('WorldOS person account ID','person')+select('Receiving facility','facility',choices)+input('Admission order reference','order'))+'</details></section>';
  }
  html+='<h3>Referrals and admissions</h3>';
  if (!episodes.length) html+='<p>No referrals for this desk.</p>';
  for (const e of episodes) {
    const site=id=>escape(names.get(id) ?? id);
    const owner=e.released_at ? 'Released' : e.responsible ? site(e.responsible) : e.admitted === false ? 'Referring desk' : 'Referring desk pending admission';
    html+='<article data-episode="'+escape(e.id)+'"><h4>Incident '+escape(e.incident)+' · '+escape(e.person)+'</h4>'+
      '<dl><dt>Responsible now</dt><dd>'+owner+'</dd><dt>Outstanding action</dt><dd>'+escape(e.outstanding)+'</dd>'+
      '<dt>Last update</dt><dd>'+escape(e.last_action)+' · '+escape(e.last_at)+'</dd></dl>';
    const ids={episode:e.id};
    if (e.admitted===null && staffed.has(e.facility)) {
      html+='<p>Referral to '+site(e.facility)+' · Order '+escape(e.order_ref)+'</p>'+
        form('Admit',input('Admission decision','reason'),ids)+form('Decline admission',input('Reason for declining','reason'),ids);
    }
    if (e.transfer) {
      html+='<p>Requested transfer from '+site(e.sender)+' to '+site(e.receiver)+'</p>';
      if (e.job_reason) html+='<p>Logistics decision · '+escape(e.job_reason)+'</p>';
      if (staffed.has(e.receiver)) {
        const offer={...ids,transfer:e.transfer};
        html+=form('Refuse transfer',input('Reason for refusal','reason'),offer)+form('Accept transfer',input('Receiving decision','reason'),offer);
      }
    }
    if (staffed.has(e.responsible)) {
      html+=form('Assign housing',input('Placement','housing'),ids)+form('Receive item',input('Item description','description'),ids);
      const held=e.items.filter(i=>i.receipt===null);
      if (held.length) html+=form('Return item',select('Held item','item',held.map(i=>[i.id,i.description]))+input('Return receipt','receipt'),ids);
      html+=form('Record visit',input('Visitor','visitor'),ids);
      const other=choices.filter(([id])=>id!==e.responsible);
      if (!e.transfer && !e.returning_job && other.length) html+=form('Request transfer',select('Receiving facility','receiver',other)+input('Transfer reason','reason'),ids);
      if (!e.transfer && !e.returning_job) {
        const orders=state.orders.filter(o=>o.purpose==='release' && o.episode===e.id);
        if (orders.length) html+=form('Release',select('Issued release order','order',orders.map(o=>[o.id,o.id])),ids);
        else html+='<p>Awaiting a release order from Legal Case Management.</p>';
      }
    }
    html+='<details><summary>Episode history</summary><ol>'+e.history.map(h=>{
      const r=h.result;
      const detail=[r.housing,r.visitor,r.description,r.receipt,r.reason,r.authority].filter(Boolean).join(' · ');
      return '<li>'+escape(h.kind)+' · '+escape(h.committed_at)+(detail?' · '+escape(detail):'')+'</li>';
    }).join('')+'</ol></details></article>';
  }
  return html;
}
export function mount(host) {
  const root=document.createElement('section');
  root.className='window-content custody-management';
  root.innerHTML='<h2>Custody Management</h2><nav></nav><output role="status"></output><main></main>';
  const status=root.querySelector('output'), content=root.querySelector('main'), nav=root.querySelector('nav');
  const subject=host.session()?.public?.sub;
  let agency='',closed=false,busy=false;
  const events=new AbortController(), attempts=new WeakMap();
  async function request(operation,data={}) {
    if (host.session()?.public?.sub!==subject || host.session()?.public?.kind!=='registered') throw Error('Sign in to use a custody desk.');
    const ctx=await host.storage.accountFileContext();
    const result=await ctx.files.request(operation,{resource:'custody-management',agency,...data});
    if (closed || !ctx.valid() || host.session()?.public?.sub!==subject) throw Error('Reopen Custody Management in the current account.');
    if (result.error) throw Error(result.error);
    return result;
  }
  async function refresh() { content.innerHTML=render(await request('state')); }
  async function run(action) {
    if (busy) return;
    busy=true;root.inert=true;root.setAttribute('aria-busy','true');
    try { await action(); } catch(error) { status.textContent=error.message; }
    finally { busy=false;root.inert=false;root.setAttribute('aria-busy','false'); }
  }
  root.addEventListener('change', e=>{
    if(e.target.name==='agency') run(async()=>{agency=e.target.value;content.replaceChildren();status.textContent='';if (agency) await refresh();});
  },{signal:events.signal});
  root.addEventListener('click', e=>{
    if (agency && e.target.closest('[data-overview]')) run(async()=>{
      const {showIncidentOverview}=await import('./incident-overview.mjs');
      await showIncidentOverview(root,()=>request('overview',{resource:'worldos-public-safety'}));
    });
    if (agency && e.target.closest('[data-refresh]')) run(refresh);
  },{signal:events.signal});
  root.addEventListener('submit', e=>{
    e.preventDefault();const f=e.target;
    run(async()=>{
      const data=Object.fromEntries(new FormData(f)), signature=JSON.stringify(data);
      let attempt=attempts.get(f);
      if (!attempt || attempt.signature!==signature) {
        attempt={signature,id:crypto.randomUUID()};attempts.set(f,attempt);
      }
      await request('command',{action:f.dataset.command,data,mutation:attempt.id});
      await refresh();status.textContent=f.dataset.command+' saved.';
    });
  },{signal:events.signal});
  const ready=run(async()=>{
    const {desks}=await request('desks');
    if (!desks.length) {status.textContent='No custody desk for this account.';return;}
    const options=desks.map(d=>[d.id,d.name+' · '+d.mode]);
    agency=desks.length===1 ? desks[0].id : '';
    if (!agency) options.unshift(['','Choose a jurisdiction']);
    nav.innerHTML=select('Jurisdiction','agency',options)+' <button type="button" data-refresh>Refresh</button> <button type="button" data-overview>Incident overview</button>';
    if (agency) await refresh();
  });
  return {element:root,ready,dispose(){closed=true;events.abort();root.remove();}};
}
