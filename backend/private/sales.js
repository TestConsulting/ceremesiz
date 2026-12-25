/* global BOOT, esc, head, curRoute */
'use strict';

async function salesApi(route, body) {
  const response = await fetch('/api/sales'+route, body===undefined?{}:{
    method:'POST', headers:{'Content-Type':'application/json','X-CSRF-Token':BOOT.csrfToken},
    body:JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error||'Anfrage fehlgeschlagen.');
  return data;
}

const salesField = (label,name,type='text',value='',required=false) =>
  '<label class="field">'+esc(label)+(type==='textarea'?
    '<textarea name="'+name+'" rows="5" '+(required?'required':'')+'>'+esc(value)+'</textarea>':
    '<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required':'')+'>')+'</label>';

const salesDocLinks = id => '<a href="/api/sales/cvs/'+id+'/download/docx">Word</a> · <a href="/api/sales/cvs/'+id+'/download/pdf">PDF</a>';
const salesButton = (text,selector) => '<button type="button" class="btn" '+selector+'>'+esc(text)+'</button>';

async function viewSales(page) {
  const route=curRoute, main=document.querySelector('#main');
  if (!BOOT.salesPilot) {
    main.innerHTML=head('tc','Vertrieb','Pilotzugriff erforderlich');
    return;
  }
  const title={employees:'Master Templates',projects:'Projekte/Freigaben',settings:'Vertriebskonfig',recruiting:'Freelancer','recruiting-config':'freelancermap-Konfig'}[page];
  main.innerHTML=head('tc','Vertrieb',title)+'<div id="sales-error" role="alert"></div><div id="sales-body" class="sales-body"></div>'+
    '<style>.sales-body form{display:grid;gap:12px}.sales-body .field input,.sales-body textarea{width:100%;border:1px solid var(--line);border-radius:6px;padding:8px;font:inherit}.sales-body .panel{margin-bottom:14px}.sales-body pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}.sales-board{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.sales-card{display:block;width:100%;text-align:left;margin:8px 0}.sales-cv-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.recruiting-layout{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:1rem;align-items:start}.recruiting-layout .panel{border-radius:14px}.recruiting-job{padding:1rem;margin-top:.7rem;border:1px solid var(--line);border-radius:10px;background:var(--field,#f7f9f8)}.recruiting-job[data-saved]{border-color:#087542;background:#eef8f1}.recruiting-job progress{display:block;width:100%;height:.65rem;accent-color:#087542}.recruiting-job h3{margin:0 0 .4rem}.recruiting-job p{margin:.35rem 0}.recruiting-job .actions{margin-top:.8rem;flex-wrap:wrap}.recruiting-toolbar{display:flex;gap:.55rem;flex-wrap:wrap;margin-bottom:.75rem}.recruiting-candidate-name{display:flex;align-items:flex-start;gap:.28rem}.recruiting-candidate-name input{flex:1;min-width:7rem}.recruiting-star{border:0;background:transparent;padding:.1rem .15rem;color:#596761;cursor:pointer;font-size:1rem;flex:none}.recruiting-star[aria-pressed=true]{color:#8a5906}.recruiting-table tr[data-starred],.recruiting-table tr[data-starred]:hover{background:#ffedbb;box-shadow:inset 4px 0 #c88d23}.recruiting-save-status{display:block;font-size:.73rem;margin-top:.25rem;color:#176544}.recruiting-save-status[data-error]{color:#9e252d}.recruiting-fit-sort{display:inline-flex;align-items:center;gap:.35rem;white-space:nowrap;border:0;background:transparent;color:inherit;font:inherit;padding:0;cursor:pointer}.recruiting-fit-sort span{font-size:.9rem}.sales-body .recruiting-add-form{display:flex;flex-wrap:wrap;align-items:end;gap:.5rem;margin:.5rem 0 1rem}.sales-body .recruiting-add-form[hidden]{display:none}.recruiting-import-actions{flex-wrap:wrap;gap:.5rem}.recruiting-criteria{display:flex;flex-wrap:wrap;gap:.4rem;padding:0;list-style:none}.recruiting-criteria li{padding:.25rem .55rem;border-radius:20px;background:#e5f3eb;color:#174e38;font-size:.85rem}.recruiting-table{border-collapse:collapse;min-width:1450px}.recruiting-table thead{background:var(--field,#f7f9f8)}.recruiting-table tbody tr:hover{background:var(--field,#f7f9f8)}@media(max-width:950px){.recruiting-layout{grid-template-columns:1fr}}.recruiting-table th,.recruiting-table td{padding:.44rem;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}.recruiting-table input{width:100%;min-width:5rem;font:inherit;padding:.3rem}.recruiting-table textarea:is([data-candidate-field=reason],[data-candidate-field=next]){min-width:27rem;min-height:5rem;field-sizing:content;resize:vertical;line-height:1.55}.recruiting-table tr[data-update]:not([data-starred]){background:#fff4d9}.recruiting-table tr[data-update]:not([data-starred]):hover{background:#ffedc3}.recruiting-job-head{display:flex;align-items:flex-start;gap:.55rem}.recruiting-job-head h3{flex:1}.recruiting-edit{min-width:2.1rem;padding:.2rem .4rem}.recruiting-delete{display:grid;place-items:center;width:2.25rem;height:2.25rem;color:#a52a32}.recruiting-delete svg{width:1.15rem;height:1.15rem}.recruiting-delete:hover{background:#fce8e9;border-color:#dcacb0}.recruiting-delete-dialog{max-width:min(28rem,calc(100vw - 2rem));padding:1.3rem;border:1px solid var(--line);border-radius:12px}.recruiting-delete-dialog::backdrop{background:rgba(15,27,34,.55)}.recruiting-delete-dialog .actions{justify-content:flex-end;gap:.45rem}.recruiting-delete-dialog .recruiting-confirm-delete{background:#a52a32;color:#fff;border-color:#a52a32}.recruiting-unread{display:inline-grid;place-items:center;min-width:1.6rem;height:1.6rem;padding:0 .25rem;border-radius:999px;background:#066449;color:#fff;font-size:.75rem;font-weight:700}.recruiting-unread[hidden]{display:none}.recruiting-row-actions{display:inline-flex;gap:.3rem;white-space:nowrap}.recruiting-row-actions .btn{display:grid;place-items:center;width:2.1rem;height:2.1rem;padding:0}.recruiting-row-actions svg{width:1rem;height:1rem}.recruiting-update{display:inline-block;flex:none;padding:.22rem .32rem;border-radius:.32rem;background:#fff0c8;color:#765100;font-weight:650;font-size:.72rem;white-space:nowrap}.recruiting-update[hidden]{display:none}.recruiting-row-actions .recruiting-ack{width:auto;padding:0 .45rem;font-size:.75rem;white-space:nowrap}.recruiting-detail-head{display:flex;align-items:center;gap:.55rem;margin-bottom:.65rem}.recruiting-column-handle{cursor:grab;align-self:center}.recruiting-column-row[data-drop]{outline:2px solid #087542;border-radius:.35rem}.recruiting-communication{color:#765100;font-weight:650;white-space:nowrap}.recruiting-column-row{display:grid;grid-template-columns:auto minmax(8rem,1fr) minmax(12rem,2fr) auto auto;gap:.55rem;align-items:end;border-bottom:1px solid var(--line);padding:.6rem 0}@media(max-width:720px){.recruiting-column-row{grid-template-columns:1fr}}.sales-body iframe{width:100%;min-height:400px;border:1px solid var(--line)}@media(max-width:800px){.sales-board,.sales-cv-grid{grid-template-columns:1fr}}</style>';
  const body=main.querySelector('#sales-body'), error=main.querySelector('#sales-error');
  const active=()=>curRoute===route && body.isConnected;
  const guard=fn=>async e=>{
    if(!active())return;
    error.textContent='';
    try { await fn(e); }
    catch(ex) { if(active())error.textContent=ex.message; }
  };
  const panel=(name,html)=>'<section class="panel"><h2>'+esc(name)+'</h2>'+html+'</section>';
  const bind=(id,fn)=>{const element=body.querySelector('#'+id);if(!element)return;if(!BOOT.salesEditor){element.disabled=true;return;}element.onclick=guard(fn);};
  const submit=(id,fn)=>{const form=body.querySelector('#'+id);if(!BOOT.salesEditor){form.querySelectorAll('input,textarea,button[type=submit]').forEach(field=>field.disabled=true);return;}form.onsubmit=guard(async e=>{
    e.preventDefault();
    if(!BOOT.salesEditor)throw new Error('Der Vertriebspilot ist für dieses Konto schreibgeschützt.');
    const button=e.currentTarget.querySelector('button[type=submit]');
    if(button)button.disabled=true;
    try{await fn(new FormData(e.currentTarget));}
    finally{if(button)button.disabled=false;}
  });};

  async function previewMaster(id,target) {
    const data=await salesApi('/masters/'+id+'/preview');
    if(!active()||!target.isConnected)return;
    target.innerHTML=data.type==='application/pdf'?
      '<iframe title="Master-CV" src="/api/sales/masters/'+id+'"></iframe>':
      '<p>Textvorschau · das Word-Original enthält die Formatierung.</p><pre>'+esc(data.evidence||'Kein auslesbarer Text verfügbar.')+'</pre>';
  }
  async function showEmployees() {
    const employees=await salesApi('/employees');
    if(!active())return;
    body.innerHTML=panel('Mitarbeiter',salesButton('Mitarbeiter anlegen','id="sales-new"')+
      employees.map(e=>'<p><b>'+esc(e.name)+'</b> · '+esc(e.role)+' · '+esc(e.available||'Start offen')+
        (e.bench&&e.eligible?' · Für Matching aktiv':'')+' '+salesButton('Öffnen','data-employee="'+e.id+'"')+'</p>').join(''))+
      '<div id="sales-detail"></div>';
    bind('sales-new',()=>employeeForm());
    body.querySelectorAll('[data-employee]').forEach(b=>b.onclick=guard(()=>employeeForm(employees.find(e=>e.id===b.dataset.employee))));
  }
  async function employeeForm(e={}) {
    const history=e.id?await salesApi('/employees/'+e.id+'/history'):[];
    if(!active())return;
    const d=body.querySelector('#sales-detail');
    d.innerHTML=panel(e.id?e.name:'Neuer Mitarbeiter','<form id="sales-employee">'+salesField('Name','name','text',e.name,true)+
      salesField('Rolle','role','text',e.role,true)+salesField('Verfügbar ab','available','date',e.available)+
      '<label><input name="bench" type="checkbox" '+(e.bench?'checked':'')+'> Auf der Bench</label>'+
      '<label><input name="eligible" type="checkbox" '+(e.eligible?'checked':'')+'> Im Vertrieb berücksichtigen</label>'+
      '<button class="btn primary" type="submit">Mitarbeiter speichern</button></form>')+
      (e.id?panel('Master-CV','<form id="sales-master"><label class="field">PDF oder Word (.docx)<input name="file" type="file" accept=".pdf,.docx" required></label>'+
        '<button class="btn" type="submit">'+(e.masters.length?'Neue Master-Version speichern':'Master speichern')+'</button></form>'+
        e.masters.map(m=>'<p>Version '+m.version+' · '+esc(m.name)+' · '+esc(m.created.slice(0,10))+' · '+
          salesButton('Master-CV ansehen','data-preview="'+m.id+'"')+
          ' · <a href="/api/sales/masters/'+m.id+'?download=1">Original herunterladen</a></p>').join('')+
        '<div id="sales-preview"></div>')+
        panel('Projekt-CV-Historie',history.map(h=>'<p><b>'+esc(h.title)+'</b> · '+esc(h.reference||'Referenz offen')+
          ' · '+h.created.slice(0,10)+' · Master '+h.version+' · '+salesDocLinks(h.id)+' '+salesButton('Vorschau','data-cv-preview="'+h.id+'"')+'</p>').join('')+'<div id="sales-cv-preview"></div>'):'');
    submit('sales-employee',async f=>{
      const saved=await salesApi('/employees',{...Object.fromEntries(f),id:e.id,bench:f.has('bench'),eligible:f.has('eligible')});
      const list=await salesApi('/employees');
      await employeeForm(list.find(item=>item.id===saved.id));
    });
    if(!e.id)return;
    submit('sales-master',async f=>{
      const file=f.get('file');
      if(file.size>10*1024*1024)throw new Error('Datei ist größer als 10 MB.');
      const data=await new Promise((resolve,reject)=>{
        const read=new FileReader();
        read.onload=()=>resolve(read.result.split(',')[1]);
        read.onerror=()=>reject(new Error('Datei konnte nicht gelesen werden.'));
        read.readAsDataURL(file);
      });
      await salesApi('/employees/'+e.id+'/masters',{ name:file.name,content:data,version:e.masters[0]?.version||0 });
      const list=await salesApi('/employees');
      await employeeForm(list.find(item=>item.id===e.id));
    });
    body.querySelectorAll('[data-preview]').forEach(b=>b.onclick=guard(()=>previewMaster(b.dataset.preview,body.querySelector('#sales-preview'))));
    body.querySelectorAll('[data-cv-preview]').forEach(b=>b.onclick=guard(async()=>{
      const doc=await salesApi('/cvs/'+b.dataset.cvPreview);
      if(active())body.querySelector('#sales-cv-preview').innerHTML='<pre>'+esc(doc.content)+'</pre>';
    }));
  }

  async function showProjects() {
    const projects=await salesApi('/projects');
    if(!active())return;
    body.innerHTML=salesButton('Ausschreibung erfassen','id="sales-import"')+
      '<div class="sales-board">'+Object.entries({new:'Neue Projekte',review:'Review',approved:'Freigegeben'})
        .map(([key,name])=>panel(name,projects.filter(p=>p.state===key).map(p=>
          '<button class="btn sales-card" data-project="'+p.id+'"><b>'+esc(p.title)+'</b><br>'+
          esc(p.source+' · '+(p.supplier||'Lieferant offen'))+'<br>'+esc((p.reference||'Referenz offen')+' · '+(p.start||'Start offen')+' · '+(p.model||'Einsatzmodell offen'))+'<br>'+
          esc(p.offer?.candidates.map(c=>c.name).join(', ')||'Auswahl offen')+
          (p.shipment?'<br>Manuell eingereicht':'')+'</button>').join(''))).join('')+'</div><div id="sales-detail"></div>';
    bind('sales-import',()=>{
      body.querySelector('#sales-detail').innerHTML=panel('Originalausschreibung erfassen','<form id="sales-project-form">'+
        salesField('Titel','title','text','',true)+salesField('Originalausschreibung','original','textarea','',true)+
        salesField('Quelle','source','text','',true)+salesField('Lieferant','supplier')+salesField('Referenz','reference')+
        salesField('Original-Link','originalLink','url')+salesField('E-Mail-Zuordnung','messageId')+salesField('Ansprechpartner','contact')+
        salesField('Kontaktadresse','address')+salesField('Eingang','received','date')+salesField('Starttermin','start')+
        salesField('Laufzeit','duration')+salesField('Auslastung','utilization')+salesField('Einsatzort','location')+
        salesField('Einsatzmodell','model')+salesField('Anforderungen, eine pro Zeile (optional Muss: oder Kann:)','requirements','textarea')+
        '<button type="submit" class="btn primary">Ausschreibung speichern</button></form>');
      submit('sales-project-form',async f=>{
        const input=Object.fromEntries(f);
        input.requirements=input.requirements.split(/\r?\n/).map(line=>{
          const match=/^(Muss|Kann):\s*(.*)$/i.exec(line.trim());
          return match?{kind:match[1].toLowerCase()==='muss'?'Muss':'Kann',text:match[2]}:{kind:'Offen',text:line};
        });
        const result=await salesApi('/projects',input);
        await showProjects();
        await showProject(result.project.id);
        if(result.duplicate)error.textContent='Diese Ausschreibung war bereits vorhanden.';
      });
    });
    body.querySelectorAll('[data-project]').forEach(b=>b.onclick=guard(()=>showProject(b.dataset.project)));
  }

  async function showProject(id) {
    const {project:p,suggestions}=await salesApi('/projects/'+id);
    const existing=await Promise.all((p.offer?.candidates||[]).map(async c=>({...c,doc:await salesApi('/cvs/'+c.cv)})));
    if(!active())return;
    const suggestionsById=new Map(suggestions.map(c=>[c.id,c]));
    const candidates=[...existing.map(c=>({...suggestionsById.get(c.employee),id:c.employee,name:c.name,master:c.master,
      matching:c.doc.matching,version:c.masterVersion,prior:c})),...suggestions.filter(c=>!existing.some(e=>e.employee===c.id))];
    const matching=m=>'<table class="kv"><thead><tr><th>Anforderung</th><th>Nachweis im Master</th><th>Bewertung</th></tr></thead><tbody>'+
      m.map(x=>'<tr><td>'+esc(x.kind+' · '+x.text)+'</td><td>'+esc(x.evidence?(x.evidence+' (Zeile '+x.line+')'):'Kein eindeutiger Nachweis')+
      '</td><td>'+esc(x.rating)+'</td></tr>').join('')+'</tbody></table>';
    const escInfo=v=>esc(v||'Offen');
    const metadata=[['Quelle',p.source],['Lieferant',p.supplier],['Referenz',p.reference],['E-Mail-Zuordnung',p.messageId],['Ansprechpartner',p.contact],
      ['Kontakt',p.address],['Eingang',p.received],['Import',p.imported],['Start',p.start],['Laufzeit',p.duration],['Auslastung',p.utilization],['Einsatzort',p.location],['Einsatzmodell',p.model]];
    const previousOffer=p.offer||{};
    const projectPath='/projects/'+id;
    const detail=body.querySelector('#sales-detail');
    detail.innerHTML=panel(p.title,metadata.map(([k,v])=>'<div><b>'+k+'</b> '+escInfo(v)+'</div>').join('')+
      (p.originalLink?'<p><a href="'+esc(p.originalLink)+'" rel="noopener noreferrer" target="_blank">Original öffnen</a></p>':'')+
      '<details open><summary>Originalausschreibung</summary><pre>'+esc(p.original)+'</pre></details>')+
      (p.shipment?panel('Versandstatus','<p>Manuell eingereicht · '+esc(p.shipment.channel)+' · '+esc(p.shipment.recipient)+' · '+esc(p.shipment.date)+'</p><pre>'+esc(p.shipment.evidence)+'</pre>'):'')+
      (p.approval?panel('Freigegebene Version','<p>Version '+p.approval.revision+' · '+esc(p.approval.date)+'</p><p>'+
        esc(previousOffer.channel)+' · '+esc(previousOffer.recipient)+'</p><pre>'+esc(previousOffer.letter)+'</pre>'+
        existing.map(c=>'<p>'+esc(c.name)+' · '+(c.rateCents/100).toFixed(2)+' EUR netto/h · '+esc(c.start)+' · '+salesDocLinks(c.cv)+'</p><pre>'+esc(c.terms)+'</pre>').join('')+
        (!p.shipment?'<p>Manueller Versand erforderlich. Verwende das freigegebene Anschreiben und die verlinkten CVs.</p>'+
        '<form id="sales-shipment">'+salesField('Nachweis der tatsächlichen Einreichung','evidence','textarea','',true)+
        '<label><input type="checkbox" name="confirm" required> Ich habe diese Version eingereicht und den Versand geprüft</label>'+
        '<button type="submit" class="btn">Einreichung dokumentieren</button></form>':'')):'')+
      (!p.shipment?panel('Angebot bearbeiten','<p>CV-Erstellung ist manuell. Belegte Angaben aus dem Master übernehmen und auf die Ausschreibung zuschneiden.</p>'+
        '<form id="sales-offer">'+salesField('Kanal','channel','text',previousOffer.channel||p.source,true)+
        salesField('Empfänger oder Zielportal','recipient','text',previousOffer.recipient||p.address)+
        salesField('Anschreiben','letter','textarea',previousOffer.letter)+candidates.map(c=>
          '<fieldset data-candidate="'+c.id+'"><legend>'+esc(c.name)+' · Master '+c.version+'</legend>'+
          '<label><input type="checkbox" name="selected-'+c.id+'" '+(c.prior?'checked':'')+'> Für dieses Angebot auswählen</label>'+
          matching(c.matching)+'<div class="sales-cv-grid"><div><a href="/api/sales/masters/'+c.master+'?download=1">Master-Original</a>'+
          salesButton('Master-Vorschau','data-master-preview="'+c.master+'"')+'<div data-master-frame="'+c.master+'"></div></div>'+
          salesField('Projekt-CV','cv-'+c.id,'textarea',c.prior?.doc.content||'')+'</div>'+
          (c.prior?salesDocLinks(c.prior.cv):'')+
          '<label class="field">EUR netto/h<input name="rate-'+c.id+'" type="number" min="0.01" step="0.01" value="'+(c.prior?.rateCents?c.prior.rateCents/100:'')+'"></label>'+
          salesField('Verbindlicher Start','start-'+c.id,'date',c.prior?.start)+salesField('Weitere Konditionen','terms-'+c.id,'text',c.prior?.terms)+'</fieldset>').join('')+
        '<button type="submit" class="btn primary">Angebot speichern · Review</button></form>'+
        '<div class="actions">'+salesButton('Neue Projekte','id="sales-move-new"')+salesButton('Review','id="sales-move-review"')+
        (!p.approval&&BOOT.salesApprover?salesButton('Freigabedialog öffnen','id="sales-open-approval"'):'')+'</div><div id="sales-approval-dialog"></div>'):'');
    const reload=async()=>{await showProjects();await showProject(id);};
    if(p.shipment)return;
    detail.querySelectorAll('[data-master-preview]').forEach(b=>b.onclick=guard(()=>
      previewMaster(b.dataset.masterPreview,detail.querySelector('[data-master-frame="'+b.dataset.masterPreview+'"]'))));
    submit('sales-offer',async f=>{
      const selected=candidates.filter(c=>f.has('selected-'+c.id)).map(c=>({
        employee:c.id,master:c.master,content:f.get('cv-'+c.id),
        rateCents:f.get('rate-'+c.id)?Math.round(Number(f.get('rate-'+c.id))*100):null,
        start:f.get('start-'+c.id),terms:f.get('terms-'+c.id)
      }));
      await salesApi(projectPath+'/offer',{revision:p.revision,recipient:f.get('recipient'),channel:f.get('channel'),letter:f.get('letter'),candidates:selected});
      await reload();
    });
    for(const state of ['new','review'])bind('sales-move-'+state,async()=>{
      await salesApi(projectPath+'/move',{revision:p.revision,state});await reload();
    });
    bind('sales-open-approval',()=>{
      if(!p.offer?.candidates.length)throw new Error('Zuerst die zu prüfende Angebotsversion speichern.');
      const target=detail.querySelector('#sales-approval-dialog');
      target.innerHTML='<dialog id="sales-approval-modal" class="panel"><h2>Angebotsversion '+p.revision+' freigeben</h2>'+
        '<p>'+esc(p.title)+' · '+esc(previousOffer.channel)+' · '+escInfo(previousOffer.recipient)+'</p><details><summary>Originalausschreibung</summary><pre>'+esc(p.original)+'</pre></details>'+
        '<pre>'+esc(previousOffer.letter)+'</pre>'+existing.map(c=>'<section><b>'+esc(c.name)+'</b><p>'+
          esc((c.rateCents?c.rateCents/100+' EUR netto/h':'Preis offen')+' · '+(c.start||'Start offen')+' · '+c.terms)+
          '</p>'+matching(c.doc.matching)+salesDocLinks(c.cv)+'<details><summary>Projekt-CV</summary><pre>'+esc(c.doc.content)+'</pre></details></section>').join('')+
        '<form id="sales-approve"><label><input type="checkbox" name="confirm" required> Ich gebe diese konkrete Angebotsversion frei</label>'+
        '<div role="alert" id="sales-approve-error"></div><button type="submit" class="btn primary">Freigeben</button></form>'+
        salesButton('Schließen','id="sales-close-approval"')+'</dialog>';
      const modal=target.querySelector('dialog');
      modal.showModal();
      bind('sales-close-approval',()=>modal.close());
      submit('sales-approve',async f=>{
        try{await salesApi(projectPath+'/approve',{revision:p.revision,confirm:f.has('confirm')});modal.close();await reload();}
        catch(e){target.querySelector('#sales-approve-error').textContent=e.message;}
      });
    });
    if(p.approval)submit('sales-shipment',async f=>{
      await salesApi(projectPath+'/confirm-manual',{revision:p.revision,confirm:f.has('confirm'),evidence:f.get('evidence')});await reload();
    });
  }

  async function showSettings() {
    const {config,definitions,credentialStorageReady,credentials}=await salesApi('/sources');
    if(!active())return;
    body.innerHTML=panel('Quellen und Suchvorgaben','<form id="sales-sources">'+
      Object.entries(definitions).map(([key,source])=>'<label><input type="checkbox" name="source" value="'+key+'" '+
        (config.sources.includes(key)?'checked':'')+'> '+esc(source.label)+' · <a href="'+esc(source.url)+'" target="_blank" rel="noopener noreferrer">Projektbörse öffnen</a></label>').join('')+
      salesField('Suchbegriffe, komma- oder zeilengetrennt','keywords','textarea',config.keywords.join(', '))+
      salesField('Geplante Zeiten, komma- oder zeilengetrennt','times','text',config.times.join(', '))+
      '<p>Zeitzone Europe/Berlin. Scheduler inaktiv, bis ein autorisierter automatischer Abruf verfügbar ist. Postfachimport ausgesetzt.</p>'+
      '<button type="submit" class="btn primary">Konfiguration speichern</button></form>')+
      panel('Portalzugänge',Object.entries(definitions).map(([key,source])=>{
        const account=credentials[key];
        const state=account.configured?'Zugang gespeichert · Anmeldung nicht automatisch geprüft':'Noch kein Zugang hinterlegt';
        return '<details class="panel"><summary><b>'+esc(source.label)+'</b> · '+state+'</summary>'+
          (BOOT.salesEditor&&credentialStorageReady?'<form id="sales-login-'+key+'">'+
            '<label class="field">Benutzername oder E-Mail<input name="username" type="text" autocomplete="username" maxlength="250" value="'+esc(account.username)+'" required></label>'+
            '<label class="field">Passwort<input name="password" type="password" autocomplete="new-password" maxlength="1000" '+(account.configured?'':'required')+'></label>'+
            (account.configured?'<p class="muted">Passwort leer lassen, um das gespeicherte Passwort zu behalten.</p>':'')+
            '<button class="btn primary" type="submit">Zugang speichern</button><p role="status" data-credential-saved hidden></p></form>':
            '<p>'+(BOOT.salesEditor?'Der Schlüssel für die verschlüsselte Speicherung fehlt.':'Zugänge können von berechtigten Konten bearbeitet werden.')+'</p>')+
          (key==='freelancermap' && BOOT.salesApprover && credentialStorageReady && account.configured ?
            '<button type="button" class="btn" id="sales-reveal-password" title="Gespeichertes Passwort anzeigen" ' +
            'aria-label="Gespeichertes Passwort anzeigen"><svg aria-hidden="true" width="18" height="18" ' +
            'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" style="vertical-align:middle">' +
            '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg></button> ' : '') +
          (key==='freelancermap' && BOOT.salesEditor && account.configured ?
            salesButton('Login testen','id="sales-login-check"') + '<section id="sales-login-trace" aria-label="Login-Protokoll" hidden>' +
            '<ol></ol><p role="status"></p></section>' : '') +
          '<p><a href="'+esc(source.url)+'" target="_blank" rel="noopener noreferrer">Portal öffnen ↗</a></p></details>';
      }).join(''))+
      panel('Erreichbarkeit der Portale',salesButton('Quellen prüfen','id="sales-source-check"')+'<div id="sales-source-run" aria-live="polite"></div>');
    if(BOOT.salesEditor&&credentialStorageReady)for(const key of Object.keys(definitions)){
      submit('sales-login-'+key,async f=>{
        await salesApi('/sources/'+key+'/credentials',{username:f.get('username'),password:f.get('password'),version:credentials[key].version});
        await showSettings();
        const section=body.querySelector('#sales-login-'+key)?.closest('details');
        if (section) {
          section.open = true;
          const status = section.querySelector('[data-credential-saved]');
          status.textContent = f.get('password') ? 'Benutzername und neues Passwort wurden gespeichert und beim erneuten Lesen geprüft.' :
            'Benutzername wurde geprüft. Das bisherige Passwort wurde beibehalten.';
          status.hidden = false;
        }
      });
    }
    bind('sales-reveal-password', () => {
      const dialog = document.createElement('dialog');
      dialog.className = 'panel recruiting-delete-dialog';
      dialog.setAttribute('aria-labelledby','sales-reveal-title');
      dialog.innerHTML = '<h2 id="sales-reveal-title">Freelancermap-Passwort anzeigen</h2>' +
        '<form><label class="field">Dein Holding-Passwort<input type="password" name="holdingPassword" ' +
        'autocomplete="current-password" required autofocus></label><p role="status"></p>' +
        '<div class="actions"><button class="btn" type="button" data-close>Schließen</button>' +
        '<button class="btn primary" type="submit">Bestätigen</button></div></form>' +
        '<div data-revealed hidden><label class="field">Gespeichertes Freelancermap-Passwort' +
        '<input type="text" autocomplete="off" readonly></label><button class="btn" type="button" data-hide>Ausblenden</button></div>';
      const form = dialog.querySelector('form');
      const status = form.querySelector('[role=status]');
      const output = dialog.querySelector('[data-revealed]');
      let hideTimer;
      dialog.querySelector('[data-close]').onclick = () => dialog.close();
      dialog.querySelector('[data-hide]').onclick = () => dialog.close();
      dialog.addEventListener('close', () => {
        clearTimeout(hideTimer);
        output.querySelector('input').value = '';
        form.reset();
        dialog.remove();
      }, { once:true });
      form.onsubmit = async event => {
        event.preventDefault();
        const submitButton = form.querySelector('[type=submit]');
        submitButton.disabled = true;
        status.textContent = '';
        try {
          const { password } = await salesApi('/sources/freelancermap/reveal-password', {
            holdingPassword:new FormData(form).get('holdingPassword'), version:credentials.freelancermap.version,
          });
          if (!active() || !dialog.open || !dialog.isConnected) return;
          form.reset();
          output.querySelector('input').value = password;
          form.remove();
          output.hidden = false;
          dialog.querySelector('[data-hide]').focus();
          hideTimer = setTimeout(() => dialog.close(), 20000);
        } catch (failure) {
          form.reset();
          status.textContent = failure.message;
        } finally { submitButton.disabled = false; }
      };
      body.append(dialog);
      dialog.showModal();
    });
    bind('sales-login-check', async () => {
      const button = body.querySelector('#sales-login-check');
      const trace = body.querySelector('#sales-login-trace');
      const list = trace.querySelector('ol');
      const status = trace.querySelector('[role=status]');
      trace.hidden = false;
      list.replaceChildren();
      status.textContent = 'Login-Test läuft …';
      button.disabled = true;
      try {
        const response = await fetch('/api/sales/sources/freelancermap/login-check', {
          method:'POST', headers:{ 'Content-Type':'application/json', 'X-CSRF-Token':BOOT.csrfToken }, body:'{}',
        });
        if (!response.ok) throw Error((await response.json()).error || 'Login-Test fehlgeschlagen.');
        let pending = '';
        let finished = false;
        for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
          const lines = (pending + chunk).split('\n');
          pending = lines.pop();
          for (const line of lines) {
            if (!line) continue;
            const { type, message } = JSON.parse(line);
            if (type === 'step') {
              const item = document.createElement('li');
              item.textContent = message;
              list.append(item);
            } else {
              status.textContent = message;
              finished = true;
            }
          }
        }
        if (!finished) throw Error('Verbindung zum Login-Test wurde unterbrochen.');
      } catch (failure) { status.textContent = failure.message; }
      finally { button.disabled = false; }
    });
    submit('sales-sources',async f=>{
      await salesApi('/sources',{revision:config.revision,sources:f.getAll('source'),
        keywords:f.get('keywords').split(/[,\n]/).map(x=>x.trim()).filter(Boolean),
        times:f.get('times').split(/[,\n]/).map(x=>x.trim()).filter(Boolean)});
      await showSettings();
    });
    async function refresh() {
      const {run}=await salesApi('/sources');
      const target=body.querySelector('#sales-source-run');
      if(!active()||!target)return;
      const button=body.querySelector('#sales-source-check');
      const running=run&&!run.finished&&Date.now()-new Date(run.started).getTime()<60000;
      button.disabled=!BOOT.salesEditor||Boolean(running);
      if(run) {
        const complete=run.sources.filter(s=>['manual','failed'].includes(s.state)).length;
        const labels={pending:'Offen',running:'In Arbeit',manual:'Manueller Schritt erforderlich',failed:'Fehlgeschlagen'};
        target.innerHTML='<p><progress aria-label="Fortschritt der Quellenprüfung" value="'+complete+'" max="'+run.sources.length+'"></progress> '+
          complete+' / '+run.sources.length+'</p>'+run.sources.map(s=>'<p><b>'+esc(definitions[s.key].label)+'</b> · '+
            esc(!running&&['pending','running'].includes(s.state)?'Unterbrochen':labels[s.state])+' '+esc(s.message)+'</p>').join('');
      }
      if(running)setTimeout(guard(refresh),1000);
    }
    bind('sales-source-check',async()=>{await salesApi('/sources/check',{});await refresh();});
    await refresh();
  }
  const recruitmentAdFields = description =>
    salesField('Originaltext aus der E-Mail oder Ausschreibung','description','textarea',description) +
    '<label class="field">Originaldokument (PDF oder Word)<input type="file" name="attachment" accept=".pdf,.docx"></label>';

  async function recruitmentAdPayload(form) {
    const file = form.get('attachment');
    return { description: form.get('description'), ...(file?.size ? await recruitingFilePayload(file) : {}) };
  }

  async function recruitingFilePayload(file) {
    if (!file?.size) throw Error('Bitte eine Datei auswählen.');
    if (file.size > 10 * 1024 * 1024) throw Error('Datei darf maximal 10 MB groß sein.');
    const data = await new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error('Datei konnte nicht gelesen werden.'));
      reader.readAsDataURL(file);
    });
    return { name:file.name, content:data.split(',')[1] };
  }

  const recruitingExamples = [
    {
      id:'test-dba', name:'Senior Datenbankadministrator · Db2 / PostgreSQL', interval:60,
      status:'Testjob', description:'Für ein hybrides Projekt in Neuss suchen wir Unterstützung im Datenbankbetrieb. Zum Auftrag gehören Administration, Performance-Analyse und Wiederherstellungstests. Einsatz mit zwei Tagen vor Ort pro Woche.',
      requirements:['IBM Db2 LUW','PostgreSQL','Backup','Performance-Tuning'],
      candidates:[
        { id:'dba-1', name:'Mara Beispiel', update:'new', remote:95, onsite:110, available:'Ab 01.02.2027', cost:95, sale:115,
          feedback:'Relevante Db2-Projekte', meeting:'Ja', next:'Fachgespräch vereinbaren', signal:'Grün', fit:10,
          reason:'Db2 LUW, PostgreSQL, Backup und Performance-Tuning im Projektprofil belegt.', documents:[] },
        { id:'dba-2', name:'Leon Muster', update:'updated', communication:true, remote:88, cost:88, sale:108, available:'Offen',
          meeting:'Nein', next:'Vor-Ort-Satz und Verfügbarkeit klären', signal:'Gelb', fit:8,
          reason:'PostgreSQL, Backup und Performance-Tuning belegt. Db2 LUW offen.', documents:[] },
        { id:'dba-3', name:'Nora Testmann', remote:104, onsite:122, available:'Ab 15.02.2027', meeting:'Nein',
          next:'Db2-Erfahrung klären', signal:'Gelb', fit:5, reason:'PostgreSQL und Backup belegt. Schwerpunkt Oracle.', documents:[] },
      ],
    },
    {
      id:'test-infrastruktur', name:'IT Infrastructure & User Services Manager', interval:120,
      status:'Testjob', description:'Gesucht wird eine Projektleitung für den Betrieb von Microsoft 365 und die Modernisierung des Arbeitsplatzes. Aufgaben sind die Koordination des Service Desks und die Einführung von Intune. Hybrider Einsatz mit wöchentlichem Termin in Düsseldorf.',
      requirements:['Microsoft 365','Intune','Entra ID','ITIL'],
      candidates:[
        { id:'it-1', name:'Elif Beispiel', remote:105, onsite:125, available:'Ab 18.01.2027', cost:105, sale:130,
          feedback:'Erfahrung in zwei vergleichbaren Rollouts', meeting:'Ja', next:'Technisches Gespräch', signal:'Grün', fit:10,
          reason:'Microsoft 365, Intune, Entra ID und ITIL aus vergleichbaren Rollouts.', documents:[] },
        { id:'it-2', name:'Jonas Muster', update:'new', remote:90, onsite:108, available:'Ab 01.02.2027', cost:90, sale:115,
          meeting:'Nein', next:'Profil intern besprechen', signal:'Grün', fit:8,
          reason:'Microsoft 365, Intune und ITIL belegt. Entra ID noch offen.', documents:[] },
        { id:'it-3', name:'Lina Testfeld', onsite:118, available:'Ab 01.03.2027', meeting:'Nein', next:'Remote-Satz erfragen',
          signal:'Gelb', fit:5, reason:'Microsoft 365 und ITIL belegt. Intune und Entra ID noch offen.', documents:[] },
        { id:'it-4', name:'Tobias Beispieldorf', remote:92, onsite:110, available:'Nach Absprache', meeting:'Nein',
          next:'Frühesten Starttermin klären', signal:'Gelb', fit:3, reason:'ITIL belegt. Schwerpunkt Netzwerkinfrastruktur.', documents:[] },
      ],
    },
  ];

  const demoArchiveKey = 'ch_recruiting_demo_archive:' + BOOT.user?.id;
  const archivedExamples = () => {
    try { return JSON.parse(localStorage.getItem(demoArchiveKey) || '[]'); }
    catch { return []; }
  };

  const recruitingRunTime = new Intl.DateTimeFormat('de-DE', {
    day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'Europe/Berlin',
  });

  function recruitingJobStatus(job) {
    const activity = ['Wartet auf Windows-Helfer','Wartet auf Anmeldung','Import läuft'].includes(job.status) ? job.status :
      job.status === 'Läuft' ? 'Freelancermap wird geprüft …' :
      job.status === 'Geplant' ? 'Wartet auf den Start …' : '';
    const label = { 'Läuft':'In Arbeit', 'Hinweise prüfen':'Abgeschlossen · Hinweise prüfen' }[job.status] || job.status;
    return '<p><strong>' + esc(label) + '</strong> · ' + job.count + ' Bewerbungen</p><p>Intervall ' + job.interval + ' Minuten' +
        (job.last ? ' · Letzter Lauf ' + esc(recruitingRunTime.format(job.last).replace(',', '')) : '') +
        (job.next && !activity ? ' · Next Run at ' + esc(recruitingRunTime.format(job.next).replace(',', '')) : '') + '</p>' +
        (activity ? '<p>' + activity + '</p><progress aria-label="' + activity + '"></progress>' : '') +
        (job.issues.length ? '<ul>' + job.issues.map(issue => '<li>' + esc(issue) + '</li>').join('') + '</ul>' : '');
  }

  async function showRecruiting({ savedId, notice } = {}) {
    const liveJobs = await salesApi('/recruiting-jobs');
    const jobs = [...liveJobs, ...recruitingExamples.filter(example => !archivedExamples().includes(example.id)).map(example => ({
      ...example, count: example.candidates.length, issues: [], demo: true,
      unread: example.candidates.filter(item => item.update).length,
    }))];
    if (!active()) return;
    body.innerHTML = '<div class="recruiting-layout">' + panel('freelancermap-Jobs',
      '<div class="recruiting-toolbar"><button class="btn" type="button" id="recruit-refresh">Aktualisieren</button>' +
      '<a class="btn" href="#settings-freelancermap">freelancermap-Konfig</a></div>' +
      (notice ? '<p role="status">' + esc(notice) + '</p>' : '') +
      jobs.map(job => '<article class="recruiting-job"' + (job.id === savedId ? ' data-saved' : '') + '><div class="recruiting-job-head"><h3>' + esc(job.name) + '</h3>' +
        (job.unread ? '<span class="recruiting-unread" title="' + job.unread + ' neue oder aktualisierte Bewerbungen" aria-label="' +
          job.unread + ' neue oder aktualisierte Bewerbungen">' + job.unread + '</span>' : '') +
        (job.demo ? '' : '<button type="button" class="btn recruiting-edit" data-edit-recruit="' + esc(job.id) +
          '" aria-label="Job bearbeiten" title="Job bearbeiten">✎</button>') +
        '<button type="button" class="btn recruiting-edit recruiting-delete" data-archive-recruit="' + esc(job.id) +
        '" aria-label="Job entfernen" title="Job entfernen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M4 6h16M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7"/></svg></button>' + '</div><div data-recruit-status="' + esc(job.id) + '">' +
        recruitingJobStatus(job) + '</div>' +
        '<div class="actions"><button type="button" class="btn primary" data-open-recruit="' + esc(job.id) +
        '">Bewerbungen und Ausschreibung</button>' + (job.demo ? '' : [['start','Starten'],['guided','Im Browser ausführen'],['run','Serverlauf'],['pause','Pausieren']].map(([action,label]) =>
          '<button class="btn" type="button" data-job="' + esc(job.id) + '" data-job-action="' + action + '">' +
          label + '</button>').join('')) + '</div></article>').join('')) +
      panel('Job einrichten', '<form id="recruit-create">' +
        salesField('Jobname','name','text','',true) + salesField('freelancermap-Projektlink','project','url','',true) +
        salesField('Intervall in Minuten (mindestens 15)','interval','number','60',true) +
        '<fieldset><legend>Stellenausschreibung</legend>' + recruitmentAdFields('') + '</fieldset>' +
        '<div id="recruit-create-feedback" hidden></div>' +
        '<button class="btn primary" type="submit">Job speichern</button></form>') + '</div>';
    body.querySelector('#recruit-refresh').onclick = guard(showRecruiting);
    body.querySelector('#recruit-create [name=project]').oninput = () => {
      body.querySelector('#recruit-create-feedback').hidden = true;
    };
    submit('recruit-create', async fields => {
      const { attachment, ...job } = Object.fromEntries(fields);
      const feedback = body.querySelector('#recruit-create-feedback');
      feedback.hidden = true;
      const advertisement = await recruitmentAdPayload(fields);
      const created = await salesApi('/recruiting-jobs', { ...job, ...advertisement });
      if (!feedback.isConnected || !active()) return;
      if (!created.existing) return showRecruiting({ savedId:created.id, notice:'Job „' + job.name.trim() + '“ wurde angelegt.' });
      feedback.innerHTML = '<p role="status">Für diesen Projektlink gibt es bereits den Job <strong>' + esc(created.name) +
        '</strong>. Du kannst ihn öffnen oder die eingegebene Ausschreibung dort speichern.</p>' +
        '<div class="actions">' + salesButton('Vorhandenen Job öffnen','data-open-existing') +
        (advertisement.description.trim() || advertisement.content ?
          salesButton('Ausschreibung im vorhandenen Job aktualisieren','data-update-existing') : '') + '</div>';
      feedback.hidden = false;
      feedback.querySelector('[data-open-existing]').onclick = guard(() => recruitingDetail(created.id, created.name));
      const update = feedback.querySelector('[data-update-existing]');
      if (update) update.onclick = guard(async () => {
        update.disabled = true;
        try {
          const current = new FormData(feedback.closest('form'));
          await salesApi('/recruiting-jobs/' + encodeURIComponent(created.id) + '/advertisement', await recruitmentAdPayload(current));
          if (active() && feedback.isConnected) await showRecruiting({ savedId:created.id,
            notice:'Ausschreibung für „' + created.name + '“ wurde aktualisiert.' });
        } finally { update.disabled = false; }
      });
    });
    for (const link of body.querySelectorAll('[data-open-recruit]')) {
      link.onclick = guard(() => recruitingDetail(link.dataset.openRecruit, jobs.find(job => job.id === link.dataset.openRecruit).name));
    }
    for (const edit of body.querySelectorAll('[data-edit-recruit]')) {
      edit.onclick = guard(() => editRecruitingJob(jobs.find(job => job.id === edit.dataset.editRecruit)));
    }
    for (const remove of body.querySelectorAll('[data-archive-recruit]')) {
      remove.onclick = guard(async () => {
        const job = jobs.find(item => item.id === remove.dataset.archiveRecruit);
        if (!await confirmRecruitingRemoval(job)) return;
        remove.disabled = true;
        try {
          if (job.demo) localStorage.setItem(demoArchiveKey, JSON.stringify([...archivedExamples(), job.id]));
          else await salesApi('/recruiting-jobs/' + encodeURIComponent(job.id) + '/archive', {});
          await showRecruiting();
        } finally { remove.disabled = false; }
      });
    }
    const listView = body.querySelector('.recruiting-layout');
    const statusPanels = new Map(Array.from(listView.querySelectorAll('[data-recruit-status]'),
      panel => [panel.dataset.recruitStatus, panel]));
    let statusRequest = 0;
    async function refreshJobStatus() {
      const request = ++statusRequest;
      const currentJobs = await salesApi('/recruiting-jobs');
      if (request !== statusRequest || !active() || !listView.isConnected) return;
      for (const job of currentJobs) {
        const status = statusPanels.get(job.id);
        if (!status) continue;
        const html = recruitingJobStatus(job);
        if (status.dataset.rendered !== html) {
          status.innerHTML = html;
          status.dataset.rendered = html;
        }
      }
    }
    async function pollJobStatus() {
      if (!active() || !listView.isConnected) return;
      try { await refreshJobStatus(); }
      catch { /* Retry on the next poll. */ }
      if (active() && listView.isConnected) setTimeout(pollJobStatus, 4000);
    }
    setTimeout(pollJobStatus, 4000);
    for (const control of body.querySelectorAll('[data-job-action]')) {
      control.onclick = guard(async () => {
        control.disabled = true;
        try {
          const result = await salesApi('/recruiting-jobs/' + control.dataset.job + '/' + control.dataset.jobAction, {});
          if (control.dataset.jobAction === 'guided' && /^ceremesiz-recruiting:\/\/run\/[a-f0-9]{64}$/.test(result.launchUrl)) {
            const fallback = document.createElement('a');
            fallback.href = result.launchUrl;
            fallback.textContent = 'Windows-Helfer erneut öffnen';
            fallback.className = 'btn';
            control.parentElement.querySelector('[data-guided-open]')?.remove();
            fallback.dataset.guidedOpen = '';
            control.after(fallback);
            fallback.click();
          }
          await refreshJobStatus();
        } finally { control.disabled = false; }
      });
    }
  }

  async function confirmRecruitingRemoval(job) {
    const dialog = document.createElement('dialog');
    dialog.className = 'panel recruiting-delete-dialog';
    dialog.setAttribute('aria-labelledby','recruiting-remove-title');
    dialog.setAttribute('aria-describedby','recruiting-remove-description');
    dialog.innerHTML = '<h2 id="recruiting-remove-title">Job entfernen?</h2>' +
      '<p id="recruiting-remove-description"><strong>' + esc(job.name) + '</strong> wird aus der Jobliste entfernt.' +
      (job.demo ? '' : ' Der Zeitplan wird deaktiviert und die Bewerbungen werden archiviert.') + '</p>' +
      '<form method="dialog"><div class="actions"><button type="submit" class="btn" value="cancel" autofocus>Abbrechen</button>' +
      '<button type="submit" class="btn recruiting-confirm-delete" value="remove">Job entfernen</button></div></form>';
    body.append(dialog);
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
        const confirmed = dialog.returnValue === 'remove';
        dialog.remove();
        resolve(confirmed);
      }, { once:true });
      dialog.showModal();
    });
  }

  async function editRecruitingJob(job) {
    const route = '/recruiting-jobs/' + encodeURIComponent(job.id);
    const detail = await salesApi(route);
    if (!active()) return;
    const unread = detail.unread;
    body.innerHTML = '<div class="recruiting-detail-head"><button type="button" class="btn" id="recruit-back">Zurück zu den Jobs</button>' +
      '<span class="recruiting-unread" data-detail-unread' + (unread ? '' : ' hidden') + ' title="Ungelesene Änderungen">' +
      unread + '</span></div>' +
      panel('Job bearbeiten', '<form id="recruit-edit-form">' +
        salesField('Jobname','name','text',job.name,true) + salesField('freelancermap-Projektlink','project','url',job.project,true) +
        salesField('Intervall in Minuten','interval','number',job.interval,true) +
        '<fieldset><legend>Spalten für diesen Job ausblenden</legend>' +
        detail.columns.filter(column => column.enabled && column.id !== 'name').map(column =>
          '<label class="employee-flag"><input type="checkbox" name="hiddenColumns" value="' + esc(column.id) +
          '"' + (detail.hiddenColumns.includes(column.id) ? ' checked' : '') + '> ' + esc(column.label) + '</label>').join('') +
        '</fieldset><button type="submit" class="btn primary">Änderungen speichern</button></form>');
    body.querySelector('#recruit-back').onclick = guard(showRecruiting);
    submit('recruit-edit-form', async fields => {
      await salesApi(route + '/edit', { name:fields.get('name'), project:fields.get('project'), interval:fields.get('interval'),
        hiddenColumns:fields.getAll('hiddenColumns') });
      await showRecruiting();
    });
  }

  async function showRecruitingConfig() {
    const entries = await salesApi('/recruiting-jobs/columns');
    if (!active()) return;
    let savedIds = entries.map(column => column.id);
    function render() {
      body.innerHTML = '<a class="btn" href="#vertrieb-freelancer">Zurück zu den Jobs</a>' +
        panel('Bewerberspalten', '<p>Hinweise werden beim nächsten Abruf als Feldbezeichnungen ausgewertet. ' +
          'Beim Auslesen von Stundensätzen, Verfügbarkeit und Zusatzspalten zählen alternative Bezeichnungen, beispielsweise <strong>Einsatzbeginn | Verfügbar ab</strong>.</p>' +
          '<form id="recruit-columns"><div data-column-list>' + entries.map(column =>
          '<div class="recruiting-column-row" data-column="' + esc(column.id) + '">' +
          '<button class="btn recruiting-column-handle" type="button" draggable="true" aria-keyshortcuts="ArrowUp ArrowDown" ' +
          'aria-label="' + esc(column.label) + ' verschieben" title="Ziehen oder Pfeiltasten verwenden">⠿</button>' +
          salesField('Spaltenname','label','text',column.label,true) +
          salesField('Hinweis zum Auslesen','hint','text',column.hint) +
          '<label><input type="checkbox" name="enabled"' + (column.enabled ? ' checked' : '') +
          (column.id === 'name' ? ' disabled' : '') + '> Anzeigen</label>' +
          (column.id.startsWith('custom-') ? '<button type="button" class="btn" data-remove-column aria-label="Spalte entfernen">🗑</button>' : '') +
          '</div>').join('') + '</div><div class="actions"><button type="button" class="btn" id="recruit-add-column">Spalte hinzufügen</button> ' +
          '<button type="submit" class="btn primary">Konfiguration speichern</button></div></form>');
      function read() {
        return [...body.querySelectorAll('[data-column]')].map(row => ({
          id:row.dataset.column, label:row.querySelector('[name=label]').value, hint:row.querySelector('[name=hint]').value,
          enabled:row.querySelector('[name=enabled]').checked,
        }));
      }
      const list = body.querySelector('[data-column-list]');
      let dragged;
      let moving = false;
      async function move(row, target, after) {
        if (moving || target === row) return;
        moving = true;
        const before = [...list.children];
        target.insertAdjacentElement(after ? 'afterend' : 'beforebegin', row);
        try {
          const ids = read().map(column => column.id).filter(id => savedIds.includes(id));
          if (ids.length === savedIds.length) {
            await salesApi('/recruiting-jobs/columns/order', { ids });
            savedIds = ids;
          }
        } catch (failure) {
          list.append(...before);
          throw failure;
        } finally { moving = false; }
      }
      list.ondragstart = event => {
        const handle = event.target.closest('.recruiting-column-handle');
        if (!handle || moving) { event.preventDefault(); return; }
        dragged = handle.closest('[data-column]');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', dragged.dataset.column);
      };
      list.ondragover = event => {
        const target = event.target.closest('[data-column]');
        if (!dragged || !target || target === dragged) return;
        event.preventDefault();
        list.querySelector('[data-drop]')?.removeAttribute('data-drop');
        target.setAttribute('data-drop','');
      };
      list.ondrop = event => {
        const target = event.target.closest('[data-column]');
        const row = dragged;
        dragged = null;
        list.querySelector('[data-drop]')?.removeAttribute('data-drop');
        if (!row || !target) return;
        event.preventDefault();
        const rect = target.getBoundingClientRect();
        void guard(() => move(row,target,event.clientY > rect.top + rect.height / 2))();
      };
      list.ondragend = () => {
        dragged = null;
        list.querySelector('[data-drop]')?.removeAttribute('data-drop');
      };
      list.onkeydown = event => {
        const handle = event.target.closest('.recruiting-column-handle');
        if (!handle || !['ArrowUp','ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const row = handle.closest('[data-column]');
        const after = event.key === 'ArrowDown';
        const target = after ? row.nextElementSibling : row.previousElementSibling;
        if (target) void guard(async () => { await move(row,target,after); handle.focus(); })();
      };
      body.querySelector('#recruit-add-column').onclick = guard(() => {
        if(entries.length >= 35) throw Error('Maximal 35 Spalten sind möglich.');
        entries.splice(0,entries.length,...read());
        entries.push({ id:'custom-' + crypto.randomUUID(), label:'Neue Spalte', hint:'', enabled:true });
        render();
        body.querySelector('[data-column-list] > :last-child [name=label]').select();
      });
      for(const remove of body.querySelectorAll('[data-remove-column]')) {
        remove.onclick = guard(() => {
          const key = remove.closest('[data-column]').dataset.column;
          const values = read().filter(column => column.id !== key);
          entries.splice(0,entries.length,...values);
          render();
        });
      }
      submit('recruit-columns', async () => {
        const saved = await salesApi('/recruiting-jobs/columns',{columns: read()});
        entries.splice(0,entries.length,...saved);
        savedIds = saved.map(column => column.id);
        render();
        body.querySelector('h2').insertAdjacentHTML('afterend','<p role="status">Konfiguration gespeichert.</p>');
      });
    }
    render();
  }

  function openCandidateDocuments(route, item, control) {
    const path = route + '/candidates/' + encodeURIComponent(item.id) + '/documents';
    const dialog = document.createElement('dialog');
    dialog.className = 'panel recruiting-delete-dialog';
    dialog.setAttribute('aria-labelledby', 'recruiting-documents-title');
    dialog.innerHTML = '<h2 id="recruiting-documents-title">Dokumente · ' + esc(item.name) + '</h2>' +
      '<div data-files></div><form><label class="field">Lebenslauf hochladen (PDF oder DOCX, bis 10 MB)' +
      '<input type="file" name="attachment" accept=".pdf,.docx" required></label>' +
      '<p role="status" data-file-status></p><div class="actions">' +
      '<button class="btn" type="button" data-close>Schließen</button>' +
      '<button class="btn primary" type="submit">Hochladen</button></div></form>';
    const files = dialog.querySelector('[data-files]');
    function renderFiles() {
      files.innerHTML = item.documents.length ? '<ul>' + item.documents.map(file => {
        const url = '/api/sales' + path + '/' + encodeURIComponent(file.key);
        return '<li>' + esc(file.name) + ' · ' + (/\.pdf$/i.test(file.name) ?
          '<a href="' + url + '" target="_blank" rel="noopener">Ansehen</a> · ' : '') +
          '<a href="' + url + '?download=1">Herunterladen</a></li>';
      }).join('') + '</ul>' : '<p>Für diese Bewerbung sind noch keine Dokumente vorhanden.</p>';
    }
    renderFiles();
    const form = dialog.querySelector('form');
    const submitButton = form.querySelector('[type=submit]');
    form.onsubmit = async event => {
      event.preventDefault();
      const status = dialog.querySelector('[data-file-status]');
      submitButton.disabled = true;
      status.textContent = 'Datei wird hochgeladen …';
      try {
        const file = await salesApi(path, await recruitingFilePayload(new FormData(form).get('attachment')));
        if (!item.documents.some(document => document.key === file.key)) item.documents.push(file);
        control.parentElement.querySelector('[data-document-count]').textContent = item.documents.length;
        form.reset();
        renderFiles();
        status.textContent = 'Datei gespeichert.';
      } catch (error) { status.textContent = error.message; }
      finally { submitButton.disabled = false; }
    };
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove(), { once:true });
    body.append(dialog);
    dialog.showModal();
  }

  const recruitingSort = new Map(), recruitingSavedAt = new Map();
  async function recruitingDetail(id, title) {
    const route = '/recruiting-jobs/' + encodeURIComponent(id);
    const fileBase = '/api/sales' + route;
    const demo = recruitingExamples.find(job => job.id === id);
    const detail = demo ? { ...demo, columns:await salesApi('/recruiting-jobs/columns'), hiddenColumns:[] } : await salesApi(route);
    if (!active()) return;
    const criteria = detail.requirements.length
      ? '<ul class="recruiting-criteria">' + detail.requirements.map(term => '<li>' + esc(term) + '</li>').join('') + '</ul>'
      : '<p class="muted">Aus der Ausschreibung wurden noch keine fachlichen Kriterien erkannt.</p>';
    const fields = detail.columns.filter(column => column.enabled && !detail.hiddenColumns.includes(column.id));
    const showRowActions = fields.some(column => column.id === 'actions');
    if (!showRowActions && (!demo || detail.candidates.some(item => item.update))) fields.push({ id:'actions', label:'Aktionen' });
    const starsKey = 'recruiting-candidate-stars:' + id;
    let stars;
    try { stars = new Set(JSON.parse(localStorage.getItem(starsKey) || '[]')); }
    catch { stars = new Set(); }
    const rowMark = kind => kind === 'new' ? 'Neu' : kind === 'manual' ? 'Ungelesen' : 'Aktualisiert';
    const seenLabel = unread => unread ? '✓ Gesehen' : 'Als ungelesen markieren';
    const rows = detail.candidates.map(item => {
      const margin = typeof item.sale === 'number' && typeof item.remote === 'number'
        ? new Intl.NumberFormat('de-DE',{maximumFractionDigits:2}).format(item.sale - item.remote) : '–';
      const icon = path => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="' + path + '"/></svg>';
      const documents = demo ? '–' : '<div class="recruiting-row-actions"><button class="btn" type="button" ' +
        'data-candidate-documents title="Bewerberdokumente" aria-label="Bewerberdokumente · ' + esc(item.name) + '">' +
        icon('M3 19V5h7l2 3h9v11z') + '</button><span data-document-count>' + item.documents.length + '</span></div>';
      const acknowledge = (!demo || item.update) ? '<button type="button" class="btn recruiting-ack" data-seen' +
        (!demo && !BOOT.salesEditor ? ' disabled' : '') + '>' + seenLabel(item.update) + '</button>' : '';
      const actions = '<div class="recruiting-row-actions">' + acknowledge +
        (showRowActions ? '<button class="btn" type="button" title="Bewerbung entfernen" aria-label="Bewerbung entfernen" data-remove-row' +
        (demo || !BOOT.salesEditor ? ' disabled' : '') + '>' + icon('M4 6h16M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7') + '</button>' : '') +
        '</div><small class="recruiting-save-status" role="status"></small>';
      const starred = stars.has(item.id);
      return '<tr data-candidate="' + esc(item.id) + '"' + (item.update ? ' data-update' : '') +
        (starred ? ' data-starred' : '') + '>' +
        fields.map(({id:field,label}) => {
          if (field === 'margin') return '<td data-recruit-margin>' + margin + '</td>';
          if (field === 'documents') return '<td>' + documents + '</td>';
          if (field === 'communication') {
            if (!item.communication) return '<td>–</td>';
            return '<td class="recruiting-communication">' + (demo ? 'Antwort erforderlich' :
              '<a href="https://www.freelancermap.de/app/pobox/main?id=' + encodeURIComponent(item.id) +
              '" target="_blank" rel="noopener">Antwort erforderlich ↗</a>') + '</td>';
          }
          if (field === 'actions') return '<td>' + actions + '</td>';
          const attrs = ' aria-label="' + esc(label + ' · ' + item.name) + '" data-candidate-field="' + field + '"' +
            (demo || !BOOT.salesEditor ? ' readonly' : '');
          const value = esc(String(item[field] ?? ''));
          const multiline = field === 'reason' || field === 'next';
          const input = multiline ? '<textarea' + attrs + ' rows="3" maxlength="' +
            (field === 'reason' ? 2000 : 500) + '">' + value + '</textarea>' :
            '<input' + attrs + ' value="' + value + '" maxlength="500">';
          if (field !== 'name') return '<td>' + input + '</td>';
          return '<td><div class="recruiting-candidate-name"><button class="recruiting-star" type="button" data-star-row ' +
            'aria-label="' + esc(item.name + ' hervorheben') + '" aria-pressed="' + starred + '">' +
            (starred ? '★' : '☆') + '</button>' + input + '<span class="recruiting-update"' +
            (item.update ? '>' + rowMark(item.update) : ' hidden>') + '</span></div></td>';
        }).join('') + '</tr>';
    }).join('');
    const unread = demo ? detail.candidates.filter(item => item.update).length : detail.unread;
    body.innerHTML = '<div class="recruiting-detail-head"><button type="button" class="btn" id="recruit-back">Zurück zu den Jobs</button>' +
      '<span class="recruiting-unread" data-detail-unread' + (unread ? '' : ' hidden') + ' title="Ungelesene Änderungen">' +
      unread + '</span></div>' +
      (demo ? panel(title + ' · Stellenausschreibung', '<p class="muted">Testjob · Fiktive Bewerbungen</p><p>' +
        esc(detail.description) + '</p><h3>Erkannte fachliche Kriterien</h3>' + criteria) :
      panel(title + ' · Stellenausschreibung', '<form id="recruit-ad">' +
        recruitmentAdFields(detail.description) +
        (detail.attachment ? '<a href="' + fileBase + '/advertisement" target="_blank" rel="noopener">' + esc(detail.attachment) + '</a>' : '') +
        '<button type="submit" class="btn primary">Ausschreibung speichern</button></form><h3>Erkannte fachliche Kriterien</h3>' +
        criteria + (detail.attachmentReadable === false ? '<p class="muted">Aus dem Anhang konnte kein Text gelesen werden. Füge bei einem Scan den Ausschreibungstext ein.</p>' : ''))) +
      panel('Bewerbungen',
        (demo ? '' : '<form id="recruit-local-import"><label class="field">Bewerbungen aus Importpaket (.json)' +
        '<input type="file" name="package" accept=".json,application/json" required></label><div class="actions recruiting-import-actions">' +
        '<button type="submit" class="btn">Importieren</button><button type="button" class="btn" id="recruit-show-add" ' +
        'aria-expanded="false" aria-controls="recruit-add-candidate">Bewerber hinzufügen</button></div>' +
        '<p role="status" id="recruit-import-status"></p></form>' +
        (BOOT.salesEditor ? '<p class="muted" data-autosave aria-live="polite"></p>' : '') +
        '<form id="recruit-add-candidate" class="recruiting-add-form" hidden>' +
        '<label class="field">Name<input name="name" required maxlength="150"></label>' +
        '<button class="btn primary" type="submit">Hinzufügen</button><button class="btn" type="button" data-cancel-add>Abbrechen</button></form>') +
        (rows ? '<div style="overflow:auto"><table class="recruiting-table"><thead><tr>' +
        fields.map(({id: field, label}) => '<th scope="col"' + (field === 'fit' ? ' aria-sort="none"' : '') +
          '>' + (field === 'fit' ? '<button class="recruiting-fit-sort" type="button">' + esc(label) +
            '<span aria-hidden="true">↕</span></button>' : esc(label)) + '</th>').join('') + '</tr></thead><tbody>' +
        rows + '</tbody></table></div>' : '<p>Der Job hat noch keine Bewerbungen übernommen.</p>'));
    body.querySelector('#recruit-back').onclick = guard(showRecruiting);
    for (const star of body.querySelectorAll('[data-star-row]')) {
      const row = star.closest('[data-candidate]');
      const candidateId = row.dataset.candidate;
      star.onclick = () => {
        const selected = !stars.has(candidateId);
        if (selected) stars.add(candidateId);
        else stars.delete(candidateId);
        try { localStorage.setItem(starsKey, JSON.stringify([...stars])); } catch {}
        row.toggleAttribute('data-starred', selected);
        star.setAttribute('aria-pressed', String(selected));
        star.textContent = selected ? '★' : '☆';
      };
    }
    const sortControl = body.querySelector('.recruiting-fit-sort');
    if (sortControl) {
      const tableBody = sortControl.closest('table').tBodies[0];
      function sortRows(direction) {
        const fit = row => {
          const value = row.querySelector('[data-candidate-field="fit"]').value.trim();
          return value && Number.isFinite(Number(value)) ? Number(value) : null;
        };
        const sorted = [...tableBody.rows].sort((a, b) => {
          const left = fit(a), right = fit(b);
          if (left === null || right === null) return Number(left === null) - Number(right === null);
          return direction === 'asc' ? left - right : right - left;
        });
        tableBody.append(...sorted);
        sortControl.closest('th').setAttribute('aria-sort', direction === 'asc' ? 'ascending' : 'descending');
        sortControl.querySelector('span').textContent = direction === 'asc' ? '↑' : '↓';
        sortControl.title = direction === 'asc' ? 'Absteigend sortieren' : 'Aufsteigend sortieren';
        recruitingSort.set(id, direction);
      }
      sortControl.title = 'Aufsteigend sortieren';
      sortControl.onclick = () => sortRows(recruitingSort.get(id) === 'asc' ? 'desc' : 'asc');
      if (recruitingSort.has(id)) sortRows(recruitingSort.get(id));
    }
    if (!demo) {
      const addButton = body.querySelector('#recruit-show-add');
      const addForm = body.querySelector('#recruit-add-candidate');
      function showAdd(open) {
        addForm.hidden = !open;
        addButton.setAttribute('aria-expanded', String(open));
        if (open) addForm.elements.name.focus();
        else addButton.focus();
      }
      addButton.disabled = !BOOT.salesEditor;
      addButton.onclick = () => showAdd(addForm.hidden);
      addForm.querySelector('[data-cancel-add]').onclick = () => showAdd(false);
      submit('recruit-add-candidate', async form => {
        const item = await salesApi(route + '/candidates', { name: form.get('name') });
        await recruitingDetail(id, title);
        const row = body.querySelector('tr[data-candidate="' + CSS.escape(item.id) + '"]');
        const nextField = row?.querySelector('[data-candidate-field]:not([data-candidate-field="name"])');
        (nextField || row?.querySelector('[data-candidate-field]'))?.focus();
      });
    }
    for (const control of body.querySelectorAll('[data-seen]')) {
      control.onclick = guard(async () => {
        const row = control.closest('[data-candidate]');
        const item = detail.candidates.find(candidate => candidate.id === row.dataset.candidate);
        const markAsSeen = Boolean(item.update);
        const endpoint = route + '/candidates/' + encodeURIComponent(item.id);
        const badge = body.querySelector('[data-detail-unread]');
        control.disabled = true;
        try {
          if (markAsSeen) {
            const result = demo ? { acknowledged:true, unread:Number(badge.textContent) - 1 } :
              await salesApi(endpoint + '/seen', { seq:item.updateSeq });
            badge.textContent = result.unread;
            if (!result.acknowledged) throw Error('Für diese Bewerbung gibt es neuere Änderungen. Bitte den Job erneut öffnen.');
            delete item.update;
            delete item.updateSeq;
            row.querySelector('.recruiting-update').hidden = true;
          } else {
            const result = await salesApi(endpoint + '/unread', {});
            item.update = result.update.kind;
            item.updateSeq = result.update.seq;
            badge.textContent = result.unread;
            const marker = row.querySelector('.recruiting-update');
            marker.textContent = rowMark(item.update);
            marker.hidden = false;
          }
          badge.hidden = Number(badge.textContent) === 0;
          row.toggleAttribute('data-update', Boolean(item.update));
          control.textContent = seenLabel(item.update);
          if (demo) control.remove();
        } finally { control.disabled = false; }
      });
    }
    if (demo) return;
    for (const control of body.querySelectorAll('[data-candidate-documents]')) {
      control.onclick = guard(() => {
        const item = detail.candidates.find(candidate => candidate.id === control.closest('[data-candidate]').dataset.candidate);
        openCandidateDocuments(route, item, control);
      });
    }
    submit('recruit-local-import', async form => {
      const status = body.querySelector('#recruit-import-status');
      status.textContent = 'Importpaket wird gelesen …';
      try {
        const file = form.get('package');
        if (!file?.size || file.size > 200 * 1024 * 1024) throw Error('Bitte ein Importpaket bis 200 MB auswählen.');
        const { project, candidates } = JSON.parse(await file.text());
        if (!Array.isArray(candidates) || candidates.some(item => !item || !Array.isArray(item.files) ||
          item.files.some(document => !document?.name || !document?.content))) throw Error('Ungültiges Importpaket.');
        const expected = candidates.reduce((total, item) => total + item.files.length, 0);
        await salesApi(route + '/import-candidates', { project, candidates:candidates.map(({files,...item}) => item) });
        let uploaded = 0;
        const checked = [];
        for (const candidate of candidates) for (const document of candidate.files) {
          status.textContent = uploaded + ' von ' + expected + ' Dateien übernommen …';
          const base = route + '/candidates/' + encodeURIComponent(candidate.id) + '/documents';
          const result = await salesApi(base, document);
          checked.push({ candidateId:candidate.id, key:result.key, name:result.name });
          uploaded++;
        }
        const current = await salesApi(route);
        const byId = new Map(current.candidates.map(item => [item.id,item]));
        if (candidates.some(item => !byId.has(item.id)) || checked.some(file => !byId.get(file.candidateId)?.documents
          .some(document => document.name === file.name && document.key === file.key))) throw Error('Die Importkontrolle ist fehlgeschlagen.');
        if (!active()) return;
        await recruitingDetail(id, title);
        const result = body.querySelector('#recruit-import-status');
        if (result) result.textContent = candidates.length + ' Bewerbungen und ' + uploaded + ' Dateien in Holding geprüft.';
      } catch (failure) { status.textContent = failure.message; }
    });
    submit('recruit-ad', async form => {
      await salesApi(route + '/advertisement', await recruitmentAdPayload(form));
      await recruitingDetail(id, title);
    });
    const autosaveStorageKey = 'recruiting-autosaved-at:' + id;
    const autosave = body.querySelector('[data-autosave]');
    const pending = new Set(), failures = new Set();
    if (autosave) body.querySelector('#recruit-back').onclick = guard(async () => {
      if (pending.size) throw Error(failures.size ? 'Bitte korrigiere die noch offenen Eingaben.' : 'Die Änderungen werden noch gespeichert.');
      await showRecruiting();
    });
    function protectEdits(event) {
      if (!autosave.isConnected) {
        window.removeEventListener('beforeunload', protectEdits);
        return;
      }
      event.preventDefault();
      event.returnValue = '';
    }
    function refreshAutosave() {
      if (!autosave?.isConnected) return;
      let last = recruitingSavedAt.get(id);
      if (last === undefined) {
        try { last = Number(localStorage.getItem(autosaveStorageKey)) || undefined; } catch {}
      }
      const label = failures.size ? 'Änderungen konnten nicht vollständig gespeichert werden.' :
        pending.size ? 'Änderungen werden automatisch gespeichert …' :
        last !== undefined ? 'Zuletzt automatisch gespeichert um ' + new Date(last).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin' }) : 'Automatisches Speichern aktiv';
      if (autosave.textContent !== label) autosave.textContent = label;
    }
    refreshAutosave();
    for (const row of body.querySelectorAll('[data-candidate]')) {
      if (!BOOT.salesEditor) continue;
      const endpoint = route + '/candidates/' + encodeURIComponent(row.dataset.candidate);
      const status = row.querySelector('.recruiting-save-status');
      const original = detail.candidates.find(item => item.id === row.dataset.candidate);
      const inputs = [...row.querySelectorAll('[data-candidate-field]')];
      const savedValue = input => String(original[input.dataset.candidateField] ?? '');
      const changes = () => Object.fromEntries(inputs.filter(input => input.value !== savedValue(input))
        .map(input => [input.dataset.candidateField, input.value]));
      let timer, saving = false, editedDuringSave = false;
      const remove = row.querySelector('[data-remove-row]');
      function settle() {
        pending.delete(row);
        if (!pending.size) window.removeEventListener('beforeunload', protectEdits);
        refreshAutosave();
      }
      async function persist() {
        clearTimeout(timer);
        if (saving) return;
        const values = changes();
        if (!Object.keys(values).length) { settle(); return; }
        saving = true;
        editedDuringSave = false;
        if (remove) remove.disabled = true;
        try {
          const result = await salesApi(endpoint, { values });
          Object.assign(original, result.values);
          for (const input of inputs) {
            const field = input.dataset.candidateField;
            if (Object.hasOwn(values, field) && input.value === values[field]) input.value = savedValue(input);
          }
          const margin = row.querySelector('[data-recruit-margin]');
          if (margin) margin.textContent = typeof original.sale === 'number' && typeof original.remote === 'number'
            ? new Intl.NumberFormat('de-DE',{maximumFractionDigits:2}).format(original.sale - original.remote) : '–';
          const savedAt = Date.now();
          recruitingSavedAt.set(id, savedAt);
          try { localStorage.setItem(autosaveStorageKey, String(savedAt)); } catch {}
        } catch (error) {
          failures.add(row);
          status.setAttribute('data-error', '');
          status.textContent = error.message;
        } finally {
          saving = false;
          if (remove) remove.disabled = false;
          if (editedDuringSave) schedule();
          else if (!failures.has(row)) settle();
          refreshAutosave();
        }
      }
      function schedule() {
        failures.delete(row);
        status.removeAttribute('data-error');
        status.textContent = '';
        pending.add(row);
        window.addEventListener('beforeunload', protectEdits);
        refreshAutosave();
        if (saving) { editedDuringSave = true; return; }
        clearTimeout(timer);
        timer = setTimeout(persist, 650);
      }
      row.oninput = event => {
        if (event.target.matches('[data-candidate-field]') && !event.isComposing) schedule();
      };
      row.oncompositionend = event => {
        if (event.target.matches('[data-candidate-field]')) schedule();
      };
      row.onfocusout = event => {
        if (event.target.matches('[data-candidate-field]') && pending.has(row) && !failures.has(row)) void persist();
      };
      if (remove) remove.onclick = guard(async () => {
        if (!window.confirm('Bewerbung aus dieser Übersicht entfernen?')) return;
        clearTimeout(timer);
        await salesApi(endpoint, { remove: true });
        failures.delete(row);
        settle();
        await recruitingDetail(id,title);
      });
    }
  }

  await guard(async()=>{
    if(page==='recruiting')return showRecruiting();
    if(page==='recruiting-config')return showRecruitingConfig();
    if(page==='employees')return showEmployees();
    if(page==='projects')return showProjects();
    return showSettings();
  })();
}
