const fs=require('node:fs/promises'),path=require('node:path');
const {inside,writeVerified,fail,hash}=require('./core');
const {cleanPath}=require('./onedrive');
const {advance}=require('./progress');
const {amazonBusiness}=require('./amazon-business');
function cloudWorker({store,worker,ms,amazon=amazonBusiness()}){
 const running=new Set();
 async function run(id,owner,c){
  if(running.has(id))return;running.add(id);
  let job=store.get(owner,id);if(job.paused&&!job.pauseRequested){job.pausedMs=(job.pausedMs||0)+Math.max(0,Date.now()-Date.parse(job.pauseStartedAt));job.paused=false;job.pauseStartedAt=null;store.save(job);}
  try{
   await require('./pause').checkpoint(job,store);advance(job,store,'download');
   job.state='running';job.progress='OneDrive-Dateien werden direkt auf dem Server geladen.';store.save(job);
   if(!ms.connected(owner,job.companyId))fail('Microsoft für OneDrive und E-Post verbinden.',409);
   cleanPath(job.sourceMonthPath,{empty:true});const month=job.month;if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))fail('Gültigen Prüfmonat wählen.',400);
   cleanPath(job.sourceBankName);
   if(! /\.pdf$/i.test(job.sourceBankName)||/_Astra(?:_|\.)/i.test(path.posix.basename(job.sourceBankName)))fail('Original-Bank-PDF wählen.',400);
   await fs.mkdir(c.root,{recursive:true,mode:0o700});
   const ownerRoot=path.join(c.root,String(owner));await fs.mkdir(ownerRoot,{recursive:true,mode:0o700});await inside(c.root,ownerRoot,'directory');
   const local={...c,root:ownerRoot,mailCollectionFolder:path.join(ownerRoot,'collection')};
   const folder=path.join(ownerRoot,'jobs',id,...month.split('-'));await fs.mkdir(folder,{recursive:true,mode:0o700});local.collectionFolder=path.join(folder,'_sources');await fs.mkdir(local.collectionFolder,{recursive:true,mode:0o700});await fs.mkdir(local.mailCollectionFolder,{recursive:true,mode:0o700});
   const entries=await ms.driveList(owner,job.companyId,job.sourceMonthPath);
   const bankPath=(job.sourceBankIsDrivePath||job.sourceBankName.includes('/'))?job.sourceBankName:job.sourceMonthPath+'/'+job.sourceBankName;
   const bankFolder=path.posix.dirname(bankPath)==='.'?'':path.posix.dirname(bankPath);
   const bankEntries=bankFolder===job.sourceMonthPath?entries:await ms.driveList(owner,job.companyId,bankFolder);
   const bank=bankEntries.find(d=>d.file&&d.name===path.posix.basename(bankPath));if(!bank)fail('Bank-PDF fehlt im gewählten OneDrive-Ordner.');
   const bankPaths=job.sourceBankNames||[bankPath],bankNames=new Set(bankPaths.map(p=>path.posix.basename(p)));const statementByPath=new Map();
   if(job.sourceBankNames?.length){job.bankStatements=bankPaths.map(sourcePath=>({id:hash(sourcePath).slice(0,16),sourcePath}));for(const st of job.bankStatements)statementByPath.set(st.sourcePath,st);}
   const markedBankPrefix=path.parse(bank.name).name+'_Astra';
   const supported=d=>d.file&&/\.(pdf|png|jpe?g)$/i.test(d.name)&&![...bankNames].some(n=>d.name.toLowerCase().startsWith(path.parse(n).name.toLowerCase()+'_astra'))&&!/ASTRA_Pruefbericht/i.test(d.name);
   const snapshots=[];let total=0,downloaded=0,downloadTotal=entries.filter(d=>supported(d)&&d.name!==bank.name).length+1;
   async function copy(entry,relative,destination){
    await require('./pause').checkpoint(job,store);
    if(/[\\/\x00-\x1f]/.test(entry.name)||entry.name==='.'||entry.name==='..')fail('Ungültiger OneDrive-Dateiname.');
    total+=entry.size;if(total>100*1024*1024)fail('OneDrive-Quellen über 100 MB. Monat/Sammelordner eingrenzen.');
    advance(job,store,'download',downloaded++,downloadTotal);
    const sourcePath=(relative?relative+'/':'')+entry.name;
    let {bytes,source}=await ms.driveDownload(owner,job.companyId,sourcePath);
    if(ms.bankSource){const st=statementByPath.get(sourcePath);if(st){const part={...job,bankSource:null};bytes=await ms.bankSource(part,sourcePath,bytes,source,require('./statements').proxyStore(job,st,store));st.bankSource=part.bankSource;}else if(entry===bank)bytes=await ms.bankSource(job,sourcePath,bytes,source,store);}
    const saved=await writeVerified(destination,entry.name,bytes);snapshots.push({...source,path:sourcePath,hash:hash(bytes),localPath:saved});return saved;
   }
   job.monthFolderPath=folder;
   if(job.bankStatements?.length){const originals=path.join(folder,'_banks');await fs.mkdir(originals,{recursive:true,mode:0o700});for(const st of job.bankStatements){cleanPath(st.sourcePath);const parent=path.posix.dirname(st.sourcePath)==='.'?'':path.posix.dirname(st.sourcePath),items=parent===job.sourceMonthPath?entries:await ms.driveList(owner,job.companyId,parent),entry=items.find(e=>e.file&&e.name===path.posix.basename(st.sourcePath));if(!entry)fail('Ein ausgewählter Kontoauszug fehlt.');const target=path.join(originals,st.id);await fs.mkdir(target,{recursive:true,mode:0o700});st.bankPdfPath=await copy(entry,parent,target);st.bankHash=hash(await fs.readFile(st.bankPdfPath));}await require('./statements').merge(job,folder);}else job.bankPdfPath=await copy(bank,bankFolder,folder);
   const checked=await worker.validate(local,job);job.bankHash=checked.bankHash;job.transactions=checked.transactions;job.controls=checked.controls||null;job.progress='OneDrive-Bankkonto und Auszugszeitraum geprüft.';store.save(job);
   async function copyReceipt(entry,relative,destination){try{await copy(entry,relative,destination);}catch(e){if(store.get(owner,id)?.cancelRequested)throw e;job.issues.push('OneDrive-Beleg '+entry.name+': '+(e.status?e.message:'Datei nicht lesbar. Manuell prüfen.'));}}
   const plan=[];let foldersRead=0;job.searchScope={lookbackMonths:1,driveRoot:c.cloud.rootPath,folders:[]};
   async function collect(relative,destination,known,depth=0){
    await require('./pause').checkpoint(job,store);
    if(++foldersRead>80)fail('Mehr als 80 Quellordner. Suche eingrenzen.');
    const scope={path:relative,kind:destination===folder?'selected':'previous',depth,status:'reading'};job.searchScope.folders.push(scope);store.save(job);let children;try{children=known||await ms.driveList(owner,job.companyId,relative);scope.status='searched';scope.files=children.filter(supported).length;}catch(e){scope.status=e.graphStatus===404?'missing':'error';store.save(job);throw e;}
    for(const entry of children){
     if(entry.folder&&entry.name.toLowerCase()==='nicht zugewiesene belege')continue;
     if(entry.folder&&depth>=8)fail('Belegsuche auf acht Ordnerebenen begrenzt. Suche eingrenzen.');
     if(entry.folder&&depth<8&&!/^_(?:ASTRA_Originale|Vorversionen)|^Backup/i.test(entry.name)){cleanPath(entry.name);await collect((relative?relative+'/':'')+entry.name,destination,null,depth+1);}
     else if(supported(entry)&&!bankNames.has(entry.name)&&!/^(?:Sparkasse_\d{2}[._]|GK_|Pruefprotokoll)/i.test(entry.name)){plan.push({entry,relative,destination});if(plan.length>500)fail('Mehr als 500 Belege. Suche eingrenzen.');}
    }
   }
   await collect(job.sourceMonthPath,folder,entries);
   if(c.cloud.monthBasePath){
    const date=new Date(month+'-01T12:00:00Z');
    for(let back=1;back<=1;back++){
     const d=new Date(date);d.setUTCMonth(d.getUTCMonth()-back);const relative=c.cloud.monthBasePath+'/'+d.getUTCFullYear()+'/'+String(d.getUTCMonth()+1).padStart(2,'0');
     if(relative===job.sourceMonthPath)continue;
     try{await collect(relative,local.collectionFolder);}catch(e){if(e.graphStatus===404){job.events.push({at:new Date().toISOString(),message:'Kein Belegordner für '+relative});}else throw e;}
    }
   }
   downloadTotal+=Math.max(0,plan.length-(downloadTotal-1));
   job.searchScope={...job.searchScope,foldersRead,plannedReceipts:plan.length};store.save(job);
   for(const item of plan)await copyReceipt(item.entry,item.relative,item.destination);
   if(c.cloud.collectionPath){cleanPath(c.cloud.collectionPath);const scope={path:c.cloud.collectionPath,kind:'collection',depth:0,status:'reading'};job.searchScope.folders.push(scope);try{const collected=await ms.driveList(owner,job.companyId,c.cloud.collectionPath);scope.status='searched';scope.files=collected.filter(supported).length;downloadTotal+=collected.filter(supported).length;for(const entry of collected.filter(supported))await copyReceipt(entry,c.cloud.collectionPath,local.collectionFolder);}catch(e){if(store.get(owner,id)?.cancelRequested)throw e;scope.status=e.graphStatus===404?'missing':'error';job.issues.push('OneDrive-Sammelordner: '+(e.status?e.message:'Quelle nicht vollständig lesbar.'));}}
   async function readImported(imported){
    try{const src=await inside(c.root,imported.path),bytes=await fs.readFile(src);if(hash(bytes)!==imported.hash)fail('Importdatei wurde verändert; erneuten Import prüfen.',409);return {src,bytes};}
    catch(e){if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')throw e;}
    // Older versions moved an attached import into a job but left its registry path unchanged.
    for(const previous of store.list(owner,job.companyId))for(const document of previous.documents||[]){
     if(document.hash!==imported.hash||!document.path)continue;
     let bytes;try{bytes=await fs.readFile(await inside(c.root,document.path));}catch{continue;}if(hash(bytes)!==imported.hash)continue;
     const importsFolder=path.join(ownerRoot,'imports');await fs.mkdir(importsFolder,{recursive:true,mode:0o700});const safeFolder=await inside(c.root,importsFolder,'directory');
     const src=await writeVerified(safeFolder,path.basename(imported.path||imported.originalName),bytes);store.putImport(owner,job.companyId,imported.hash,{...imported,path:src,recoveredAt:new Date().toISOString()});
     job.events.push({at:new Date().toISOString(),message:'Importbeleg aus vorhandener hashgeprüfter Kopie wiederhergestellt: '+imported.originalName});return {src,bytes};
    }
    fail('Importdatei fehlt und es ist keine hashgeprüfte Kopie verfügbar.',409);
   }
   for(const imported of store.imports(owner,job.companyId)){
    try{const {src,bytes}=await readImported(imported);await writeVerified(local.collectionFolder,path.basename(src),bytes);}
    catch(e){job.issues.push('Importbeleg '+(imported.originalName||imported.hash)+': '+(e.status?e.message:'Datei nicht lesbar. Die übrigen Belegquellen werden weiter geprüft.'));}
   }
   if(amazon&&job.companyId==='tc'){
    const checkpoint=()=>require('./pause').checkpoint(job,store);
    job.progress='Amazon Business: Rechnungen und Gutschriften werden gesucht.';
    store.save(job);
    try{
     const known=new Set(snapshots.map(source=>source.hash));
     let added=0;
     const result=await amazon(month,async(bytes,digest)=>{
      if(known.has(digest))return;
      await writeVerified(local.collectionFolder,'Amazon_'+digest+'.pdf',bytes);
      known.add(digest);
      added++;
     },checkpoint);
     job.events.push({at:new Date().toISOString(),message:'Amazon Business: '+added+' neue PDF-Belege aus '+result.orders+' Bestellungen für den Abgleich bereitgestellt.'});
     if(result.skipped)job.issues.push('Amazon Business: '+result.skipped+' Berichte oder Anhänge ohne abrufbare PDF. Später erneut prüfen.');
    }catch(error){
     await checkpoint();
     const status=Number.isInteger(error.httpStatus)?' (HTTP '+error.httpStatus+')':'';
     job.issues.push('Amazon Business: Abruf unvollständig'+status+'. Die übrigen Belegquellen werden weiter geprüft.');
    }
   }
   job.cloudSources=snapshots;job.execution='server';store.save(job);await worker.run(id,owner,local);
  }catch(e){job=store.get(owner,id);job.issues.push(e.status?e.message:'OneDrive-Verarbeitung fehlgeschlagen. Verbindung und Berechtigungen prüfen.');job.progress='Serverprüfung angehalten';store.save(job,job.cancelRequested?'cancelled':'waiting_for_user');}
  finally{running.delete(id);}
 }
 return {run,running};
}
module.exports={cloudWorker};
