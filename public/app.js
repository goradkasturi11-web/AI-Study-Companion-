
const T=localStorage.getItem('token');if(!T)location='index.html';
const $=s=>document.querySelector(s),V=()=>$('#view');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(p,m='GET',b){const r=await fetch('/api'+p,{method:m,headers:{'Content-Type':'application/json',Authorization:'Bearer '+T},body:b?JSON.stringify(b):undefined});
 const j=await r.json();if(r.status===401){localStorage.clear();location='index.html'}if(!j.success)throw new Error(j.error);return j.data}
async function logout(){try{await api('/auth/logout','POST')}catch{}localStorage.clear();location='index.html'}
function toast(m,e){const d=document.createElement('div');d.className='tt'+(e?' err':'');d.textContent=m;$('#toast').append(d);setTimeout(()=>d.remove(),3000)}
function modal(title,body,cb){const d=document.createElement('dialog');d.innerHTML=`<form><h3>${title}</h3>${body}<div class="row"><button type="button" class="btn ghost" id="mc">Cancel</button><button class="btn">Save</button></div></form>`;
 document.body.append(d);d.showModal();d.querySelector('#mc').onclick=()=>d.remove();
 d.querySelector('form').onsubmit=async e=>{e.preventDefault();try{await cb(Object.fromEntries(new FormData(e.target)));d.remove()}catch(x){toast(x.message,1)}}}
const ask=async(fn,msg)=>{if(!confirm(msg||'Delete this item? This cannot be undone.'))return;try{await fn()}catch(x){toast(x.message,1)}};
const loading=()=>V().innerHTML='<p class="empty">Loading…</p>';
let charts=[];const chart=(id,cfg)=>{charts.push(new Chart($('#'+id),cfg))};
let subs=[];const subOpts=sel=>'<option value="">No subject</option>'+subs.map(s=>`<option value="${s.id}"${s.id==sel?' selected':''}>${esc(s.subject_name)}</option>`).join('');
const stat=(n,l)=>`<div class="card stat"><b>${n}</b><span>${l}</span></div>`;
const fmtD=d=>{const x=new Date(d);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`};
const views={};
async function go(v){charts.forEach(c=>c.destroy());charts=[];$('#side').classList.remove('open');
 document.querySelectorAll('.side [data-v]').forEach(b=>b.classList.toggle('on',b.dataset.v==v));loading();
 try{subs=await api('/subjects');await views[v]()}catch(x){V().innerHTML=`<p class="empty">${esc(x.message)}</p>`}}
document.querySelectorAll('.side [data-v]').forEach(b=>b.onclick=()=>go(b.dataset.v));

views.dashboard=async()=>{const d=await api('/dashboard');
 const quotes=['Small steps every day add up.','Consistency beats intensity.','Review today, thank yourself tomorrow.'];
 V().innerHTML=`<h2>Welcome back, ${esc(localStorage.getItem('name'))} 👋</h2><p class="muted">${quotes[new Date().getDate()%3]}</p>
 <div class="grid">${stat(d.subjects,'Subjects')}${stat(d.notes,'Notes')}${stat(d.pending_tasks,'Pending tasks')}${stat(d.completed_tasks,'Completed tasks')}${stat(d.quizzes_attempted,'Quizzes attempted')}${stat(d.average_score+'%','Average quiz score')}</div>
 <div class="card" style="margin:1rem 0"><div class="row"><b>Overall progress</b><span>${d.overall_progress}%</span></div><div class="bar"><i style="width:${d.overall_progress}%"></i></div></div>
 <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))"><div class="card"><h3>Upcoming tasks</h3>${d.upcoming.length?d.upcoming.map(t=>`<p>${esc(t.title)}<br><span class="muted">${t.plan_date} · ${t.start_time.slice(0,5)} ${esc(t.subject_name||'')}</span></p>`).join(''):'<p class="empty">Nothing scheduled.</p>'}</div>
 <div class="card"><h3>Recent activity</h3>${d.recent.length?d.recent.map(r=>`<p>${{note:'🗒️',quiz:'📝',task:'✅'}[r.type]} ${esc(r.title)}<br><span class="muted">${r.at}</span></p>`).join(''):'<p class="empty">No activity yet.</p>'}</div>
 <div class="card"><h3>Tasks</h3><canvas id="c1"></canvas></div></div>`;
 chart('c1',{type:'doughnut',data:{labels:['Completed','Pending'],datasets:[{data:[d.completed_tasks,d.pending_tasks],backgroundColor:['#16a34a','#c7d2fe']}]}})};

views.subjects=async()=>{
 const form=s=>`<label>Name</label><input name="subject_name" required maxlength="100" value="${esc(s?.subject_name)}"><label>Description</label><textarea name="description">${esc(s?.description)}</textarea>`;
 V().innerHTML=`<div class="row"><h2>Subjects</h2><button class="btn" id="add">+ Add subject</button></div><div class="grid" style="margin-top:1rem">${subs.map(s=>`<div class="card"><h3>${esc(s.subject_name)}</h3><p class="muted">${esc(s.description)||'No description'}</p>
 <p class="muted">${s.note_count} notes · ${s.quiz_count} quizzes · ${s.plan_count} tasks</p><button class="btn sm ghost" data-o="${s.id}">Open</button> <button class="btn sm ghost" data-e="${s.id}">Edit</button> <button class="btn sm red" data-d="${s.id}">Delete</button></div>`).join('')||'<p class="empty">No subjects yet. Add your first one.</p>'}</div>`;
 $('#add').onclick=()=>modal('New subject',form(),async b=>{await api('/subjects','POST',b);toast('Subject added');go('subjects')});
 V().querySelectorAll('[data-e]').forEach(b=>b.onclick=()=>{const s=subs.find(x=>x.id==b.dataset.e);modal('Edit subject',form(s),async d=>{await api('/subjects/'+s.id,'PUT',d);toast('Updated');go('subjects')})});
 V().querySelectorAll('[data-d]').forEach(b=>b.onclick=()=>ask(async()=>{await api('/subjects/'+b.dataset.d,'DELETE');toast('Deleted');go('subjects')},'Delete this subject? Its notes and tasks will be unlinked or removed.'));
 V().querySelectorAll('[data-o]').forEach(b=>b.onclick=async()=>{const s=await api('/subjects/'+b.dataset.o);
  modal(esc(s.subject_name),`<p class="muted">${esc(s.description)}</p><b>Notes</b>${s.notes.map(n=>`<p>${esc(n.title)}</p>`).join('')||'<p class="muted">None</p>'}<b>Study tasks</b>${s.plans.map(p=>`<p>${esc(p.title)} <span class="badge ${p.status}">${p.status}</span></p>`).join('')||'<p class="muted">None</p>'}`,async()=>{})})};

views.notes=async()=>{const q=views._q||'',sf=views._s||'';
 const list=await api(`/notes?q=${encodeURIComponent(q)}&subject_id=${sf}`);
 const form=n=>`<label>Title</label><input name="title" required maxlength="200" value="${esc(n?.title)}"><label>Subject</label><select name="subject_id">${subOpts(n?.subject_id)}</select><label>Content</label><textarea name="content" style="min-height:240px">${esc(n?.content)}</textarea>`;
 V().innerHTML=`<div class="row"><h2>Notes</h2><button class="btn" id="add">+ New note</button></div><div class="row" style="margin:1rem 0"><input id="q" placeholder="Search notes…" value="${esc(q)}" style="flex:2;margin:0"><select id="sf" style="flex:1;margin:0"><option value="">All subjects</option>${subs.map(s=>`<option value="${s.id}"${s.id==sf?' selected':''}>${esc(s.subject_name)}</option>`).join('')}</select></div>
 <div class="grid">${list.map(n=>`<div class="card"><h3>${esc(n.title)}</h3><span class="badge">${esc(n.subject_name||'General')}</span><p class="muted">${esc((n.content||'').slice(0,140))}</p><p class="muted">Updated ${n.updated_at}</p><button class="btn sm ghost" data-e="${n.id}">Edit</button> <button class="btn sm red" data-d="${n.id}">Delete</button></div>`).join('')||'<p class="empty">No notes found.</p>'}</div>`;
 let t;$('#q').oninput=e=>{clearTimeout(t);t=setTimeout(()=>{views._q=e.target.value;views.notes()},350)};$('#sf').onchange=e=>{views._s=e.target.value;views.notes()};
 $('#add').onclick=()=>modal('New note',form(),async b=>{await api('/notes','POST',b);toast('Note saved');views.notes()});
 V().querySelectorAll('[data-e]').forEach(b=>b.onclick=()=>{const n=list.find(x=>x.id==b.dataset.e);modal('Edit note',form(n),async d=>{await api('/notes/'+n.id,'PUT',d);toast('Note updated');views.notes()})});
 V().querySelectorAll('[data-d]').forEach(b=>b.onclick=()=>ask(async()=>{await api('/notes/'+b.dataset.d,'DELETE');toast('Deleted');views.notes()}))};

views.quizzes=async()=>{
 const [catalog,qs,h]=await Promise.all([
  api('/quizzes/catalog'),
  api('/quizzes'),
  api('/quizzes/history/all')
 ]);

 const subjectOptions=catalog.map(x=>
  `<option value="${esc(x.subject)}">${esc(x.subject)}</option>`
 ).join('');

 V().innerHTML=`
 <h2>Practice Quizzes</h2>
 <p class="muted">Choose a subject and topic, then practise with a built-in quiz.</p>

 <div class="card" style="margin:1rem 0">
  <label for="quizSubject">Subject</label>
  <select id="quizSubject">${subjectOptions}</select>

  <label for="quizTopic">Topic</label>
  <select id="quizTopic"></select>

  <div class="row" style="margin-top:1rem">
   <button class="btn" id="builtinQuiz">Start built-in quiz</button>
  </div>

  <p class="muted" id="quizStatus" aria-live="polite"></p>
 </div>

 <h3>Previous quizzes</h3>
 <div class="grid">
  ${qs.map(q=>`
   <div class="card">
    <b>${esc(q.title)}</b>
    <p class="muted">${q.total_questions} questions · ${q.attempts} attempts</p>
    <button class="btn sm" data-start="${q.id}">Retry</button>
   </div>
  `).join('')||'<p class="empty">Your quiz attempts will appear here.</p>'}
 </div>

 <h3 style="margin-top:1.5rem">Quiz history</h3>
 <div class="card">
  ${h.map(a=>`
   <div class="row">
    <span>
     ${esc(a.title)}<br>
     <span class="muted">${esc(a.attempted_at)}</span>
    </span>
    <span>
     <b>${a.score}/${a.total} (${a.percentage}%)</b>
     <button class="btn sm ghost" data-review="${a.id}">Review</button>
    </span>
   </div>
  `).join('<hr>')||'<p class="empty">No attempts yet.</p>'}
 </div>`;

 const subject=$('#quizSubject');
 const topic=$('#quizTopic');
 const status=$('#quizStatus');
 const startButton=$('#builtinQuiz');

 const fillTopics=()=>{
  const item=catalog.find(x=>x.subject===subject.value);
  topic.innerHTML=(item?.topics||[]).map(t=>
   `<option value="${esc(t)}">${esc(t)}</option>`
  ).join('');
 };

 subject.onchange=fillTopics;
 fillTopics();

 startButton.onclick=async()=>{
  startButton.disabled=true;
  status.textContent='Preparing your built-in quiz...';

  try{
   if(!subject.value || !topic.value){
    throw new Error('Please select a subject and topic.');
   }

   const q=await api('/quizzes/builtin','POST',{
    subject:subject.value,
    topic:topic.value
   });

   status.textContent='Quiz ready!';
   takeQuiz(q);

  }catch(e){
   status.textContent=e.message;
   toast(e.message,1);
  }finally{
   startButton.disabled=false;
  }
 };

 V().querySelectorAll('[data-start]').forEach(b=>
  b.onclick=async()=>{
   try{
    takeQuiz(await api('/quizzes/'+b.dataset.start));
   }catch(e){
    toast(e.message,1);
   }
  }
 );

 V().querySelectorAll('[data-review]').forEach(b=>
  b.onclick=async()=>{
   try{
    showResult(await api('/quizzes/attempts/'+b.dataset.review));
   }catch(e){
    toast(e.message,1);
   }
  }
 );
};

function takeQuiz(q){let i=0,t0=Date.now();const ans={};const tick=setInterval(()=>{const e=$('#tm');if(!e)return clearInterval(tick);const s=Math.floor((Date.now()-t0)/1000);e.textContent=`${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`},1000);
 const draw=()=>{const x=q.questions[i];V().innerHTML=`<div class="row"><h2>${esc(q.title)}</h2><span class="badge">⏱ <span id="tm">0:00</span></span></div><div class="bar"><i style="width:${(i+1)/q.questions.length*100}%"></i></div>
 <div class="card" style="margin-top:1rem"><p class="muted">Question ${i+1} of ${q.questions.length}</p><h3>${esc(x.question)}</h3>${'abcd'.split('').map(k=>`<button class="opt${ans[x.id]==k.toUpperCase()?' sel':''}" data-k="${k.toUpperCase()}">${k.toUpperCase()}. ${esc(x['option_'+k])}</button>`).join('')}
 <div class="row"><button class="btn ghost" id="pv"${i?'':' disabled'}>Previous</button>${i<q.questions.length-1?'<button class="btn" id="nx">Next</button>':'<button class="btn" id="sb">Submit</button>'}</div></div>`;
 V().querySelectorAll('.opt').forEach(b=>b.onclick=()=>{ans[x.id]=b.dataset.k;draw()});
 $('#pv').onclick=()=>{i--;draw()};if($('#nx'))$('#nx').onclick=()=>{i++;draw()};
 if($('#sb'))$('#sb').onclick=async()=>{if(Object.keys(ans).length<q.questions.length&&!confirm('Some questions are unanswered. Submit anyway?'))return;
  $('#sb').disabled=true;
  try{const r=await api(`/quizzes/${q.id}/attempt`,'POST',{answers:ans,time_taken_seconds:Math.floor((Date.now()-t0)/1000)});clearInterval(tick);showResult(await api('/quizzes/attempts/'+r.attempt_id))}catch(e){toast(e.message,1);$('#sb').disabled=false}}};draw()}

function showResult(a){V().innerHTML=`<h2>Result: ${esc(a.title)}</h2><div class="grid">${stat(a.score+'/'+a.total,'Score')}${stat(a.percentage+'%','Percentage')}</div><div style="margin-top:1rem">${a.answers.map((x,n)=>`<div class="card" style="margin-bottom:.8rem"><b>${n+1}. ${esc(x.question)}</b>${'ABCD'.split('').map(k=>`<div class="opt ${k==x.correct_option?'good':k==x.selected_option?'bad':''}">${k}. ${esc(x['option_'+k.toLowerCase()])}${k==x.selected_option?' (your answer)':''}</div>`).join('')}${x.selected_option?'':'<p class="muted">Not answered</p>'}</div>`).join('')}</div><button class="btn" id="backQuiz">Back to quizzes</button>`;$('#backQuiz').onclick=()=>go('quizzes')}

views.planner=async()=>{const plans=await api('/plans');
 const form=p=>`<label>Title</label><input name="title" required value="${esc(p?.title)}"><label>Subject</label><select name="subject_id">${subOpts(p?.subject_id)}</select><label>Description</label><input name="description" value="${esc(p?.description)}"><label>Date</label><input type="date" name="plan_date" required value="${p?.plan_date||fmtD(new Date())}"><div class="row"><div><label>Start</label><input type="time" name="start_time" required value="${(p?.start_time||'09:00').slice(0,5)}"></div><div><label>End</label><input type="time" name="end_time" required value="${(p?.end_time||'10:00').slice(0,5)}"></div></div><label>Status</label><select name="status">${['pending','in_progress','completed'].map(s=>`<option${p?.status==s?' selected':''}>${s}</option>`).join('')}</select>`;
 const days={};plans.forEach(p=>(days[p.plan_date]??=[]).push(p));
 V().innerHTML=`<div class="row"><h2>Study planner</h2><button class="btn" id="add">+ Add task</button></div>${Object.keys(days).map(d=>`<h3 style="margin-top:1.2rem">${d}</h3>${days[d].map(p=>`<div class="card row" style="margin-bottom:.5rem"><span><b>${esc(p.title)}</b> <span class="badge ${p.status}">${p.status}</span><br><span class="muted">${p.start_time.slice(0,5)}–${p.end_time.slice(0,5)} ${esc(p.subject_name||'')}</span></span><span><select data-s="${p.id}" style="width:auto;margin:0">${['pending','in_progress','completed'].map(s=>`<option${p.status==s?' selected':''}>${s}</option>`).join('')}</select> <button class="btn sm ghost" data-e="${p.id}">Edit</button> <button class="btn sm red" data-d="${p.id}">Delete</button></span></div>`).join('')}`).join('')||'<p class="empty">No study tasks scheduled.</p>'}`;
 $('#add').onclick=()=>modal('New task',form(),async b=>{await api('/plans','POST',b);toast('Task added');views.planner()});
 V().querySelectorAll('[data-e]').forEach(b=>b.onclick=()=>{const p=plans.find(x=>x.id==b.dataset.e);modal('Edit task',form(p),async d=>{await api('/plans/'+p.id,'PUT',d);toast('Updated');views.planner()})});
 V().querySelectorAll('[data-s]').forEach(s=>s.onchange=async()=>{try{await api(`/plans/${s.dataset.s}/status`,'PATCH',{status:s.value});toast('Status updated');views.planner()}catch(x){toast(x.message,1)}});
 V().querySelectorAll('[data-d]').forEach(b=>b.onclick=()=>ask(async()=>{await api('/plans/'+b.dataset.d,'DELETE');toast('Deleted');views.planner()}))};

views.progress=async()=>{const p=await api('/progress');const wk=[];for(let n=6;n>=0;n--){const d=new Date();d.setDate(d.getDate()-n);const k=fmtD(d);wk.push([k.slice(5),+(p.weekly.find(w=>w.date==k)?.minutes||0)])}
 const h=Math.floor(p.total_study_minutes/60);
 V().innerHTML=`<h2>Progress</h2><div class="grid">${stat(h+'h '+p.total_study_minutes%60+'m','Total study time')}${stat(p.completed_tasks,'Tasks completed')}${stat(p.quizzes_attempted,'Quizzes attempted')}${stat(Math.round(p.average_score)+'%','Average score')}${stat(p.consistency_percent+'%','Consistency (30 days)')}</div>
 <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr));margin-top:1rem"><div class="card"><h3>Weekly study minutes</h3><canvas id="c1"></canvas></div><div class="card"><h3>Minutes by subject</h3><canvas id="c2"></canvas></div><div class="card"><h3>Monthly quiz average</h3><canvas id="c3"></canvas></div></div>`;
 chart('c1',{type:'bar',data:{labels:wk.map(x=>x[0]),datasets:[{label:'Minutes',data:wk.map(x=>x[1]),backgroundColor:'#4f46e5'}]}});
 chart('c2',{type:'bar',data:{labels:p.subjects.map(s=>s.subject_name),datasets:[{label:'Minutes',data:p.subjects.map(s=>+s.minutes),backgroundColor:'#16a34a'}]}});
 chart('c3',{type:'line',data:{labels:p.monthly.map(m=>m.month),datasets:[{label:'Avg %',data:p.monthly.map(m=>+m.avg_score),borderColor:'#d97706'}]},options:{scales:{y:{min:0,max:100}}}})};

views.assistant=async()=>{
 const h=await api('/ai/history');
 const modes=['Explain Topic','Exam Preparation','Code Helper','Short Notes','Viva Preparation','Practice Mode'];
 V().innerHTML=`<div class="row"><div><h2>AI Study Assistant</h2><p class="muted">Get help with subjects, coding, notes, exams and viva preparation.</p></div><button class="btn sm red" id="cl">Clear chat</button></div>
 <div class="card"><label for="studyMode">Study mode</label><select id="studyMode">${modes.map(m=>`<option>${m}</option>`).join('')}</select>
 <div class="chat" id="ch">${h.map(m=>`<div class="msg ${m.role}"><b>${m.role==='user'?'You':'Study Assistant'}</b><div>${esc(m.message).replace(/\n/g,'<br>')}</div></div>`).join('')||'<p class="empty">Hello! Ask me to explain a topic, debug code, prepare short notes or practise viva questions.</p>'}</div>
 <form id="cf" class="row" style="margin-top:1rem;flex-wrap:nowrap"><input id="ci" placeholder="Type your study question…" required maxlength="4000" style="margin:0"><button class="btn" id="sendAI">Send</button></form>
 <p class="muted" style="margin:.6rem 0 0">AI responses may need checking against your class notes and textbook.</p></div>`;
 const ch=$('#ch');ch.scrollTop=ch.scrollHeight;
 $('#cl').onclick=()=>ask(async()=>{await api('/ai/history','DELETE');views.assistant()},'Clear all chat history?');
 $('#cf').onsubmit=async e=>{
  e.preventDefault();const input=$('#ci'),send=$('#sendAI'),m=input.value.trim();if(!m)return;
  const mode=$('#studyMode').value;input.value='';input.disabled=true;send.disabled=true;
  const user=document.createElement('div');user.className='msg user';user.innerHTML='<b>You</b>';const ut=document.createElement('div');ut.textContent=m;user.append(ut);ch.append(user);
  const answer=document.createElement('div');answer.className='msg assistant';answer.innerHTML='<b>Study Assistant</b>';const at=document.createElement('div');at.textContent='Thinking…';answer.append(at);ch.append(answer);ch.scrollTop=ch.scrollHeight;
  try{const r=await api('/ai/chat','POST',{message:m,mode});at.textContent=r.reply}
  catch(x){at.textContent='⚠️ '+x.message}
  finally{input.disabled=false;send.disabled=false;input.focus();ch.scrollTop=ch.scrollHeight}
 };
};

go('dashboard');
