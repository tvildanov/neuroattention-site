'use strict';
// Read-only projection of the existing private GNOSIS vault, never a second corpus.
const crypto = require('node:crypto');
const BASE = 'https://api.github.com/repos/tvildanov/monad';
const BRANCH = 'gnosis/knowledge-harness-v0.2-20261222';
const MANIFEST = 'docs/monada-core/gnosis/adapters/dom-platform-library.json';
const ID = /^kv_[a-z0-9_]{1,120}$/;
const SHA = /^[a-f0-9]{40}$/;
const MAX = 300;
const MAX_BYTES = 160000;
function owner(user, readonly) { return !readonly && user?.monad_human_id === 'nikita' && ['founder','superadmin'].includes(user.role); }
function validPath(p) { return typeof p === 'string' && /^docs\/monada-core\/vault\/(?:00_meta|10_world|20_methods|50_projects|60_system)\/[a-zA-Z0-9_\-/]+\.md$/.test(p) && !p.split('/').some(s=>s==='.'||s==='..'||!s); }
function gitHash(bytes) { return crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex'); }
function validateManifest(m) {
  if(m?.schema !== 1 || m?.audience !== 'nikita' || !Array.isArray(m.documents) || m.documents.length > MAX) throw Error('invalid_manifest');
  const ids=new Set(),paths=new Set();
  for(const d of m.documents) {
    if(!ID.test(d.id)||!validPath(d.path)||!SHA.test(d.sha)||typeof d.title!=='string'||d.title.length>240||typeof d.type!=='string'||typeof d.maturity!=='string'||!Array.isArray(d.links)||d.links.length>MAX||d.links.some(l=>!ID.test(l))||ids.has(d.id)||paths.has(d.path)) throw Error('invalid_document');
    ids.add(d.id);paths.add(d.path);
  }
  return m.documents.map(d=>({id:d.id,path:d.path,sha:d.sha,title:d.title,type:d.type,maturity:d.maturity,links:[...new Set(d.links.filter(l=>ids.has(l)&&l!==d.id))]}));
}
function decodeBlob(data, expected) {
  if(data?.encoding!=='base64'||typeof data.content!=='string'||data.content.length>MAX_BYTES*2) throw Error('invalid_blob');
  const bytes=Buffer.from(data.content,'base64');
  if(bytes.length>MAX_BYTES||gitHash(bytes)!==expected) throw Error('blob_integrity');
  return bytes.toString('utf8');
}
function createReader(fetcher=fetch, env=process.env) {
  async function gh(path) {
    // Deliberately do not use the media upload credential. A scoped read-only token is required.
    if(!env.GNOSIS_GITHUB_READ_TOKEN) throw Error('source_not_configured');
    const r=await fetcher(BASE+path,{headers:{Authorization:'Bearer '+env.GNOSIS_GITHUB_READ_TOKEN,Accept:'application/vnd.github+json','User-Agent':'DOM-GNOSIS-Library','X-GitHub-Api-Version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(12000)});
    if(!r.ok) throw Error('source_unavailable');
    return r.json();
  }
  // No document cache or persistence. Resolve branch once and pin manifest to that revision.
  async function index() {
    const ref=await gh('/git/ref/heads/'+BRANCH);
    const rev=ref?.object?.sha;if(!SHA.test(rev)) throw Error('invalid_revision');
    const m=await gh('/contents/'+MANIFEST+'?ref='+rev);
    if(!SHA.test(m?.sha))throw Error('invalid_manifest');
    const approved=validateManifest(JSON.parse(decodeBlob(m,m.sha)));
    // The branch can advance without a review of every approved blob. Do not
    // expose stale titles/edges in the index or count them as readable cards.
    const tree=await gh('/git/trees/'+rev+'?recursive=1');
    if(tree?.truncated!==false||!Array.isArray(tree.tree))throw Error('incomplete_revision_tree');
    const revisionBlobs=new Map(tree.tree.filter(e=>e?.type==='blob').map(e=>[e.path,e.sha]));
    const current=approved.filter(d=>revisionBlobs.get(d.path)===d.sha);
    const ids=new Set(current.map(d=>d.id));
    const documents=current.map(d=>({...d,links:d.links.filter(id=>ids.has(id))}));
    return {revision:rev,documents,withheldCount:approved.length-current.length};
  }
  async function note(id, revision) {
    const i=await index();
    if(i.revision!==revision) return {changed:true};
    const d=i.documents.find(n=>n.id===id);if(!d)return null;
    const file=await gh('/contents/'+d.path+'?ref='+i.revision);
    // If a note changes without reapproval, it must not be released.
    if(file?.sha!==d.sha)return {changed:true};
    return {revision:i.revision,document:d,markdown:decodeBlob(file,d.sha)};
  }
  return {index,note};
}
function install(app,{requireAuth,sql,reader=createReader(),env=process.env}) {
  function noStore(req,res,next){res.set('Cache-Control','private, no-store, max-age=0');res.set('Pragma','no-cache');res.set('Vary','Authorization');next();}
  function gate(fn) {return async(req,res)=>{
    res.set('Cache-Control','private, no-store, max-age=0');res.set('Pragma','no-cache');res.set('Vary','Authorization');
    try {
      const uid=req.user?.sub||req.user?.id;
      if(!uid||req.monadReadonly)return res.status(403).json({error:'forbidden'});
      const [u]=await sql`SELECT role,monad_human_id FROM users WHERE id=${uid} AND deleted_at IS NULL LIMIT 1`;
      if(!owner(u,req.monadReadonly))return res.status(403).json({error:'forbidden'});
      if(env.GNOSIS_LIBRARY_ENABLED!=='1')return res.status(503).json({error:'library_not_enabled'});
      return await fn(req,res);
    } catch {return res.status(503).json({error:'library_unavailable'});}
  };}
  app.get('/api/monad/gnosis/access',noStore,requireAuth,gate(async(req,res)=>res.json({ok:true})));
  app.get('/api/monad/gnosis/index',noStore,requireAuth,gate(async(req,res)=>res.json(await reader.index())));
  app.get('/api/monad/gnosis/note/:id',noStore,requireAuth,gate(async(req,res)=>{
    if(!ID.test(req.params.id)||!SHA.test(req.query.revision||''))return res.status(400).json({error:'invalid_request'});
    const n=await reader.note(req.params.id,req.query.revision);
    if(!n)return res.status(404).json({error:'not_found'});
    if(n.changed)return res.status(409).json({error:'revision_changed'});
    return res.json(n);
  }));
}
module.exports={install,owner,validPath,validateManifest,decodeBlob,gitHash,createReader};
