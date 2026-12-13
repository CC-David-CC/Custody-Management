import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setImmediate as tick} from 'node:timers/promises';
import {mount} from '../index.mjs';

// Exercise the mounted browser adapter with synthetic responses only.
const subject='fixture-person';
const site={id:'A',name:'Fixture <agency>',mode:'training'};
const one={desks:[site]};
const read='state',resource='custody-management';
const action='Admit',fields={episode:'demo',reason:'Example'};
const state={
  facilities:[{id:'to',name:'Fixture',staffed:true}],incidents:[],orders:[],
  episodes:[{id:'demo',facility:'to',admitted:null,history:[]}]
};
class Element {
  events={}; nodes={}; attrs={}; innerHTML=''; textContent='';
  addEventListener(type,fn,options) {
    (this.events[type]??=[]).push(fn);
    options.signal.addEventListener('abort',()=>{this.events[type]=[];});
  }
  send(type,target) {for (const fn of this.events[type]) fn({target,preventDefault(){}});return tick();}
  querySelector(key) {return this.nodes[key]??=new Element();}
  contains(form) {return !!this.innerHTML && form===this.form;}
  setAttribute(k,v) {this.attrs[k]=v;}
  replaceChildren() {this.innerHTML='';this.form=null;}
  remove() {this.removed=true;}
}
globalThis.document={createElement:()=>new Element()};
globalThis.FormData=class {constructor(form){return Object.entries(form.values);}};

function open(t,replies,{guest=false,context,desktop}={}) {
  const calls=[],links=[];
  const user={sub:subject,kind:guest?'anonymous':'registered'};
  const access={valid:()=>user.sub===subject,files:{
    async request(op,args) {
      calls.push([op,args]);
      const value=await replies.shift();
      if (value instanceof Error) throw value;
      return value;
    }
  }};
  const app=mount({
    session:()=>({public:user}),
    storage:{accountFileContext:async()=>{await context;return access;}},
    desktop:desktop??{showStatus:(...args)=>links.push(args),closePopups:()=>links.push('closed'),launch:(...args)=>links.push(args)}
  });
  t.after(app.dispose);
  const root=app.element,status=root.querySelector('output'),nav=root.querySelector('nav'),content=root.querySelector('main');
  const click=key=>{
    const button={closest:s=>s==='[data-'+key+']'?button:null};
    return root.send('click',button);
  };
  const choose=value=>root.send('change',{name:'agency',value});
  const submit=form=>root.send('submit',form);
  return {...app,root,calls,links,content,status,nav,user,access,click,choose,submit,ops:()=>calls.map(([op])=>op)};
}

test('guest account options use the host, and Portal receives no context',async t=>{
  const u=open(t,[],{guest:true});
  await u.ready;
  assert.match(u.status.textContent,/Sign in/);
  assert.match(u.nav.innerHTML,/Account options/);
  await u.click('account');await u.click('portal');
  assert.equal(u.links[0],'closed');
  assert.equal(u.links[1][0],'account');
  assert.deepEqual(u.links[2],['public-safety-portal']);
  const fallback=open(t,[],{guest:true,desktop:{}});
  await fallback.ready;
  assert.match(fallback.content.innerHTML,/Session → Sign in/);
  assert.doesNotMatch(fallback.nav.innerHTML,/<button/);
  assert.deepEqual([...u.ops(),...fallback.ops()],[]);
});

test('loading, failed read, no desks and explicit jurisdiction choice are distinct',async t=>{
  const pending=Promise.withResolvers();
  const u=open(t,[pending.promise,{desks:[]},{desks:[site,{...site,id:'B'}]},state]);
  assert.match(u.status.textContent,/Loading your desks/);
  assert.equal(u.nav.innerHTML,'');
  pending.resolve(new Error('offline'));
  await u.ready;
  assert.match(u.nav.innerHTML,/Retry/);
  assert.match(u.status.textContent,/Couldn’t load your desks/);
  await u.click('desks');
  assert.match(u.nav.innerHTML,/Check again/);
  assert.match(u.status.textContent,/No desks for this app/);
  assert.ok(!(u.status.textContent+u.nav.innerHTML+u.content.innerHTML).includes(subject));
  await u.click('desks');
  assert.match(u.nav.innerHTML,/Fixture &lt;agency&gt; · training/);
  assert.match(u.nav.innerHTML,/Choose a jurisdiction/);
  assert.equal(u.nav.querySelector('[data-refresh]').disabled,true);
  assert.equal(u.nav.querySelector('[data-overview]').disabled,true);
  await u.click('overview');
  await u.click('refresh');
  await u.choose('unknown');
  assert.deepEqual(u.ops(),['desks','desks','desks']);
  await u.choose('B');
  assert.equal(u.nav.querySelector('[data-refresh]').disabled,false);
  assert.deepEqual(u.calls.at(-1),[read,{resource,agency:'B'}]);
  assert.equal(u.status.textContent,'Desk updated.');
});

test('failed desk read refreshes the chosen agency without reloading assignments',async t=>{
  const u=open(t,[one,{error:'Unavailable'},state]);
  await u.ready;
  assert.match(u.status.textContent,/Refresh/);
  assert.equal(u.content.innerHTML,'');
  await u.click('refresh');
  assert.deepEqual(u.ops(),['desks',read,read]);
  assert.equal(u.status.textContent,'Desk updated.');
  assert.ok(u.content.innerHTML.includes('data-command="'+action+'"'));
});

test('explicit retry reuses the mutation, a saved command with a failed reread cannot replay',async t=>{
  const saved=Promise.withResolvers();
  const u=open(t,[one,state,new Error('Interrupted'),saved.promise,new Error('offline'),state]);
  await u.ready;
  const form=u.content.form={dataset:{command:action},values:fields};
  await u.submit(form);
  assert.equal(u.status.textContent,'Interrupted');
  assert.deepEqual(u.ops(),['desks',read,'command']);
  await u.submit(form);
  await u.submit(form);
  assert.equal(u.calls.length,4);
  assert.deepEqual(u.calls[2],u.calls[3]);
  const {mutation}=u.calls[2][1];
  assert.match(mutation,/^[a-f0-9-]{36}$/);
  assert.deepEqual(u.calls[2][1],{resource,agency:'A',data:fields,action,mutation});
  saved.resolve({});
  await tick();
  assert.equal(u.status.textContent,action+' saved. Refresh to see the result.');
  assert.equal(u.content.innerHTML,'');
  await u.submit(form);
  await u.click('refresh');
  await u.submit(form);
  assert.equal(u.status.textContent,'Desk updated.');
  assert.deepEqual(u.ops(),['desks',read,'command','command',read,read]);
});

test('corrected data gets a distinct mutation and retains the command success message',async t=>{
  const u=open(t,[one,state,{error:'Correct the form.'},{},state]);
  await u.ready;
  const form=u.content.form={dataset:{command:action},values:{...fields}};
  await u.submit(form);
  form.values.reason='corrected';
  await u.submit(form);
  assert.notEqual(u.calls[2][1].mutation,u.calls[3][1].mutation);
  assert.equal(u.status.textContent,action+' saved.');
});

test('account changes cancel the pending request before sending or applying a response',async t=>{
  const context=Promise.withResolvers();
  const before=open(t,[one],{context:context.promise});
  before.user.sub='new';
  context.resolve();await before.ready;
  assert.deepEqual(before.ops(),[]);
  assert.match(before.status.textContent,/Sign in/);
  const readReply=Promise.withResolvers();
  const after=open(t,[one,state,readReply.promise]);
  await after.ready;
  await after.click('refresh');
  after.user.sub='new';
  readReply.resolve(state);await tick();
  assert.match(after.status.textContent,/Sign in/);
  assert.equal(after.content.innerHTML+after.nav.innerHTML,'');
  await after.click('refresh');
  assert.deepEqual(after.ops(),['desks',read,read]);
});

test('closing during a desk lookup cannot open a desk afterwards',async t=>{
  const pending=Promise.withResolvers();
  const u=open(t,[pending.promise]);
  await tick();u.dispose();pending.resolve(one);
  await u.ready;
  assert.deepEqual(u.ops(),['desks']);
  assert.equal(u.content.innerHTML+u.nav.innerHTML,'');
});

test('acceptance waits for confirmed arrival while refusal remains available to the receiving desk',async t=>{
  const row={...state.episodes[0],admitted:true,transfer:'offer',sender:'from',receiver:'to',responsible:'from',
    job_accepted:true,transport_stage:'arrived',transport_job:'fixture-job',outstanding:'Check status'};
  for (const partial of [
    {job_accepted:null},{job_accepted:false},{transport_job:null},{transport_stage:'assigned'},
    {transport_stage:'collected'},{transport_stage:null},{}
  ]) {
    const u=open(t,[one,{...state,episodes:[{...row,...partial}]}]);
    await u.ready;
    assert.match(u.content.innerHTML,/Check status/);
    assert.match(u.content.innerHTML,/data-command="Refuse transfer"/);
    assert.equal(u.content.innerHTML.includes('data-command="Accept transfer"'),!Object.keys(partial).length);
  }
  for (const change of [{responsible:'other'},{receiver:'other'},{admitted:false},{released_at:'yesterday'}]) {
    const u=open(t,[one,{...state,episodes:[{...row,...change}]}]);
    await u.ready;
    assert.doesNotMatch(u.content.innerHTML,/data-command="(Accept|Refuse) transfer"/);
  }
});

test('a closed record offers history only, and a held item must be returned before release',async t=>{
  const episode={id:'demo',admitted:true,responsible:'to',history:[],items:[{id:'item',receipt:null}]};
  const desk=delta=>({...state,episodes:[{...episode,...delta}],orders:[{id:'order',purpose:'release',episode:'demo'}]});
  const u=open(t,[one,desk({}),desk({items:[{id:'item',receipt:'returned'}]}),desk({released_at:'today'})]);
  await u.ready;
  assert.match(u.content.innerHTML,/If you are an officer/);
  assert.match(u.content.innerHTML,/data-command="Return item"/);
  assert.doesNotMatch(u.content.innerHTML,/data-command="Release"/);
  await u.click('refresh');
  assert.match(u.content.innerHTML,/data-command="Release"/);
  await u.click('refresh');
  assert.match(u.content.innerHTML,/Episode history/);
  assert.doesNotMatch(u.content.innerHTML,/<form/);
});
