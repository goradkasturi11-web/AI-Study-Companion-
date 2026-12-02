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

views.quizzes=async()=>{const [qs,h]=await Promise.all([api('/quizzes'),api('/quizzes/history/all')]);
 V().innerHTML=`<div class="row"><h2>Quizzes</h2><button class="btn" id="add">+ Create quiz</button></div><div class="grid" style="margin:1rem 0">${qs.map(q=>`<div class="card"><h3>${esc(q.title)}</h3><span class="badge">${esc(q.subject_name||'General')}</span><p class="muted">${q.total_questions} questions · ${q.attempts} attempts</p><button class="btn sm" data-t="${q.id}">Start</button> <button class="btn sm ghost" data-e="${q.id}">Edit</button> <button class="btn sm red" data-d="${q.id}">Delete</button></div>`).join('')||'<p class="empty">No quizzes yet.</p>'}</div>
 <h3>History</h3><div class="card">${h.map(a=>`<div class="row"><span>${esc(a.title)} <span class="muted">${a.attempted_at}</span></span><span><b>${a.score}/${a.total} (${a.percentage}%)</b> <button class="btn sm ghost" data-r="${a.id}">Review</button></span></div>`).join('<hr>')||'<p class="empty">No attempts yet.</p>'}</div>`;
 $('#add').onclick=()=>quizForm();
 V().querySelectorAll('[data-e]').forEach(b=>b.onclick=async()=>quizForm(await api(`/quizzes/${b.dataset.e}?mode=edit`)));
 V().querySelectorAll('[data-t]').forEach(b=>b.onclick=async()=>takeQuiz(await api('/quizzes/'+b.dataset.t)));
 V().querySelectorAll('[data-r]').forEach(b=>b.onclick=async()=>showResult(await api('/quizzes/attempts/'+b.dataset.r)));
 V().querySelectorAll('[data-d]').forEach(b=>b.onclick=()=>ask(async()=>{await api('/quizzes/'+b.dataset.d,'DELETE');toast('Deleted');views.quizzes()}))};

function quizForm(q){const blk=(x={})=>`<div class="qb"><label>Question</label><input class="qq" value="${esc(x.question)}" required>${['a','b','c','d'].map(k=>`<input class="o${k}" placeholder="Option ${k.toUpperCase()}" value="${esc(x['option_'+k])}" required>`).join('')}<label>Correct answer</label><select class="qc">${'ABCD'.split('').map(k=>`<option${x.correct_option==k?' selected':''}>${k}</option>`).join('')}</select><button type="button" class="btn sm red" onclick="this.parentNode.remove()">Remove</button></div>`;
 V().innerHTML=`<h2>${q?'Edit':'Create'} quiz</h2><div class="card"><label>Title</label><input id="qt" value="${esc(q?.title)}"><label>Subject</label><select id="qs">${subOpts(q?.subject_id)}</select><div id="qbs">${(q?.questions||[{}]).map(blk).join('')}</div><button class="btn ghost" id="aq">+ Add question</button> <button class="btn" id="sv">Save quiz</button> <button class="btn ghost" onclick="go('quizzes')">Cancel</button></div>`;
 $('#aq').onclick=()=>$('#qbs').insertAdjacentHTML('beforeend',blk());
 $('#sv').onclick=async()=>{const questions=[...document.querySelectorAll('.qb')].map(b=>({question:b.querySelector('.qq').value,option_a:b.querySelector('.oa').value,option_b:b.querySelector('.ob').value,option_c:b.querySelector('.oc').value,option_d:b.querySelector('.od').value,correct_option:b.querySelector('.qc').value}));
  try{const body={title:$('#qt').value,subject_id:$('#qs').value,questions};q?await api('/quizzes/'+q.id,'PUT',body):await api('/quizzes','POST',body);toast('Quiz saved');go('quizzes')}catch(x){toast(x.message,1)}}}

function takeQuiz(q){let i=0,t0=Date.now();const ans={};const tick=setInterval(()=>{const e=$('#tm');if(!e)return clearInterval(tick);const s=Math.floor((Date.now()-t0)/1000);e.textContent=`${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`},1000);
 const draw=()=>{const x=q.questions[i];V().innerHTML=`<div class="row"><h2>${esc(q.title)}</h2><span class="badge">⏱ <span id="tm">0:00</span></span></div><div class="bar"><i style="width:${(i+1)/q.questions.length*100}%"></i></div>
 <div class="card" style="margin-top:1rem"><p class="muted">Question ${i+1} of ${q.questions.length}</p><h3>${esc(x.question)}</h3>${'abcd'.split('').map(k=>`<button class="opt${ans[x.id]==k.toUpperCase()?' sel':''}" data-k="${k.toUpperCase()}">${k.toUpperCase()}. ${esc(x['option_'+k])}</button>`).join('')}
 <div class="row"><button class="btn ghost" id="pv"${i?'':' disabled'}>Previous</button>${i<q.questions.length-1?'<button class="btn" id="nx">Next</button>':'<button class="btn" id="sb">Submit</button>'}</div></div>`;
 V().querySelectorAll('.opt').forEach(b=>b.onclick=()=>{ans[x.id]=b.dataset.k;draw()});
 $('#pv').onclick=()=>{i--;draw()};if($('#nx'))$('#nx').onclick=()=>{i++;draw()};
 if($('#sb'))$('#sb').onclick=async()=>{if(Object.keys(ans).length<q.questions.length&&!confirm('Some questions are unanswered. Submit anyway?'))return;
  try{const r=await api(`/quizzes/${q.id}/attempt`,'POST',{answers:ans,time_taken_seconds:Math.floor((Date.now()-t0)/1000)});clearInterval(tick);showResult(await api('/quizzes/attempts/'+r.attempt_id))}catch(e){toast(e.message,1)}}};draw()}

function showResult(a){V().innerHTML=`<h2>Result: ${esc(a.title)}</h2><div class="grid">${stat(a.score+'/'+a.total,'Score')}${stat(a.percentage+'%','Percentage')}</div><div style="margin-top:1rem">${a.answers.map((x,n)=>`<div class="card" style="margin-bottom:.8rem"><b>${n+1}. ${esc(x.question)}</b>${'ABCD'.split('').map(k=>`<div class="opt ${k==x.correct_option?'good':k==x.selected_option?'bad':''}">${k}. ${esc(x['option_'+k.toLowerCase()])}${k==x.selected_option?' (your answer)':''}</div>`).join('')}${x.selected_option?'':'<p class="muted">Not answered</p>'}</div>`).join('')}</div><button class="btn" onclick="go('quizzes')">Back to quizzes</button>`}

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

views.assistant=async()=>{const h=await api('/ai/history');
 V().innerHTML=`<div class="row"><h2>AI Study Assistant</h2><button class="btn sm red" id="cl">Clear chat</button></div><div class="card"><div class="chat" id="ch">${h.map(m=>`<div class="msg ${m.role}">${esc(m.message)}</div>`).join('')||'<p class="empty">Ask me to explain a topic, summarise notes, or create practice questions.</p>'}</div>
 <form id="cf" class="row" style="margin-top:1rem;flex-wrap:nowrap"><input id="ci" placeholder="Ask a question…" required style="margin:0"><button class="btn">Send</button></form></div>`;
 const ch=$('#ch');ch.scrollTop=ch.scrollHeight;
 $('#cl').onclick=()=>ask(async()=>{await api('/ai/history','DELETE');views.assistant()},'Clear all chat history?');
 $('#cf').onsubmit=async e=>{e.preventDefault();const m=$('#ci').value;$('#ci').value='';ch.insertAdjacentHTML('beforeend',`<div class="msg user">${esc(m)}</div><div class="msg assistant" id="th">Thinking…</div>`);ch.scrollTop=ch.scrollHeight;
  try{const r=await api('/ai/chat','POST',{message:m});$('#th').textContent=r.reply}catch(x){$('#th').textContent='⚠️ '+x.message}ch.scrollTop=ch.scrollHeight}};
go('dashboard');
