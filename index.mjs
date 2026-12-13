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
  if (!choices.length) html+='<p>No receiving facilities are listed for this jurisdiction.</p>';
  else if (!incidents.length) html+='<p>No eligible incidents for referral. If you are an officer, check your shift and assigned incidents in Police Dispatch, then refresh here.</p>';
  html+='<h3>Referrals and admissions</h3>';
  if (!episodes.length) html+='<p>No referrals for this desk.</p>';
  for (const e of episodes) {
    const site=id=>escape(names.get(id) ?? id);
    const owner=e.released_at ? 'Released' : e.responsible ? site(e.responsible) : e.admitted === false ? 'Referring desk' : 'Referring desk pending admission';
    html+='<article data-episode="'+escape(e.id)+'"><h4>Incident '+escape(e.incident)+' · '+escape(e.person)+'</h4>'+
      '<dl><dt>Responsible now</dt><dd>'+owner+'</dd><dt>Outstanding action</dt><dd>'+escape(e.outstanding)+'</dd>'+
      '<dt>Last update</dt><dd>'+escape(e.last_action)+' · '+escape(e.last_at)+'</dd></dl>';
    const ids={episode:e.id};
    const open=e.admitted===true && !e.released_at;
    if (e.admitted===null && !e.released_at && staffed.has(e.facility)) {
      html+='<p>Referral to '+site(e.facility)+' · Order '+escape(e.order_ref)+'</p>'+
        form('Admit',input('Admission decision','reason'),ids)+form('Decline admission',input('Reason for declining','reason'),ids);
    }
    if (e.transfer) {
      html+='<p>Requested transfer from '+site(e.sender)+' to '+site(e.receiver)+'</p>';
      if (e.job_reason) html+='<p>Logistics decision · '+escape(e.job_reason)+'</p>';
      if (open && staffed.has(e.receiver) && e.responsible===e.sender) {
        const offer={...ids,transfer:e.transfer};
        html+=form('Refuse transfer',input('Reason for refusal','reason'),offer);
        if (e.job_accepted===true && e.transport_job && e.transport_stage==='arrived') {
          html+=form('Accept transfer',input('Receiving decision','reason'),offer);
        } else if (e.job_accepted===false) html+='<p>Logistics declined the transport. Acceptance is unavailable.</p>';
        else html+='<p>Acceptance requires a confirmed arrival. Refresh when transport is complete.</p>';
      }
    }
    if (open && staffed.has(e.responsible)) {
      html+=form('Assign housing',input('Placement','housing'),ids)+form('Receive item',input('Item description','description'),ids);
      const held=e.items.filter(i=>i.receipt===null);
      if (held.length) html+=form('Return item',select('Held item','item',held.map(i=>[i.id,i.description]))+input('Return receipt','receipt'),ids);
      html+=form('Record visit',input('Visitor','visitor'),ids);
      const other=choices.filter(([id])=>id!==e.responsible);
      if (!e.transfer && !e.returning_job && other.length) html+=form('Request transfer',select('Receiving facility','receiver',other)+input('Transfer reason','reason'),ids);
      if (!e.transfer && !e.returning_job) {
        const orders=state.orders.filter(o=>o.purpose==='release' && o.episode===e.id);
        if (held.length) html+='<p>Record a return receipt for every held item before release.</p>';
        else if (orders.length) html+=form('Release',select('Issued release order','order',orders.map(o=>[o.id,o.id])),ids);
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
  const user=host.session()?.public;
  const subject=user?.kind==='registered' ? user.sub : null;
  const events=new AbortController(), attempts=new WeakMap();
  const desktop=host.desktop;
  const portal=typeof desktop?.launch==='function' ? '<button type="button" data-portal>Public Safety Portal</button>' : '';
  const roles='Access requires a facility staff or officer role.';
  const dispose=()=>{closed=true;events.abort();root.remove();};
  let agency='',desks=[],closed=false,busy=false,expired=false;
  if (!subject) {
    status.textContent='Sign in to use a custody desk. '+roles;
    content.innerHTML='<p>Choose Session → Sign in, then reopen Apps → Public Safety → Custody Management.</p>'+
      '<p>For a community report or receipt, use the Public Safety Portal.</p>';
    if (typeof desktop?.closePopups==='function' && typeof desktop.showStatus==='function') {
      nav.innerHTML='<button type="button" data-account>Account options</button>';
    }
    nav.innerHTML+=portal;
  }
  root.addEventListener('click',e=>{
    const account=e.target.closest('[data-account]');
    if (!subject && account) {
      desktop.closePopups();
      desktop.showStatus('account',account);
    }
    if (portal && e.target.closest('[data-portal]')) desktop.launch('public-safety-portal');
  },{signal:events.signal});
  if (!subject) return {element:root,ready:Promise.resolve(),dispose};

  function currentSession(contextValid=true) {
    const current=host.session()?.public;
    if (closed || expired) return false;
    if (contextValid && current?.kind==='registered' && current.sub===subject) return true;
    expired=true;agency='';desks=[];
    nav.replaceChildren();content.replaceChildren();
    root.querySelector('[data-incident-overview]')?.remove();
    status.textContent='Sign in and reopen Custody Management in the current account.';
    return false;
  }
  function checkSession(contextValid) {
    if (!currentSession(contextValid)) throw Error(status.textContent);
  }
  async function request(operation,data={}) {
    checkSession();
    const ctx=await host.storage.accountFileContext();
    checkSession(!!ctx?.valid());
    try {
      const result=await ctx.files.request(operation,{resource:'custody-management',agency,...data});
      if (result.error) throw Error(result.error);
      return result;
    } finally {
      checkSession(!!ctx?.valid());
    }
  }
  async function run(action) {
    if (busy || closed || expired) return;
    busy=true;nav.inert=content.inert=true;root.setAttribute('aria-busy','true');
    try { checkSession();await action(); }
    catch (error) {
      if (currentSession()) status.textContent=error?.message || 'The request could not be completed.';
    } finally {
      busy=false;nav.inert=content.inert=false;root.setAttribute('aria-busy','false');
    }
  }
  async function refresh(saved='') {
    status.textContent=saved ? saved+' saved. Updating the desk…' : 'Loading the desk…';
    try {
      const state=await request('state');
      checkSession();
      content.innerHTML=render(state);
      status.textContent=saved ? saved+' saved.' : 'Desk updated.';
    } catch (error) {
      content.replaceChildren();
      if (saved) throw Error(saved+' saved. Refresh to see the result.');
      throw Error('Couldn’t load the desk. Use Refresh to try again.');
    }
  }
  async function choose(id) {
    const desk=desks.find(d=>d.id===id);
    agency=desk?.id || '';
    content.replaceChildren();
    nav.querySelector('[data-refresh]').disabled=!agency;
    nav.querySelector('[data-overview]').disabled=!agency;
    if (agency) await refresh();
    else status.textContent='Choose a jurisdiction to open your desk.';
  }
  async function loadDesks() {
    status.textContent='Loading your desks…';
    nav.replaceChildren();
    try {
      const result=await request('desks');
      checkSession();
      if (!Array.isArray(result.desks)) throw Error();
      desks=result.desks;
    } catch (error) {
      if (!expired && !closed) nav.innerHTML='<button type="button" data-desks>Retry</button>';
      throw Error('Couldn’t load your desks. Try again.');
    }
    if (!desks.length) {
      status.textContent='No desks for this app. '+roles+' Check the signed-in account or ask your agency administrator.';
      nav.innerHTML='<button type="button" data-desks>Check again</button>'+portal;
      return;
    }
    const options=desks.map(d=>[d.id,d.name+' · '+d.mode]);
    if (desks.length>1) options.unshift(['','Choose a jurisdiction']);
    nav.innerHTML=select('Jurisdiction','agency',options)+' <button type="button" data-refresh>Refresh</button> <button type="button" data-overview>Incident overview</button>';
    await choose(desks.length===1 ? desks[0].id : '');
  }
  root.addEventListener('change',e=>{
    if (e.target.name==='agency') run(()=>choose(e.target.value));
  },{signal:events.signal});
  root.addEventListener('click',e=>{
    if (!agency && !desks.length && e.target.closest('[data-desks]')) run(loadDesks);
    if (agency && e.target.closest('[data-refresh]')) run(refresh);
    if (agency && e.target.closest('[data-overview]')) run(async()=>{
      const {showIncidentOverview}=await import('./incident-overview.mjs');
      checkSession();
      await showIncidentOverview(root,()=>request('overview',{resource:'worldos-public-safety'}));
    });
  },{signal:events.signal});
  root.addEventListener('submit',e=>{
    e.preventDefault();
    const f=e.target;
    if (!agency || !content.contains(f) || !f.dataset.command) return;
    run(async()=>{
      const action=f.dataset.command, data=Object.fromEntries(new FormData(f));
      const signature=JSON.stringify([agency,action,data]);
      let attempt=attempts.get(f);
      if (!attempt || attempt.signature!==signature) {
        attempt={signature,id:crypto.randomUUID()};attempts.set(f,attempt);
      }
      status.textContent='Saving…';
      await request('command',{action,data,mutation:attempt.id});
      // A confirmed command is complete even if its subsequent read fails.
      content.replaceChildren();
      await refresh(action);
    });
  },{signal:events.signal});
  return {element:root,ready:run(loadDesks),dispose};
}
