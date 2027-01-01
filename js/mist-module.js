// ═══════════════════════════════════════════════════════════════════════════
//  MIST MODULE v4 — Autumn Lead Edge Maze · Multi-User Real-Time
//  DART-Skyboard/Autumn  ·  Radical Deepscale LLC
//
//  SIGNAL FLOW
//  ───────────
//  SEND   → mist flows OUT from your node along your plasma spline connections
//  RECEIVE → mist arrives INWARD at the receiving node along those same splines
//  BYSTANDER → sees BOTH: outgoing at sender's node, incoming at reacting nodes
//  FEEDBACK  → sender sees all reacting nodes light up with incoming geometry
//
//  GEOMETRY
//  ─────────
//  _spawnOutgoing(slot, fromPos)  — particles travel FROM fromPos OUTWARD
//                                   riding each spline curve away from that node
//  _spawnIncoming(slot, toPos)    — particles converge TOWARD toPos
//                                   from spline endpoints or outer shell
//
//  EVENTS (ashtree/mist/{sid}.json — append array)
//  ─────────────────────────────────────────────────
//  { type:'solve',    uid, slot, ts, instanceId }
//  { type:'reaction', uid, slot, ts, replyTo, score, instanceId }
//
//  POLLING
//  ───────
//  SHA-diff cache — directory listed every 3s,
//  file content fetched ONLY when sha changes.
// ═══════════════════════════════════════════════════════════════════════════
(function() {
  'use strict';

  var MATCH_THRESHOLD  = 0.08;   // _sessionPatternScore min for reaction
  var POLL_MS          = 2000;   // 2s poll for snappier feel
  var STALE_MS         = 600000; // ignore events > 10min old
  var MAX_FILES        = 40;
  var REACT_COOLDOWN   = 4000;   // ms between reactions from same sender

  var MIST = {
    open:false, difficulty:1, mazes:[null,null,null], solvedCount:0,
    dragging:false, dragPos:null, dragPath:[], activeMaze:0,
    sphereTarget:null, sphereActual:null, sphereAnimId:null,
    viewMode:'2d', solveMode:'instant',
    seen:{},       // "uid:ts:type" → true
    lastReact:{}   // senderUid → ts (cooldown)
  };
  var DIFF = {1:{w:5,h:5},2:{w:9,h:9},3:{w:13,h:13}};
  var _iid = 'mi_'+Date.now()+'_'+Math.random().toString(36).slice(2,7);
  var _mySolves = [];   // [{uid,ts}] last 20 local solves
  var _shaCache = {};   // filename → sha
  var _pendingObs = []; // events buffered when node not yet in scene — retried each poll

  var SLOT = {
    0:{emotion:'inspired',  pulse:1.4,speed:1.25,boost:[.08,.06,.04],label:'★ STAR SOLVED', color:0xffdd00},
    1:{emotion:'empathetic',pulse:1.6,speed:1.1, boost:[.05,.10,.06],label:'♥ HEART SOLVED',color:0xff4488},
    2:{emotion:'spiritual', pulse:1.0,speed:0.8, boost:[.12,.08,.10],label:'◈ MIST SOLVED', color:0x00e5ff}
  };

  // ── Shared right-edge tab layout + overlay drag (MIST / SHARD / STAR / SYS)
  (function _autumnSideChrome(){
    function _isLandscapePack(){
      var land=false;
      try{ land=window.matchMedia('(orientation: landscape) and (max-height: 500px)').matches; }catch(e){}
      if(!land && window.innerWidth>window.innerHeight && window.innerHeight<=560) land=true;
      return land;
    }
    function _injectChromeCSS(){
      if(document.getElementById('aut-side-chrome-css')) return;
      var s=document.createElement('style');
      s.id='aut-side-chrome-css';
      s.textContent=[
        '.aut-drag-grip{height:10px;flex-shrink:0;cursor:grab;touch-action:none;display:flex;align-items:center;justify-content:center;',
          'background:transparent;position:relative;z-index:2;user-select:none}',
        '.aut-drag-grip::after{content:"";display:block;width:28px;height:3px;border-radius:2px;',
          'background:color-mix(in srgb, var(--cyan,#00e5ff) 38%, transparent)}',
        '.aut-drag-grip.dragging{cursor:grabbing}',
        '@media (orientation:landscape) and (max-height:500px){',
          '#mist-trigger{top:56px}',
          '#as-trigger{top:188px}',
          '#astar-trigger{top:130px}',
          '#sysbrd-trigger{top:248px}',
          '#adm-trigger{top:64px}',
          '#mist-overlay{top:48px}',
          '#as-overlay{top:180px}',
          '#astar-overlay{top:122px}',
          '#sysbrd-overlay{top:240px}',
          '#adm-overlay{top:56px}',
        '}'
      ].join('');
      (document.head||document.documentElement).appendChild(s);
    }
    window._autumnSideTabLayout=function(){
      _injectChromeCSS();
      var land=_isLandscapePack();
      var tabs={
        'mist-trigger':{p:148,l:56},
        'as-trigger':{p:280,l:188},
        'astar-trigger':{p:214,l:130},
        'sysbrd-trigger':{p:360,l:248},
        'adm-trigger':{p:180,l:64}
      };
      var ovs={
        'mist-overlay':{p:140,l:48},
        'as-overlay':{p:272,l:180},
        'astar-overlay':{p:206,l:122},
        'sysbrd-overlay':{p:352,l:240},
        'adm-overlay':{p:140,l:56}
      };
      Object.keys(tabs).forEach(function(id){
        var el=document.getElementById(id);
        if(el) el.style.top=(land?tabs[id].l:tabs[id].p)+'px';
      });
      Object.keys(ovs).forEach(function(id){
        var el=document.getElementById(id);
        if(!el) return;
        var saved=null;
        try{ saved=JSON.parse(localStorage.getItem('_aut_ovpos_'+id)||'null'); }catch(e){}
        if(saved && typeof saved.x==='number'){
          if(typeof el._autApplySavedPos==='function') el._autApplySavedPos();
          return;
        }
        el.style.top=(land?ovs[id].l:ovs[id].p)+'px';
      });
    };
    window._autumnBindOverlayDrag=function(overlayId, storageKey, handleSelector){
      _injectChromeCSS();
      var ov=document.getElementById(overlayId);
      if(!ov) return;
      ov._autDragKey=storageKey||('_aut_ovpos_'+overlayId);
      var grip=null;
      if(handleSelector) grip=ov.querySelector(handleSelector);
      if(!grip) grip=ov.querySelector('.adm-hdr, #sysbrd-hd, :scope > .aut-drag-grip');
      if(!grip){
        grip=document.createElement('div');
        grip.className='aut-drag-grip';
        grip.title='Drag';
        ov.insertBefore(grip, ov.firstChild);
      }
      if(ov._autDragBound){
        ov._autApplySavedPos&&ov._autApplySavedPos();
        return;
      }
      ov._autDragBound=true;
      function _place(el,x,y){
        var w=el.offsetWidth||280, h=el.offsetHeight||200;
        var leftG=8, rightG=8;
        var maxX=Math.max(leftG, window.innerWidth-w-rightG);
        var maxY=Math.max(8, window.innerHeight-Math.min(h, window.innerHeight-16)-8);
        x=Math.max(leftG, Math.min(x, maxX));
        y=Math.max(8, Math.min(y, maxY));
        el.style.left=x+'px';
        el.style.top=y+'px';
        el.style.right='auto';
        el.style.transform='none';
        return {x:x,y:y};
      }
      function applySaved(){
        var p=null;
        try{ p=JSON.parse(localStorage.getItem(ov._autDragKey)||'null'); }catch(e){}
        if(p && typeof p.x==='number' && typeof p.y==='number'){
          _place(ov, p.x, p.y);
          ov._autDragged=true;
        }
      }
      ov._autApplySavedPos=applySaved;
      var dragging=false, startX=0, startY=0, origX=0, origY=0;
      function down(e){
        if(e.button!=null && e.button!==0) return;
        if(e.target && e.target.closest && e.target.closest('button, input, a, textarea, select, label')) return;
        e.preventDefault();
        e.stopPropagation();
        var pt=e.touches?e.touches[0]:e;
        dragging=true;
        grip.classList.add('dragging');
        var r=ov.getBoundingClientRect();
        origX=r.left; origY=r.top;
        startX=pt.clientX; startY=pt.clientY;
        _place(ov, origX, origY);
        if(e.pointerId!=null && grip.setPointerCapture){
          try{ grip.setPointerCapture(e.pointerId); }catch(err){}
        }
      }
      function move(e){
        if(!dragging) return;
        e.preventDefault();
        var pt=e.touches?e.touches[0]:e;
        _place(ov, origX+(pt.clientX-startX), origY+(pt.clientY-startY));
      }
      function up(e){
        if(!dragging) return;
        dragging=false;
        grip.classList.remove('dragging');
        var r=ov.getBoundingClientRect();
        var pos=_place(ov, r.left, r.top);
        try{ localStorage.setItem(ov._autDragKey, JSON.stringify(pos)); }catch(err){}
        ov._autDragged=true;
      }
      grip.addEventListener('pointerdown', down);
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
      applySaved();
    };
    function _bindLayoutListeners(){
      if(window._autumnSideTabLayoutBound) return;
      window._autumnSideTabLayoutBound=true;
      function go(){ if(typeof window._autumnSideTabLayout==='function') window._autumnSideTabLayout(); }
      window.addEventListener('resize', go);
      window.addEventListener('orientationchange', go);
      if(window.screen && screen.orientation && screen.orientation.addEventListener){
        try{ screen.orientation.addEventListener('change', go); }catch(e){}
      }
      if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', go);
      else setTimeout(go, 0);
    }
    _bindLayoutListeners();
  })();



  // ── helpers ───────────────────────────────────────────────────────────────
  function _sid(){ return (typeof _aut_sid!=='undefined')?_aut_sid:(typeof _aut_uid!=='undefined')?_aut_uid:'local'; }
  function _pat(){ return (typeof getLeatrAshPAT==='function')?getLeatrAshPAT():''; }
  function _score(a,b){
    if(typeof _sessionPatternScore==='function') return _sessionPatternScore(a,b);
    var h=0;for(var i=0;i<a.length;i++)h=(h*31+a.charCodeAt(i))&0x7fffffff;
    var h2=0;for(var j=0;j<b.length;j++)h2=(h2*31+b.charCodeAt(j))&0x7fffffff;
    return Math.max(0,1-Math.abs(h/0x7fffffff-h2/0x7fffffff)*2.5);
  }
  function _nodePos(uid){
    // First try live animated position from session group
    if(typeof _ashNodes!=='undefined'&&_ashNodes._sessionGroups){
      var g=_ashNodes._sessionGroups[uid];
      if(g&&g.group) return g.group.position.clone();
    }
    // Fallback: deterministic position from uid hash (matches where node WILL appear)
    if(typeof _nodeBasePos==='function' && typeof THREE!=='undefined'){
      var bp=_nodeBasePos(uid);
      return new THREE.Vector3(bp.x,bp.y,bp.z);
    }
    return null;
  }
  // Returns spline curves for a given endpoint uid. Each entry: {curve, fromLocal}
  // fromLocal=true means curve goes local→uid (use t=0..1 for outgoing, t=1..0 for incoming)
  // Returns spline entries for a given sender uid.
  // Each entry includes senderT: the t value (0 or 1) where the sender sits on the curve.
  // Travel direction for outgoing: senderT → (1-senderT)
  // Travel direction for incoming: (1-senderT) → senderT
  function _splinesFor(uid){
    var out=[];
    if(typeof _ashNodes==='undefined'||!_ashNodes._splines) return out;
    var sp=_ashNodes._splines;
    // local:uid — uid is at t=1, local orb at t=0
    if(sp['local:'+uid]) out.push({curve:sp['local:'+uid].curve, senderT:1, sp:sp['local:'+uid]});
    // Remote-to-remote splines
    Object.keys(sp).forEach(function(k){
      if(k==='local:'+uid) return;
      var parts=k.split(':');
      if(parts[0]===uid) out.push({curve:sp[k].curve, senderT:0, sp:sp[k]}); // uid at t=0
      else if(parts[1]===uid) out.push({curve:sp[k].curve, senderT:1, sp:sp[k]}); // uid at t=1
    });
    return out;
  }
  // Returns all local:* splines (for local orb sends)
  function _localSplines(){
    var out=[];
    if(typeof _ashNodes==='undefined'||!_ashNodes._splines) return out;
    Object.keys(_ashNodes._splines).forEach(function(k){
      if(k.indexOf('local:')===0) out.push({curve:_ashNodes._splines[k].curve, senderT:0, sp:_ashNodes._splines[k]});
    });
    return out;
  }
  function _brpnScene(){
    if(typeof window!=='undefined'&&window._brpnScene) return window._brpnScene;
    if(typeof scene!=='undefined'&&scene) return scene;
    return null;
  }
  function _uidMatch(a,b){
    if(!a||!b) return false;
    a=String(a); b=String(b);
    return a===b || a.indexOf(b)===0 || b.indexOf(a)===0;
  }
  function _inTargets(uid, toUids){
    if(!toUids||!toUids.length) return true;
    for(var i=0;i<toUids.length;i++) if(_uidMatch(uid,toUids[i])) return true;
    return false;
  }
  function _connectedUids(){
    var out=[], seen={};
    function add(u){
      if(!u||u==='local'||seen[u]) return;
      if(_uidMatch(u,_sid())) return;
      seen[u]=true; out.push(u);
    }
    if(typeof _ashNodes!=='undefined'){
      if(_ashNodes._uids) _ashNodes._uids.forEach(add);
      if(_ashNodes._sessionGroups) Object.keys(_ashNodes._sessionGroups).forEach(add);
    }
    return out;
  }
  function _splinesToward(nodeUid, toUids){
    var splines = nodeUid ? _splinesFor(nodeUid) : _localSplines();
    if(!toUids||!toUids.length) return splines;
    var filtered=[];
    if(typeof _ashNodes==='undefined'||!_ashNodes._splines) return splines;
    Object.keys(_ashNodes._splines).forEach(function(k){
      var parts=k.split(':');
      if(parts.length<2) return;
      var a=parts[0], b=parts[1];
      var fromLocal=!nodeUid;
      var involves = fromLocal ? (a==='local') : (a===nodeUid||b===nodeUid);
      if(!involves) return;
      var other = fromLocal ? b : (a===nodeUid?b:a);
      if(other==='local') return;
      if(!_inTargets(other, toUids)) return;
      var senderT = fromLocal ? 0 : (a===nodeUid?0:1);
      filtered.push({curve:_ashNodes._splines[k].curve, senderT:senderT, sp:_ashNodes._splines[k], other:other});
    });
    return filtered;
  }
  function _fallbackCurves(fromPos, toUids){
    var targets=[], ids;
    if(toUids&&toUids.length){
      toUids.forEach(function(u){ var p=_nodePos(u); if(p) targets.push(p); });
    }
    if(!targets.length && typeof _ashNodes!=='undefined'&&_ashNodes._sessionGroups){
      ids=_connectedUids();
      ids.forEach(function(u){ var p=_nodePos(u); if(p) targets.push(p); });
    }
    if(!targets.length){ targets.push(new THREE.Vector3(2.5,1.2,-1.5)); targets.push(new THREE.Vector3(-2,1.8,1.2)); }
    var out=[];
    targets.forEach(function(tp){
      var mid=fromPos.clone().add(tp).multiplyScalar(.5)
        .add(new THREE.Vector3((Math.random()-.5)*.8,1+Math.random()*.6,(Math.random()-.5)*.8));
      out.push({curve:new THREE.CatmullRomCurve3([fromPos.clone(),mid,tp.clone()]),senderT:0,sp:null});
    });
    return out;
  }
  function _brpn(prof){
    if(typeof pulseShells==='function'){pulseShells(prof.pulse);setTimeout(function(){if(typeof pulseShells==='function')pulseShells(prof.pulse*.5);},230);}
    if(typeof applyOrbEmotion==='function') applyOrbEmotion(prof.emotion);
    window._acShellBoost=window._acShellBoost||[0,0,0];
    window._acShellBoost[0]=Math.min(.22,(window._acShellBoost[0]||0)+prof.boost[0]);
    window._acShellBoost[1]=Math.min(.18,(window._acShellBoost[1]||0)+prof.boost[1]);
    window._acShellBoost[2]=Math.min(.16,(window._acShellBoost[2]||0)+prof.boost[2]);
    window._orbEmoSpeedMult=prof.speed;
    setTimeout(function(){window._orbEmoSpeedMult=Math.max(window._orbEmoSpeedMult*.85,1.0);},1800);
    if(typeof mazeOrbState!=='undefined'){
      mazeOrbState.solveActive=true;mazeOrbState.solveStep=0;
      if(mazeOrbState.pathMeshes)mazeOrbState.pathMeshes.forEach(function(m){if(m&&m.material)m.material.opacity=0;});
    }
  }
  function _log(msg){
    if(window.S&&window.S.journal)
      window.S.journal.push({ts:new Date().toISOString(),_internal:true,_thought:msg});
  }
  // Mist write — routes through GAS proxy so all users can write without a PAT.
  // PAT path kept as fallback for IDE/admin sessions.
  var _writeInFlight = false;
  // Ash-declared event shape check (leatr-ash AshEvents); returns the record unchanged, never throws.
  function _ae(k,o){ try{ return (window.AshEvents&&window.AshEvents.check)?window.AshEvents.check(k,o):o; }catch(e){ return o; } }
  function _write(data){
    if(_writeInFlight) return;
    var uid=_sid();
    _writeInFlight=true;
    var gasUrl=(typeof AUTUMN_GAS_URL!=='undefined'&&AUTUMN_GAS_URL&&!AUTUMN_GAS_URL.includes('YOUR_DEPLOYED'))?AUTUMN_GAS_URL:null;
    var pat=(typeof getLeatrAshPAT==='function')?getLeatrAshPAT():null;

    if(gasUrl){
      // Primary: GAS proxy — works for all visitors, no client PAT needed
      fetch(gasUrl,{
        method:'POST',
        headers:{'Content-Type':'text/plain'},
        body:JSON.stringify({action:'mistwrite',uid:uid,payload:data}),
        signal:AbortSignal.timeout(12000)
      })
      .then(function(r){ _writeInFlight=false; _ss(r&&r.ok?'●':'✗'); })
      .catch(function(e){ _writeInFlight=false; console.warn('MIST write error:',e); });
    } else if(pat){
      // Fallback: direct GitHub API for IDE/admin with PAT
      var mistPath='ashtree/mist/'+uid+'.json';
      var apiUrl='https://api.github.com/repos/DART-Skyboard/leatr-ash/contents/'+mistPath;
      var hdrs={'Authorization':'token '+pat,'Content-Type':'application/json','Accept':'application/vnd.github.v3+json'};
      fetch(apiUrl,{headers:hdrs,signal:AbortSignal.timeout(6000)})
        .then(function(r){ return r.ok?r.json():null; })
        .then(function(existing){
          var sha='', arr=[];
          if(existing&&existing.sha){ sha=existing.sha; try{ arr=JSON.parse(atob(existing.content.replace(/\n/g,'')))||[]; }catch(e){} }
          if(!Array.isArray(arr)) arr=[];
          arr.push(data); arr=arr.slice(-200);
          var body={message:'mist:'+uid.slice(0,10),content:btoa(unescape(encodeURIComponent(JSON.stringify(arr,null,2))))};
          if(sha) body.sha=sha;
          return fetch(apiUrl,{method:'PUT',headers:hdrs,body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
        })
        .then(function(r){ _writeInFlight=false; _ss(r&&r.ok?'●':'✗'); })
        .catch(function(e){ _writeInFlight=false; console.warn('MIST write error:',e); });
    } else {
      _writeInFlight=false;
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  SIGNAL PHASES
  // ══════════════════════════════════════════════════════════════════════════

  // ── PHASE 1: You solved — send out ────────────────────────────────────────
  function _phaseSend(slot){
    var prof=SLOT[slot];
    _brpn(prof);
    var toUids = window._mistTargetUids || null;
    if(toUids && !toUids.length) toUids = null;
    // Mist flows OUT from your orb along plasma curves to chosen orbs (or everyone connected)
    _spawnOutgoing(slot, new THREE.Vector3(0,0,0), null, toUids);
    var uid=_sid(), ts=Date.now();
    _mySolves.push({uid:uid,ts:ts});
    if(_mySolves.length>20)_mySolves.shift();
    _write(_ae('solve',{type:'solve',uid:uid,slot:slot,ts:ts,instanceId:_iid,label:prof.label,emotion:prof.emotion,toUids:toUids||undefined}));
    _bcPost({type:'solve',uid:uid,slot:slot,ts:ts,toUids:toUids||undefined});
    // ── Global cross-browser propagation ─────────────────────────────────────
    // Store solve in _ashNodes._lastMistSolve — the heartbeat in _pollAshNodes
    // carries this field for 30s so every poll cycle from every browser picks it up.
    // Same pipeline as nodes and splines — no separate infrastructure needed.
    if(typeof _ashNodes !== 'undefined') {
      _ashNodes._lastMistSolve = { slot: slot, ts: ts, toUids: toUids||undefined };
    }
    // Trigger immediate poll so this session's heartbeat writes to GitHub right away
    if(typeof _pollAshNodes === 'function') {
      _pollAshNodes();
    }
    _log('MIST SEND — slot '+slot+' ('+prof.label+'). Signal out over network.');
  }

  // ── PHASE 2A: Incoming solve received — pattern check → react ─────────────
  // Called on any session that receives a solve event from another session.
  // senderUid = the session that sent the mist.
  function _phaseReceive(ev){
    var now=Date.now();
    var myUid=_sid();
    // Same user (other tab): _aut_sid starts with _aut_uid, so sender sid starts with my user uid
    // Always react to any non-own-instance event — pattern matching is visual only
    var sc=1.0;
    if(ev.toUids && ev.toUids.length && !_inTargets(_sid(), ev.toUids)) return;
    if(MIST.lastReact[ev.uid]&&(now-MIST.lastReact[ev.uid])<REACT_COOLDOWN) return;
    MIST.lastReact[ev.uid]=now;

    // Pattern matched — mist arrives INWARD at my orb
    console.log('[MIST] _phaseReceive fired. slot:',ev.slot,'from:',ev.uid.slice(0,20));
    // Ensure the sender's node appears in world scene quickly
    if(typeof _pollAshNodes==='function' && !_nodePos(ev.uid)) _pollAshNodes();
    _brpn(SLOT[ev.slot]);
    _spawnIncoming(ev.slot, new THREE.Vector3(0,0,0), ev.uid);
    _ss('←');
    // Write reaction so others (especially sender) see it
    _write(_ae('reaction',{type:'reaction',uid:myUid,slot:ev.slot,ts:now,replyTo:ev.uid,score:sc,instanceId:_iid}));
    _bcPost({type:'reaction',uid:myUid,slot:ev.slot,ts:now,replyTo:ev.uid,score:sc});
    _log('MIST RECEIVE — incoming from '+ev.uid.slice(0,14)+'. Mist arriving at node.');
  }

  // ── PHASE 2B: Bystander/Sender sees a remote node's activity ──────────────
  // Shows remote send (outgoing at their node) or remote reaction (incoming at their node).
  function _phaseObserve(ev){
    var pos=_nodePos(ev.uid);
    if(!pos){
      // Node not in scene yet — trigger immediate session refresh then buffer
      if(typeof _pollAshNodes==='function'){
        _pollAshNodes(); // force refresh to add this node to world
      }
      _pendingObs.push(ev);
      return;
    }
    _doObserve(ev,pos);
  }
  function _doObserve(ev,pos){
    // Both sends and reactions show as outgoing bursts from that node's position.
    // The local receiver's own session shows INCOMING to its orb (see _phaseReceive).
    _spawnOutgoing(ev.slot, pos, ev.uid, ev.toUids);
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  GEOMETRY
  // ══════════════════════════════════════════════════════════════════════════
  var _geom=[];

  // OUTGOING — particles leave fromPos and travel OUTWARD along spline curves
  // nodeUid: if set, find splines connected to that node; if null, use all local:* splines
  // OUTGOING: particles leave fromPos and travel along spline curves away from it.
  // nodeUid=null → local orb firing (senderT=0 on local:* splines, travel 0→1)
  // nodeUid=set  → remote node firing (senderT from _splinesFor, travel senderT→1-senderT)
  function _spawnOutgoing(slot, fromPos, nodeUid, toUids, colorHex){
    var sc=_brpnScene();
    if(typeof THREE==='undefined'||!sc) return false;
    var col=new THREE.Color(colorHex!=null?_parseStarColor(colorHex):SLOT[slot].color);
    var splines=_splinesToward(nodeUid, toUids);
    // Fallback when no splines found — build curves from fromPos to chosen (or all) nodes
    if(!splines.length){
      splines=_fallbackCurves(fromPos, toUids);
      if(nodeUid && (!toUids||!toUids.length)) splines.push({curve:new THREE.CatmullRomCurve3([fromPos.clone(),new THREE.Vector3(0,0.8,0),new THREE.Vector3(0,0,0)]),senderT:0,sp:null});
    }
    var grp=new THREE.Group();grp._mAge=0;grp._mMax=200;grp._mSlot=slot;grp._mObjs=[];grp._mDir='out';
    var perSpline=slot===0?5:slot===1?4:6;
    splines.forEach(function(entry){
      for(var i=0;i<perSpline;i++){
        var curve=entry.curve;
        var sT=entry.senderT||0;
        var dir=(sT===0)?1:-1; // travel direction: +1 means t increases, -1 means t decreases
        // Stagger start near senderT
        var startT=sT+(dir*i/perSpline*0.12);
        startT=Math.max(0,Math.min(1,startT));
        var geo=_mistGeo(slot,col,0.85);
        var mesh=new THREE.Mesh(geo,_mistMat(col,slot===0?.9:slot===1?.85:.7));
        mesh.position.copy(curve.getPoint(startT));
        mesh._mc=curve;mesh._mt=startT;
        mesh._mspd=(0.005+Math.random()*.004)*(slot===1?1.15:1);
        mesh._mDir=dir; // +1 outward, -1 outward (when senderT=1)
        mesh._mSenderT=sT;
        mesh._mr=new THREE.Vector3(Math.random()*.05,Math.random()*.04,Math.random()*.03);
        grp._mObjs.push(mesh);grp.add(mesh);
      }
    });
    // Faint arc lines showing the routes
    splines.slice(0,6).forEach(function(entry){
      var lGeo=new THREE.BufferGeometry().setFromPoints(entry.curve.getPoints(36));
      var lMat=new THREE.LineBasicMaterial({color:col,transparent:true,opacity:.18});
      grp.add(new THREE.Line(lGeo,lMat));
    });
    sc.add(grp);_geom.push(grp);
    return true;
  }

  // INCOMING — particles converge TOWARD toPos along splines (reverse travel)
  // senderUid: if set, prefer splines connected to that sender; else use local splines
  function _spawnIncoming(slot, toPos, senderUid){
    var sc=_brpnScene();
    if(typeof THREE==='undefined'||!sc) return;
    var col=new THREE.Color(SLOT[slot].color);
    var splines=senderUid ? _splinesFor(senderUid) : [];
    if(!splines.length){
      // Use all local:* splines in reverse, or fallback outer points
      if(typeof _ashNodes!=='undefined'&&_ashNodes._splines){
        Object.keys(_ashNodes._splines).forEach(function(k){
          if(k.indexOf('local:')===0) splines.push({curve:_ashNodes._splines[k].curve,fromLocal:true,sp:_ashNodes._splines[k]});
        });
      }
    }
    if(!splines.length){
      // Hard fallback: converge from random outer positions
      var pts=[new THREE.Vector3(2.5,1.2,-1.5),new THREE.Vector3(-2,1.8,1.2),new THREE.Vector3(1,-2.5,1)];
      pts.forEach(function(op){
        var mid=op.clone().add(toPos).multiplyScalar(.5).add(new THREE.Vector3((Math.random()-.5)*.6,(Math.random()-.5)*.6,0));
        splines.push({curve:new THREE.CatmullRomCurve3([op.clone(),mid,toPos.clone()]),fromLocal:true,sp:null});
      });
    }
    var grp=new THREE.Group();grp._mAge=0;grp._mMax=200;grp._mSlot=slot;grp._mObjs=[];grp._mDir='in';grp._mTarget=toPos.clone();
    var perSpline=slot===0?5:slot===1?4:6;
    splines.forEach(function(sp){
      for(var i=0;i<perSpline;i++){
        // Travel REVERSE: start near t=1 (remote end), move toward t=0 (local end / toPos)
        // Incoming: start at the FAR end (opposite of target) and travel toward target
        // senderT tells us which end to start from (it's the end away from target)
        var sT=sp.senderT!=null?sp.senderT:1;
        var dir=(sT===1)?-1:1; // travel toward 1-sT (the target end)
        var startT=sT+(dir*i/perSpline*-0.12); // stagger near far end
        startT=Math.max(0,Math.min(1,startT));
        var geo=_mistGeo(slot,col,0.78);
        var mesh=new THREE.Mesh(geo,_mistMat(col,slot===0?.85:slot===1?.8:.65));
        var pt=sp.curve.getPoint(startT);
        mesh.position.copy(pt);
        mesh._mc=sp.curve;mesh._mt=startT;mesh._mspd=(0.005+Math.random()*.004);
        mesh._mDir=dir; // travel direction toward target
        mesh._mSenderT=sT;
        mesh._mr=new THREE.Vector3(Math.random()*.05,Math.random()*.04,Math.random()*.03);
        grp._mObjs.push(mesh);grp.add(mesh);
      }
    });
    // Arrival burst: small ring at toPos
    var ringGeo=new THREE.TorusGeometry(0.12,0.014,4,16);
    var ringMat=new THREE.MeshBasicMaterial({color:col,transparent:true,opacity:.7,wireframe:true});
    var ring=new THREE.Mesh(ringGeo,ringMat);ring.position.copy(toPos);
    ring.rotation.set(Math.random()*Math.PI,Math.random()*Math.PI,0);
    ring._expandSpd=0.006;ring._isRing=true;grp.add(ring);
    sc.add(grp);_geom.push(grp);
  }

  function _mistGeo(slot,col,s){
    if(slot===0) return new THREE.OctahedronGeometry((0.07+Math.random()*.08)*s,0);
    if(slot===1) return new THREE.SphereGeometry((0.045+Math.random()*.03)*s,5,5);
    return new THREE.TetrahedronGeometry((0.06+Math.random()*.07)*s,0);
  }
  function _mistMat(col,opacity){
    return new THREE.MeshBasicMaterial({color:col,wireframe:true,transparent:true,opacity:opacity});
  }

  // ── Animation tick ─────────────────────────────────────────────────────────
  (function _tick(){
    requestAnimationFrame(_tick);
    if(!_geom.length) return;
    var rem=[];
    _geom.forEach(function(g){
      g._mAge++;
      var fade=1-g._mAge/g._mMax;
      if(fade<=0){rem.push(g);return;}
      g._mObjs.forEach(function(obj){
        if(obj._isRing){
          // Arrival ring expands at toPos
          obj.scale.multiplyScalar(1+obj._expandSpd);
          obj.material.opacity=.7*fade*Math.min(1,g._mAge/8);
          return;
        }
        if(obj._mc){
          var dir=obj._mDir||1; // +1 or -1
          obj._mt+=dir*obj._mspd;
          // Wrap for continuous mist; Ash Star / targeted packets stop at the far orb
          if(g._mNoLoop){
            if(obj._mt>1) obj._mt=1;
            if(obj._mt<0) obj._mt=0;
          } else {
            if(obj._mt>1) obj._mt=(obj._mSenderT||0)+Math.random()*.08;
            if(obj._mt<0) obj._mt=(obj._mSenderT||1)-Math.random()*.08;
          }
          var t=Math.max(0,Math.min(1,obj._mt));
          var pt=obj._mc.getPoint(t);
          obj.position.copy(pt);
          if(g._mSlot===2) obj.position.x+=Math.sin(g._mAge*.05+t*4)*.06;
        }
        obj.rotation.x+=obj._mr.x;obj.rotation.y+=obj._mr.y;obj.rotation.z+=obj._mr.z;
        // Fade: brightest at the leading edge (far from sender), transparent near sender
        var sT=obj._mSenderT||0;
        var tFade=Math.abs(obj._mt - sT);
        obj.material.opacity=Math.max(0,.9*fade*Math.pow(tFade+.08,0.35));
      });
    });
    rem.forEach(function(g){
      try{var sc=_brpnScene(); if(sc&&sc.remove) sc.remove(g);}catch(e){}
      try{if(g._mObjs)g._mObjs.forEach(function(o){try{if(o.geometry)o.geometry.dispose();if(o.material)o.material.dispose();}catch(e){}});}catch(e){}
      var idx=_geom.indexOf(g);if(idx>=0)_geom.splice(idx,1);
    });
  })();

  // ══════════════════════════════════════════════════════════════════════════
  //  POLL — SHA-diff, 3s
  // ══════════════════════════════════════════════════════════════════════════
  function _poll(){
    if(MIST.open)_mistPresence();
    // Retry buffered events whose node positions are now known
    if(_pendingObs.length){
      var stillPending=[];
      _pendingObs.forEach(function(ev){
        var pos=_nodePos(ev.uid);
        if(pos){
          _doObserve(ev,pos);
        } else {
          ev._retries=(ev._retries||0)+1;
          if(ev._retries<10) stillPending.push(ev); // drop after 10 retries (~30s)
        }
      });
      _pendingObs=stillPending;
    }

    var gasUrl=(typeof AUTUMN_GAS_URL!=='undefined'&&AUTUMN_GAS_URL&&!AUTUMN_GAS_URL.includes('YOUR_DEPLOYED'))?AUTUMN_GAS_URL:null;
    var pat=_pat();

    function _processEvents(evts){
      if(!Array.isArray(evts)||!evts.length)return;
      var myUid=_sid();
      evts.forEach(function(ev){
        if(!ev||!ev.ts||!ev.uid)return;
        if(ev.instanceId&&ev.instanceId===_iid)return;
        if(Date.now()-ev.ts>STALE_MS)return;
        var key=ev.uid+':'+ev.ts+':'+(ev.type||'solve');
        if(MIST.seen[key])return;
        MIST.seen[key]=true;
        console.log('[MIST] poll event:',ev.type||'(no type)','uid:',ev.uid.slice(0,16),'slot:',ev.slot);
        var slot=(ev.slot!=null)?ev.slot:0;
        if(ev.type==='ashstar'){
          _receiveAshStar(ev);
          return;
        }
        if(ev.type==='reaction'&&ev.replyTo){
          var isMyFeedback=_mySolves.some(function(s){return s.uid===ev.replyTo&&(ev.ts-s.ts)<STALE_MS;});
          _phaseObserve(ev);
          if(isMyFeedback){
            _log('MIST FEEDBACK \u2190 '+ev.uid.slice(0,14)+' reacted to your slot-'+slot+' solve (score:'+((ev.score||0).toFixed(2))+').');
          }
        } else {
          _phaseObserve(ev);
          if(ev.uid!==myUid) _phaseReceive(ev);
        }
      });
    }

    if(gasUrl){
      // Primary: GAS proxy — works for all visitors, no client PAT needed
      fetch(gasUrl+'?action=mistevents',{signal:AbortSignal.timeout(8000)})
        .then(function(r){return r.ok?r.json():null;})
        .then(function(d){if(d&&Array.isArray(d.events)) _processEvents(d.events);})
        .catch(function(){});
    } else if(pat){
      // Fallback: direct GitHub API for IDE/admin with PAT
      fetch('https://api.github.com/repos/DART-Skyboard/leatr-ash/contents/ashtree/mist',{
        headers:{'Authorization':'token '+pat,'Accept':'application/vnd.github.v3+json','Cache-Control':'no-cache'},
        signal:AbortSignal.timeout(5000)
      }).then(function(r){return r.ok?r.json():null;})
      .then(function(files){
        if(!Array.isArray(files))return;
        files.filter(function(f){return f.name.endsWith('.json');})
             .slice(0,MAX_FILES)
             .forEach(function(f){
          if(_shaCache[f.name]===f.sha) return;
          _shaCache[f.name]=f.sha;
          fetch(f.download_url+'?_='+Date.now(),{signal:AbortSignal.timeout(4000)})
            .then(function(r){return r.ok?r.json():null;})
            .then(function(d){
              var evts=Array.isArray(d)?d:(d&&d.ts&&d.uid)?[d]:null;
              _processEvents(evts||[]);
            }).catch(function(){});
        });
      }).catch(function(){});
    }
  }

  // ── BroadcastChannel — same-origin tabs ────────────────────────────────────
  var _bc=null;
  try{
    _bc=new BroadcastChannel('autumn_mist');
    _bc.onmessage=function(e){
      if(!e.data)return;
      var d=e.data;
      var key=(d.uid||'?')+':'+(d.ts||0)+':'+(d.type||'solve');
      if(MIST.seen[key])return;
      MIST.seen[key]=true;
      var slot=(d.slot!=null)?d.slot:0;
      if(d.type==='ashstar'){
        _receiveAshStar(d);
      } else if(d.type==='reaction'&&d.replyTo){
        _phaseObserve(d);
      } else if(d.type==='solve'&&d.uid!==_sid()){
        _phaseObserve(d);
        _phaseReceive(d);
      }
    };
  }catch(e){_bc=null;}

  function _bcPost(data){if(!_bc)return;try{_bc.postMessage(data);}catch(e){}}

  // External hook
  window._buoyancyMistPulse=function(detail){
    if(!detail||typeof detail.slot!=='number') return;
    var ev={uid:detail.uid||_sid(),slot:detail.slot,ts:detail.ts||Date.now(),type:'solve',toUids:detail.toUids||undefined};
    _phaseObserve(ev);
    _phaseReceive(ev);
  };

  // ══════════════════════════════════════════════════════════════════════════
  //  MAZE ENGINE (Lead Edge)
  // ══════════════════════════════════════════════════════════════════════════
  function generateMaze(w,h){
    var grid=[];
    for(var y=0;y<h;y++){grid[y]=[];for(var x=0;x<w;x++)grid[y][x]={n:1,s:1,e:1,w:1,v:false};}
    function carve(x,y){
      grid[y][x].v=true;
      var d=[['n',0,-1],['s',0,1],['e',1,0],['w',-1,0]];
      d.sort(function(){return Math.random()-.5;});
      d.forEach(function(dd){
        var nx=x+dd[1],ny=y+dd[2];
        if(nx>=0&&nx<w&&ny>=0&&ny<h&&!grid[ny][nx].v){
          grid[y][x][dd[0]]=0;grid[ny][nx][{n:'s',s:'n',e:'w',w:'e'}[dd[0]]]=0;carve(nx,ny);
        }
      });
    }
    carve(0,0);
    function ps(){return['n','s','e','w'][Math.floor(Math.random()*4)];}
    function pp(s){return(s==='n'||s==='s')?Math.floor(Math.random()*w):Math.floor(Math.random()*h);}
    function cs(s,p){if(s==='n')return{x:p,y:0};if(s==='s')return{x:p,y:h-1};if(s==='w')return{x:0,y:p};return{x:w-1,y:p};}
    var es,ep,xs,xp,att=0,ok=false,entry,exit;
    while(!ok&&att<500){
      att++;es=ps();ep=pp(es);xs=ps();xp=pp(xs);
      if(es===xs&&Math.abs(ep-xp)<2)continue;
      entry=cs(es,ep);exit=cs(xs,xp);
      var los=function(a,b){
        if(a.x===b.x){var y1=Math.min(a.y,b.y),y2=Math.max(a.y,b.y);for(var ty=y1;ty<y2;ty++)if(grid[ty][a.x].s)return false;return true;}
        if(a.y===b.y){var x1=Math.min(a.x,b.x),x2=Math.max(a.x,b.x);for(var tx=x1;tx<x2;tx++)if(grid[a.y][tx].e)return false;return true;}
        return false;
      };
      if(los(entry,exit))continue;
      var sol=solveMaze({grid:grid,w:w,h:h,entry:entry,exit:exit});
      if(!sol||sol.length<(w+h)/1.4)continue;
      ok=true;
    }
    grid[entry.y][entry.x][es]=0;grid[exit.y][exit.x][xs]=0;
    return{grid:grid,w:w,h:h,entry:entry,exit:exit,entrySide:es,exitSide:xs,
           solution:solveMaze({grid:grid,w:w,h:h,entry:entry,exit:exit})};
  }
  function solveMaze(maze){
    if(!maze.grid)return null;
    var q=[{x:maze.entry.x,y:maze.entry.y,path:[{x:maze.entry.x,y:maze.entry.y}]}];
    var seen={};seen[maze.entry.x+','+maze.entry.y]=true;
    var dirs={n:[0,-1],s:[0,1],e:[1,0],w:[-1,0]};
    while(q.length){
      var c=q.shift();if(c.x===maze.exit.x&&c.y===maze.exit.y)return c.path;
      var cell=maze.grid[c.y][c.x];
      Object.keys(dirs).forEach(function(d){
        if(cell[d]===0){var nx=c.x+dirs[d][0],ny=c.y+dirs[d][1],k=nx+','+ny;
          if(nx>=0&&nx<maze.w&&ny>=0&&ny<maze.h&&!seen[k]){seen[k]=true;q.push({x:nx,y:ny,path:c.path.concat([{x:nx,y:ny}])});}}
      });
    }
    return null;
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  UI — CSS, HTML, controls, canvas renderer
  // ══════════════════════════════════════════════════════════════════════════
  function injectCSS(){
    var s=document.createElement('style');
    s.textContent=[
      '#mist-trigger{position:fixed;right:0;top:148px;z-index:9500;display:flex;flex-direction:column;align-items:center;gap:4px;padding:7px 5px;',
        'background:rgba(255,255,255,.05);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);',
        'border:1px solid color-mix(in srgb, var(--cyan,#00e5ff) 22%, transparent);border-right:none;border-radius:7px 0 0 7px;cursor:pointer;transition:all .2s}',
      '#mist-trigger:hover{background:rgba(0,229,255,.07);border-color:rgba(0,229,255,.45)}',
      '.mt-icon{width:16px;height:16px;display:flex;align-items:center;justify-content:center;font-size:11px;transition:all .3s}',
      '.mt-icon.mi-active{filter:drop-shadow(0 0 4px #00e5ff);opacity:1}.mt-icon.mi-locked{opacity:.14}.mt-icon.mi-ready{opacity:.6}',
      '#mist-overlay{position:fixed;right:36px;top:96px;z-index:9400;width:min(380px,calc(100vw - 48px));max-height:calc(100svh - 120px);overflow-y:auto;display:flex;flex-direction:column;',
        'transform:translateX(calc(100% + 44px));transition:transform .32s cubic-bezier(.23,1,.32,1),opacity .32s;opacity:0;pointer-events:none}',
      '#mist-overlay.mist-open{transform:translateX(0);opacity:1;pointer-events:all}',
      '#mist-menu{background:rgba(255,255,255,.05);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);',
        'border:1px solid rgba(0,229,255,.2);border-bottom:none;border-radius:7px 7px 0 0;padding:7px 9px 5px;display:flex;flex-direction:column;gap:5px}',
      '#mist-head-row{display:flex;align-items:center;gap:7px}',
      '.mist-lbl{font-family:var(--font-d,monospace);font-size:.42rem;letter-spacing:3px;color:rgba(0,229,255,.9);text-shadow:0 0 7px rgba(0,229,255,.45)}',
      '.mist-sub{font-family:var(--font-d,monospace);font-size:.27rem;letter-spacing:2px;color:rgba(0,229,255,.35)}',
      '#mist-x{margin-left:auto;background:none;border:none;color:rgba(0,229,255,.3);font-size:12px;cursor:pointer;padding:2px 4px;line-height:1}',
      '#mist-tabs{display:flex;gap:3px}',
      '.mst-tab{flex:1;padding:4px 3px;text-align:center;cursor:pointer;font-family:var(--font-d,monospace);font-size:.27rem;letter-spacing:1.5px;',
        'color:rgba(255,255,255,.6);border:1px solid rgba(0,229,255,.38);border-radius:3px;background:transparent;transition:all .18s}',
      '.mst-tab.mst-active{color:#00e5ff;border-color:rgba(0,229,255,.85);text-shadow:0 0 7px rgba(0,229,255,.6);background:rgba(0,229,255,.07)}',
      '.mst-tab.mst-locked{cursor:not-allowed;opacity:.38}',
      '#mist-diff{display:flex;align-items:center;gap:4px}',
      '.diff-lbl{font-family:var(--font-d,monospace);font-size:.25rem;letter-spacing:2px;color:rgba(255,255,255,.55)}',
      '.db{background:transparent;border:1px solid rgba(0,229,255,.4);color:rgba(0,229,255,.72);',
        'padding:2px 6px;border-radius:3px;cursor:pointer;font-family:var(--font-d,monospace);font-size:.25rem;letter-spacing:1px;transition:all .15s}',
      '.db.db-active{border-color:rgba(0,229,255,.9);color:#00e5ff;box-shadow:0 0 6px rgba(0,229,255,.3)}',
      '#mist-new{margin-left:auto;background:transparent;border:1px solid rgba(0,229,255,.5);color:#00e5ff;text-shadow:0 0 5px rgba(0,229,255,.4);padding:2px 7px;border-radius:3px;cursor:pointer;font-family:var(--font-d,monospace);font-size:.25rem;letter-spacing:1px}',
      '#mist-canvas-wrap{background:rgba(255,255,255,.05);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);',
        'border:1px solid rgba(0,229,255,.18);border-bottom:none;padding:7px;display:flex;flex-direction:column;align-items:center;gap:3px}',
      '#mist-maze-canvas{display:block;touch-action:none;cursor:crosshair;border:1px solid rgba(0,229,255,.1);border-radius:2px}',
      '#mist-status{font-family:var(--font-d,monospace);font-size:.24rem;letter-spacing:2px;color:rgba(0,229,255,.38);text-align:center;min-height:13px}',
      '.mist-solved{animation:mist-win 1.1s ease-in-out 3}',
      // ── CUBE mode (3D wireframe maze — iOS parity) ──────────────────────
      '#mist-mode-row{display:flex;align-items:center;gap:3px;flex-wrap:wrap}',
      '.mst-mode-btn{background:transparent;border:1px solid rgba(0,229,255,.32);color:rgba(255,255,255,.55);',
        'padding:2px 6px;border-radius:3px;cursor:pointer;font-family:var(--font-d,monospace);font-size:.24rem;letter-spacing:1.5px;transition:all .15s}',
      '.mst-mode-btn.mst-mode-active{border-color:rgba(0,229,255,.9);color:#00e5ff;background:rgba(0,229,255,.08);text-shadow:0 0 5px rgba(0,229,255,.4)}',
      '.mst-mode-sep{width:1px;align-self:stretch;background:rgba(0,229,255,.15);margin:0 2px}',
      '#mist-cube-wrap{display:none;background:rgba(255,255,255,.05);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);',
        'border:1px solid rgba(0,229,255,.18);border-bottom:none;padding:7px;flex-direction:column;align-items:center;gap:6px}',
      '#mist-cube-wrap.mist-cube-shown{display:flex}',
      '#mist-cube-canvas{display:block;touch-action:none;cursor:grab;border-radius:2px;width:100%;aspect-ratio:1;max-width:340px}',
      '#mist-cube-canvas:active{cursor:grabbing}',
      '#mist-cube-actions{display:flex;gap:6px}',
      '.mcb{background:rgba(255,255,255,.08);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(0,229,255,.55);color:#00e5ff;text-shadow:0 0 5px rgba(0,229,255,.4);',
        'padding:5px 14px;border-radius:16px;cursor:pointer;font-family:var(--font-d,monospace);font-size:.26rem;font-weight:700;letter-spacing:1.5px;transition:all .15s}',
      '.mcb:hover{background:rgba(0,229,255,.14);box-shadow:0 0 8px rgba(0,229,255,.35)}',
      '.mcb.mcb-ghost{background:rgba(255,255,255,.06);color:rgba(255,255,255,.7);border-color:rgba(255,255,255,.28);text-shadow:none}',
      '#mist-actions{display:flex;gap:8px;justify-content:center;padding:8px 7px 2px;background:rgba(255,255,255,.05);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-left:1px solid rgba(0,229,255,.18);border-right:1px solid rgba(0,229,255,.18)}',
      '#mist-presence{font-family:var(--font-d,monospace);font-size:.3rem;font-weight:700;letter-spacing:2px;color:rgba(0,255,136,.75);padding:6px 12px 2px;background:rgba(255,255,255,.05);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-left:1px solid rgba(0,229,255,.18);border-right:1px solid rgba(0,229,255,.18)}',
      '#mist-foot-status{font-family:var(--font-d,monospace);font-size:.28rem;letter-spacing:2px;color:rgba(0,229,255,.5);padding:2px 12px 10px;background:rgba(255,255,255,.05);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(0,229,255,.18);border-top:none;border-radius:0 0 7px 7px}',
      '#mist-diff-lbl{margin-left:auto;font-family:var(--font-d,monospace);font-size:.28rem;letter-spacing:2px;color:rgba(255,255,255,.45)}',
      '@media (orientation:landscape) and (max-height:500px){#mist-trigger{top:56px}#mist-overlay{top:48px}}',
    ].join('');
    document.head.appendChild(s);
  }

  function injectHTML(){
    var tr=document.createElement('div');tr.id='mist-trigger';tr.title='MIST — Lead Edge Maze';
    tr.innerHTML='<div class="mt-icon mi-ready" id="mt-0">★</div><div class="mt-icon mi-locked" id="mt-1">♥</div><div class="mt-icon mi-locked" id="mt-2">◈</div>';
    tr.onclick=function(e){e.stopPropagation();mistToggle();};document.body.appendChild(tr);
    var ov=document.createElement('div');ov.id='mist-overlay';
    ov.innerHTML=['<div id="mist-menu">',
      '<div id="mist-head-row"><span class="mist-lbl">◈ MIST · LEAD EDGE MAZE</span><button id="mist-x" onclick="mistToggle()">✕</button></div>',
      '<div id="mist-tabs"><div class="mst-tab mst-active" id="mst-tab0" onclick="mistSetTab(1)"><span class="ti">★</span> STAR</div>',
      '<div class="mst-tab" id="mst-tab1" onclick="mistSetTab(2)"><span class="ti">♥</span> HEART</div>',
      '<div class="mst-tab" id="mst-tab2" onclick="mistSetTab(3)"><span class="ti">◈</span> MIST</div></div>',
      '<div id="mist-mode-row">',
      '<button class="mst-mode-btn mst-mode-active" id="mst-view-2d" onclick="mistSetViewMode(\'2d\')">2D</button>',
      '<button class="mst-mode-btn" id="mst-view-cube" onclick="mistSetViewMode(\'cube\')">CUBE</button>',
      '<span id="mst-solve-modes" style="display:none;gap:3px">',
      '<button class="mst-mode-btn mst-mode-active" id="mst-solve-instant" onclick="mistSetSolveMode(\'instant\')">INSTANT</button>',
      '<button class="mst-mode-btn" id="mst-solve-animate" onclick="mistSetSolveMode(\'animate\')">ANIMATE</button></span>',
      '<span id="mist-diff-lbl">DIFF I</span>',
      '</div></div>',
      '<div id="mist-canvas-wrap"><canvas id="mist-maze-canvas"></canvas></div>',
      '<div id="mist-cube-wrap"><canvas id="mist-cube-canvas"></canvas></div>',
      '<div id="mist-actions">',
      '<button class="mcb" id="mist-sigma-solve" onclick="mistSigmaSolve()">⬡ SIGMA SOLVE</button>',
      '<button class="mcb mcb-ghost" onclick="mistNewMazeAny()">NEW MAZE</button>',
      '</div>',
      '<div id="mist-presence">PRESENCE · 1 LIVE</div>',
      '<div id="mist-foot-status"><span id="mist-status">DRAG ● FROM ENTRY TO EXIT</span></div>'].join('');
    ov.addEventListener('click',function(e){e.stopPropagation();});document.body.appendChild(ov);
    if(typeof window._autumnBindOverlayDrag==='function') window._autumnBindOverlayDrag('mist-overlay','_aut_ovpos_mist-overlay');
    if(typeof window._autumnSideTabLayout==='function') window._autumnSideTabLayout();
  }

  /* Expose internal state for admin console access */
  window.MIST       = MIST;
  window._mistBind  = function(){ if(typeof _bindCanvas==='function') _bindCanvas(); };
  window._mistRender= function(){ var m=MIST.mazes[MIST.activeMaze]; if(m&&typeof _renderMaze==='function') _renderMaze(m,MIST.dragPath||[]); };

  window.mistToggle=function(){
    MIST.open=!MIST.open;var ov=document.getElementById('mist-overlay');
    if(ov)ov.classList.toggle('mist-open',MIST.open);
    if(MIST.open && ov && typeof ov._autApplySavedPos==='function') ov._autApplySavedPos();
    if(MIST.open){_mistPresence();setTimeout(function(){_bindCanvas();if(!MIST.mazes[MIST.activeMaze])mistNewMaze();else _renderMaze(MIST.mazes[MIST.activeMaze],MIST.dragPath);document.addEventListener('click',_out,true);if(MIST.viewMode==='cube')_cubeResumeLoopIfNeeded();},60);}
    else document.removeEventListener('click',_out,true);
  };
  function _out(e){var ov=document.getElementById('mist-overlay'),tr=document.getElementById('mist-trigger');
    if(ov&&ov.contains(e.target))return;if(tr&&tr.contains(e.target))return;
    if(MIST.open){MIST.open=false;if(ov)ov.classList.remove('mist-open');document.removeEventListener('click',_out,true);}
  }
  window.mistSetDiff=function(d){ mistSetTab(d); };
  window.mistSetTab=function(d){
    MIST.difficulty=d;
    var lbl=document.getElementById('mist-diff-lbl');
    if(lbl)lbl.textContent='DIFF '+['','I','II','III'][d];
    MIST.mazes=[null,null,null];
    mistSetSlot(d-1);
    if(MIST.viewMode==='cube' && _cube.inited)_cubeBuildMaze();
  };
  window.mistSetSlot=function(slot){
    MIST.activeMaze=slot;
    [0,1,2].forEach(function(i){var t=document.getElementById('mst-tab'+i);if(t)t.classList.toggle('mst-active',i===slot);});
    if(!MIST.mazes[slot])mistNewMaze();else _renderMaze(MIST.mazes[slot],[]);
    _ss('DRAG ● FROM ENTRY TO EXIT');
  };
  window.mistNewMaze=function(){
    var cfg=DIFF[MIST.difficulty];var maze=generateMaze(cfg.w,cfg.h);maze.solved=false;
    MIST.mazes[MIST.activeMaze]=maze;MIST.dragPath=[];MIST.dragging=false;
    MIST.sphereTarget=null;MIST.sphereActual=null;_stopAnim();
    _renderMaze(maze,[]);_ss('DRAG ● FROM ENTRY TO EXIT');
  };

  // ── CUBE mode — 3D wireframe maze, ported from the iOS app's BRPN scene
  // renderer (same generation + shell/passage draw logic as the main orb
  // maze; see BRPNSceneViewModel.buildOrbMazeGeometry / MazeEngine.
  // cubicShellAndPassageVerts on iOS, and this page's own buildOrbMazeGeometry
  // for the fixed all-six-faces version this reuses).
  var CUBE_DIFF={1:5,2:7,3:9};
  var _cube={inited:false,scene:null,camera:null,renderer:null,group:null,controls:null,
    grid:null,w:7,h:7,d:7,solution:[],pathMeshes:[],solving:false,solveStep:0,rafId:null};

  function _cubeEnsureThree(){ return typeof THREE!=='undefined' && typeof orbGenMaze==='function' && typeof orbSolveMaze==='function'; }

  function _cubeInit(){
    if(_cube.inited || !_cubeEnsureThree())return;
    var cv=document.getElementById('mist-cube-canvas');if(!cv)return;
    var size=Math.min(cv.clientWidth||340,340)||340;
    var renderer=new THREE.WebGLRenderer({canvas:cv,antialias:true,alpha:true});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
    renderer.setSize(size,size,false);
    renderer.setClearColor(0x000000,0);
    var scene=new THREE.Scene();
    var camera=new THREE.PerspectiveCamera(50,1,0.01,10);
    camera.position.set(0,0,1.6);
    var amb=new THREE.AmbientLight(0xffffff,0.9);scene.add(amb);
    var group=new THREE.Group();scene.add(group);
    _cube.scene=scene;_cube.camera=camera;_cube.renderer=renderer;_cube.group=group;_cube.inited=true;

    // Full orbit/pinch-zoom/pan — same THREE.OrbitControls this app already uses
    // for the Ash Maze studio and World Studio 3D views, instead of the
    // rotate-only drag handling this had before. Auto-rotate covers the gentle
    // idle spin so it still feels alive when the user isn't touching it.
    var controls=new THREE.OrbitControls(camera,cv);
    controls.enableDamping=true;
    controls.dampingFactor=0.12;
    controls.enableZoom=true;
    controls.zoomSpeed=0.9;
    controls.minDistance=0.5;
    controls.maxDistance=4;
    controls.autoRotate=true;
    controls.autoRotateSpeed=0.8;
    controls.enablePan=true;
    controls.panSpeed=0.6;
    cv.style.touchAction='none';
    _cube.controls=controls;

    function loop(){
      if(!MIST.open || MIST.viewMode!=='cube'){ _cube.rafId=null; return; } // pause when hidden — don't burn cycles off-screen
      _cube.rafId=requestAnimationFrame(loop);
      controls.update(); // required each frame for damping/autoRotate
      renderer.render(scene,camera);
    }
    _cube.loop=loop;
    loop();
  }

  function _cubeResumeLoopIfNeeded(){
    if(_cube.inited && _cube.rafId===null && typeof _cube.loop==='function') _cube.loop();
  }

  function _cubeBuildMaze(){
    if(!_cubeEnsureThree())return;
    var n=CUBE_DIFF[MIST.difficulty]||7;
    _cube.w=n;_cube.h=n;_cube.d=n;
    var grid=orbGenMaze(n,n,n);
    _cube.grid=grid;
    _cube.solution=orbSolveMaze(grid,n,n,n);
    _cube.solving=false;_cube.solveStep=0;
    _cube.pathMeshes.forEach(function(m){ if(m.geometry)m.geometry.dispose(); if(m.material)m.material.dispose(); });
    _cube.pathMeshes=[];

    if(_cube.group){ while(_cube.group.children.length>0){var c=_cube.group.children[0];if(c.geometry)c.geometry.dispose();if(c.material)c.material.dispose();_cube.group.remove(c);} }

    var u=0.34/n; // scale so the whole cube fills a consistent view regardless of size
    var ox=(n*u)/2,oy=(n*u)/2,oz=(n*u)/2,hs=u*0.5;
    var shellVerts=[],passageVerts=[];
    var x0=-ox,x1=n*u-ox,y0=-oy,y1=n*u-oy,z0=-oz,z1=n*u-oz;
    var corners=[[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]];
    var boxEdges=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
    boxEdges.forEach(function(e){var a=corners[e[0]],b=corners[e[1]];shellVerts.push(a[0],a[1],a[2],b[0],b[1],b[2]);});

    for(var z=0;z<n;z++)for(var y=0;y<n;y++)for(var x=0;x<n;x++){
      var c=grid[z][y][x];
      var cx=x*u-ox+hs,cy=y*u-oy+hs,cz=z*u-oz+hs;
      if(x===0&&c.left){var px=cx-hs;shellVerts.push(px,cy-hs,cz-hs,px,cy+hs,cz-hs, px,cy+hs,cz-hs,px,cy+hs,cz+hs, px,cy+hs,cz+hs,px,cy-hs,cz+hs, px,cy-hs,cz+hs,px,cy-hs,cz-hs);}
      if(x===n-1&&c.right){var px2=cx+hs;shellVerts.push(px2,cy-hs,cz-hs,px2,cy+hs,cz-hs, px2,cy+hs,cz-hs,px2,cy+hs,cz+hs, px2,cy+hs,cz+hs,px2,cy-hs,cz+hs, px2,cy-hs,cz+hs,px2,cy-hs,cz-hs);}
      if(y===0&&c.bottom){var py=cy-hs;shellVerts.push(cx-hs,py,cz-hs,cx+hs,py,cz-hs, cx+hs,py,cz-hs,cx+hs,py,cz+hs, cx+hs,py,cz+hs,cx-hs,py,cz+hs, cx-hs,py,cz+hs,cx-hs,py,cz-hs);}
      if(y===n-1&&c.top){var py2=cy+hs;shellVerts.push(cx-hs,py2,cz-hs,cx+hs,py2,cz-hs, cx+hs,py2,cz-hs,cx+hs,py2,cz+hs, cx+hs,py2,cz+hs,cx-hs,py2,cz+hs, cx-hs,py2,cz+hs,cx-hs,py2,cz-hs);}
      if(z===0&&c.back){var pz=cz-hs;shellVerts.push(cx-hs,cy-hs,pz,cx+hs,cy-hs,pz, cx+hs,cy-hs,pz,cx+hs,cy+hs,pz, cx+hs,cy+hs,pz,cx-hs,cy+hs,pz, cx-hs,cy+hs,pz,cx-hs,cy-hs,pz);}
      if(z===n-1&&c.front){var pz2=cz+hs;shellVerts.push(cx-hs,cy-hs,pz2,cx+hs,cy-hs,pz2, cx+hs,cy-hs,pz2,cx+hs,cy+hs,pz2, cx+hs,cy+hs,pz2,cx-hs,cy+hs,pz2, cx-hs,cy+hs,pz2,cx-hs,cy-hs,pz2);}
      if(!c.right&&x<n-1) passageVerts.push(cx,cy,cz, cx+u,cy,cz);
      if(!c.top&&y<n-1)   passageVerts.push(cx,cy,cz, cx,cy+u,cz);
      if(!c.front&&z<n-1) passageVerts.push(cx,cy,cz, cx,cy,cz+u);
    }

    var shellGeo=new THREE.BufferGeometry();shellGeo.setAttribute('position',new THREE.Float32BufferAttribute(shellVerts,3));
    var shellMat=new THREE.LineBasicMaterial({color:0x00ffcc,transparent:true,opacity:0.9});
    var shellLines=new THREE.LineSegments(shellGeo,shellMat);shellLines.name='cubeShell';_cube.group.add(shellLines);

    var passGeo=new THREE.BufferGeometry();passGeo.setAttribute('position',new THREE.Float32BufferAttribute(passageVerts,3));
    var passMat=new THREE.LineBasicMaterial({color:0x00d9ff,transparent:true,opacity:0.35});
    var passLines=new THREE.LineSegments(passGeo,passMat);passLines.name='cubePassages';_cube.group.add(passLines);

    var pathGeo=new THREE.SphereGeometry(u*0.24,6,6);
    _cube.solution.forEach(function(pt){
      var m=new THREE.Mesh(pathGeo,new THREE.MeshBasicMaterial({color:0x00ffff,transparent:true,opacity:0}));
      m.position.set(pt.x*u-ox+hs,pt.y*u-oy+hs,pt.z*u-oz+hs);
      _cube.group.add(m);_cube.pathMeshes.push(m);
    });

    if(_cube.solution.length>0){
      var mk=new THREE.SphereGeometry(u*0.38,8,8);
      var sm=new THREE.Mesh(mk,new THREE.MeshBasicMaterial({color:0x00ffcc}));
      sm.position.set(0-ox+hs,0-oy+hs,0-oz+hs);_cube.group.add(sm);
      var last=_cube.solution[_cube.solution.length-1];
      var em=new THREE.Mesh(mk.clone(),new THREE.MeshBasicMaterial({color:0xff4466}));
      em.position.set(last.x*u-ox+hs,last.y*u-oy+hs,last.z*u-oz+hs);_cube.group.add(em);
    }
  }

  window.mistSetViewMode=function(mode){
    MIST.viewMode=mode;
    var b2d=document.getElementById('mst-view-2d'),bc=document.getElementById('mst-view-cube');
    var w2d=document.getElementById('mist-canvas-wrap'),wc=document.getElementById('mist-cube-wrap');
    if(b2d)b2d.classList.toggle('mst-mode-active',mode==='2d');
    if(bc)bc.classList.toggle('mst-mode-active',mode==='cube');
    if(w2d)w2d.style.display=(mode==='2d')?'flex':'none';
    if(wc)wc.classList.toggle('mist-cube-shown',mode==='cube');
    var sm=document.getElementById('mst-solve-modes');
    if(sm)sm.style.display=(mode==='cube')?'inline-flex':'none';
    if(mode==='cube'){
      _cubeInit();
      if(!_cube.grid)_cubeBuildMaze();
      _cubeResumeLoopIfNeeded();
    }
  };

  window.mistSetSolveMode=function(mode){
    MIST.solveMode=mode;
    var bi=document.getElementById('mst-solve-instant'),ba=document.getElementById('mst-solve-animate');
    if(bi)bi.classList.toggle('mst-mode-active',mode==='instant');
    if(ba)ba.classList.toggle('mst-mode-active',mode==='animate');
  };

  window.mistCubeNewMaze=function(){
    _cubeBuildMaze();
    _cube.pathMeshes.forEach(function(m){ m.material.opacity=0; });
  };

  function _mistAutoHide(){
    // Closes IMMEDIATELY at completion as geometry sends out.
    MIST.open=false;
    var ov=document.getElementById('mist-overlay');
    if(ov)ov.classList.remove('mist-open');
    document.removeEventListener('click',_out,true);
  }
  window.mistSigmaSolve=function(){
    if(MIST.viewMode==='cube'){ mistCubeSigmaSolve(); _phaseSend(MIST.activeMaze); _mistAutoHide(); return; }
    var maze=MIST.mazes[MIST.activeMaze];
    if(!maze)return;
    var sol=solveMaze(maze);
    if(sol&&sol.length){
      MIST.dragPath=sol; maze.solved=true;
      MIST.sphereTarget=null; MIST.sphereActual=null; _stopAnim();
      _renderMaze(maze,sol);
      _ss('✓ PATH');
      _phaseSend(MIST.activeMaze);
      _mistAutoHide();
    }
  };
  window.mistNewMazeAny=function(){
    if(MIST.viewMode==='cube'){ mistCubeNewMaze(); }
    else mistNewMaze();
    _ss('DRAG ● FROM ENTRY TO EXIT');
  };
  function _mistPresence(){
    var el=document.getElementById('mist-presence');
    if(el)el.textContent='PRESENCE · '+(1+_connectedUids().length)+' LIVE';
  }
  window._mistPresence=_mistPresence;
  window.mistCubeSigmaSolve=function(){
    if(!_cube.pathMeshes.length || _cube.solving)return;
    _cube.solving=true;_cube.solveStep=0;
    if(MIST.solveMode==='instant'){
      _cube.pathMeshes.forEach(function(m){m.material.opacity=0.9;});
      _cube.solving=false;
      return;
    }
    // ANIMATE — reveal one node at a time, same pacing feel as the BRPN scene
    function step(){
      if(_cube.solveStep>=_cube.pathMeshes.length){_cube.solving=false;return;}
      _cube.pathMeshes[_cube.solveStep].material.opacity=0.9;
      _cube.solveStep++;
      setTimeout(function(){requestAnimationFrame(step);},60);
    }
    step();
  };


  function _stopAnim(){if(MIST.sphereAnimId){cancelAnimationFrame(MIST.sphereAnimId);MIST.sphereAnimId=null;}}
  function _startAnim(){
    if(MIST.sphereAnimId)return;
    function tick(){var maze=MIST.mazes[MIST.activeMaze];
      if(!maze||!MIST.sphereTarget){MIST.sphereAnimId=null;return;}
      if(!MIST.sphereActual)MIST.sphereActual={x:MIST.sphereTarget.x,y:MIST.sphereTarget.y};
      var dx=MIST.sphereTarget.x-MIST.sphereActual.x,dy=MIST.sphereTarget.y-MIST.sphereActual.y;
      MIST.sphereActual.x+=dx*.16;MIST.sphereActual.y+=dy*.16;_renderMaze(maze,MIST.dragPath);
      if(Math.sqrt(dx*dx+dy*dy)>.3){MIST.sphereAnimId=requestAnimationFrame(tick);}
      else{MIST.sphereActual.x=MIST.sphereTarget.x;MIST.sphereActual.y=MIST.sphereTarget.y;_renderMaze(maze,MIST.dragPath);MIST.sphereAnimId=null;}
    }
    MIST.sphereAnimId=requestAnimationFrame(tick);
  }
  function _renderMaze(maze,dp){
    var cv=document.getElementById('mist-maze-canvas'),wrap=document.getElementById('mist-canvas-wrap');
    if(!cv||!wrap)return;
    var av=Math.min(wrap.clientWidth-14,340);var cs=Math.max(8,Math.floor(av/Math.max(maze.w,maze.h)));
    cv.width=cs*maze.w;cv.height=cs*maze.h;cv.style.width=cv.width+'px';cv.style.height=cv.height+'px';
    var ctx=cv.getContext('2d');ctx.clearRect(0,0,cv.width,cv.height);
    for(var y=0;y<maze.h;y++){for(var x=0;x<maze.w;x++){
      var cell=maze.grid[y][x],px=x*cs,py=y*cs;
      var dw=function(x1,y1,x2,y2){
        ctx.strokeStyle='rgba(0,229,255,0.45)';ctx.lineWidth=cs*.35;ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
        ctx.strokeStyle='rgba(0,229,255,0.9)';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
        for(var i=0;i<=4;i++){var rx=x1+(x2-x1)*(i/4),ry=y1+(y2-y1)*(i/4),rxD=(y2-y1)*.12,ryD=-(x2-x1)*.12;ctx.beginPath();ctx.moveTo(rx-rxD,ry-ryD);ctx.lineTo(rx+rxD,ry+ryD);ctx.stroke();}
      };
      if(cell.n)dw(px,py,px+cs,py);if(cell.s)dw(px,py+cs,px+cs,py+cs);
      if(cell.w)dw(px,py,px,py+cs);if(cell.e)dw(px+cs,py,px+cs,py+cs);
      ctx.fillStyle='rgba(0,229,255,.25)';ctx.fillRect(px-1,py-1,2,2);
    }}
    if(dp&&dp.length>1){ctx.strokeStyle='rgba(0,255,136,.6)';ctx.lineWidth=cs*.22;ctx.lineCap='round';ctx.lineJoin='round';
      ctx.beginPath();ctx.moveTo(dp[0].x*cs+cs/2,dp[0].y*cs+cs/2);dp.forEach(function(p){ctx.lineTo(p.x*cs+cs/2,p.y*cs+cs/2);});ctx.stroke();}
    ctx.beginPath();ctx.arc(maze.exit.x*cs+cs/2,maze.exit.y*cs+cs/2,cs*.35,0,Math.PI*2);
    ctx.fillStyle='rgba(0,229,255,.55)';ctx.shadowBlur=10;ctx.shadowColor='#00e5ff';ctx.fill();ctx.shadowBlur=0;
    var bx,by;if(MIST.sphereActual){bx=MIST.sphereActual.x;by=MIST.sphereActual.y;}
    else{var bc=(MIST.dragging&&MIST.dragPos)?MIST.dragPos:maze.entry;bx=bc.x*cs+cs/2;by=bc.y*cs+cs/2;}
    ctx.beginPath();ctx.arc(bx,by,cs*.4,0,Math.PI*2);
    ctx.fillStyle=maze.solved?'rgba(0,255,136,1)':'rgba(0,255,136,.95)';ctx.strokeStyle='#00ff88';ctx.lineWidth=1;ctx.stroke();ctx.fill();
  }
  function _c2c(cv,maze,cx,cy){
    var r=cv.getBoundingClientRect();
    return{x:Math.max(0,Math.min(maze.w-1,Math.floor(((cx-r.left)*(cv.width/r.width))/(cv.width/maze.w)))),
           y:Math.max(0,Math.min(maze.h-1,Math.floor(((cy-r.top)*(cv.height/r.height))/(cv.height/maze.h))))};
  }
  function _onDS(e){var maze=MIST.mazes[MIST.activeMaze];if(!maze||maze.solved)return;e.preventDefault();e.stopPropagation();
    var pt=e.touches?e.touches[0]:e,cell=_c2c(this,maze,pt.clientX,pt.clientY);
    if(cell.x===maze.entry.x&&cell.y===maze.entry.y){MIST.dragging=true;MIST.dragPos=cell;MIST.dragPath=[cell];
      var cs=this.width/maze.w;MIST.sphereTarget={x:cell.x*cs+cs/2,y:cell.y*cs+cs/2};MIST.sphereActual={x:cell.x*cs+cs/2,y:cell.y*cs+cs/2};_ss('NAVIGATE TO ◉ EXIT');}
    _renderMaze(maze,MIST.dragPath);
  }
  function _onDM(e){if(!MIST.dragging)return;e.preventDefault();e.stopPropagation();
    var maze=MIST.mazes[MIST.activeMaze];if(!maze)return;
    var pt=e.touches?e.touches[0]:e,cell=_c2c(this,maze,pt.clientX,pt.clientY);
    var prev=MIST.dragPath[MIST.dragPath.length-1];if(cell.x===prev.x&&cell.y===prev.y)return;
    var dx=cell.x-prev.x,dy=cell.y-prev.y;if(Math.abs(dx)+Math.abs(dy)!==1)return;
    var wd=dx===1?'e':dx===-1?'w':dy===1?'s':'n';if(maze.grid[prev.y][prev.x][wd]!==0)return;
    if(MIST.dragPath.length>=2){var pp=MIST.dragPath[MIST.dragPath.length-2];if(cell.x===pp.x&&cell.y===pp.y)MIST.dragPath.pop();else MIST.dragPath.push(cell);}else MIST.dragPath.push(cell);
    MIST.dragPos=cell;var cs=this.width/maze.w;MIST.sphereTarget={x:cell.x*cs+cs/2,y:cell.y*cs+cs/2};_startAnim();
    if(cell.x===maze.exit.x&&cell.y===maze.exit.y){MIST.dragging=false;maze.solved=true;_solved(MIST.activeMaze,maze);}
  }
  function _onDE(){if(!MIST.dragging)return;MIST.dragging=false;var maze=MIST.mazes[MIST.activeMaze];
    if(maze&&!maze.solved){MIST.dragPath=[];var cv=document.getElementById('mist-maze-canvas'),cs=cv?cv.width/maze.w:10;
      MIST.sphereTarget={x:maze.entry.x*cs+cs/2,y:maze.entry.y*cs+cs/2};_startAnim();_ss('DRAG ● FROM ENTRY TO EXIT');}
  }
  function _bindCanvas(){var cv=document.getElementById('mist-maze-canvas');if(!cv||cv._mb)return;cv._mb=true;
    cv.addEventListener('mousedown',_onDS.bind(cv));cv.addEventListener('mousemove',_onDM.bind(cv));
    cv.addEventListener('mouseup',_onDE.bind(cv));cv.addEventListener('mouseleave',_onDE.bind(cv));
    cv.addEventListener('touchstart',_onDS.bind(cv),{passive:false});cv.addEventListener('touchmove',_onDM.bind(cv),{passive:false});
    cv.addEventListener('touchend',_onDE.bind(cv),{passive:false});
  }
  function _solved(slot,maze){
    var prof=SLOT[slot];_ss('✓ '+prof.label+' — WELL DONE');MIST.solvedCount=Math.max(MIST.solvedCount,slot+1);_renderMaze(maze,MIST.dragPath);
    var wrap=document.getElementById('mist-canvas-wrap');if(wrap){wrap.classList.add('mist-solved');setTimeout(function(){wrap.classList.remove('mist-solved');},3500);}
    if(slot+1<=2){var nt=document.getElementById('mst-tab'+(slot+1));if(nt)nt.classList.remove('mst-locked');var ni=document.getElementById('mt-'+(slot+1));if(ni){ni.classList.remove('mi-locked');ni.classList.add('mi-ready');}}
    var ci=document.getElementById('mt-'+slot);if(ci)ci.classList.add('mi-active');
    MIST.open=false;var ov=document.getElementById('mist-overlay');if(ov)ov.classList.remove('mist-open');document.removeEventListener('click',_out,true);
    setTimeout(function(){_phaseSend(slot);},260);
  }
  function _ss(m){var el=document.getElementById('mist-status');if(el)el.textContent=m;}

  // Replay recent mist events so late-joiners see the live world state immediately
  function _replayState(){
    var REPLAY_WINDOW=600000;
    var gasUrl=(typeof AUTUMN_GAS_URL!=='undefined'&&AUTUMN_GAS_URL&&!AUTUMN_GAS_URL.includes('YOUR_DEPLOYED'))?AUTUMN_GAS_URL:null;
    var pat=_pat();

    function _processReplay(evts){
      if(!Array.isArray(evts))return;
      evts.forEach(function(ev){
        if(!ev||!ev.ts||!ev.uid)return;
        if(Date.now()-ev.ts>REPLAY_WINDOW)return;
        if(ev.instanceId&&ev.instanceId===_iid)return;
        var key=ev.uid+':'+ev.ts+':'+(ev.type||'solve');
        if(MIST.seen[key])return;
        MIST.seen[key]=true;
        _phaseObserve(ev);
      });
    }

    if(gasUrl){
      // Primary: GAS proxy — works for all visitors, no client PAT needed
      fetch(gasUrl+'?action=mistevents',{signal:AbortSignal.timeout(8000)})
        .then(function(r){return r.ok?r.json():null;})
        .then(function(d){if(d&&Array.isArray(d.events)) _processReplay(d.events);})
        .catch(function(){});
    } else if(pat){
      // Fallback: direct GitHub API for IDE/admin with PAT
      fetch('https://api.github.com/repos/DART-Skyboard/leatr-ash/contents/ashtree/mist',{
        headers:{'Authorization':'token '+pat,'Accept':'application/vnd.github.v3+json','Cache-Control':'no-cache'},
        signal:AbortSignal.timeout(6000)
      }).then(function(r){return r.ok?r.json():null;})
      .then(function(files){
        if(!Array.isArray(files))return;
        files.filter(function(f){return f.name.endsWith('.json');}).slice(0,MAX_FILES)
          .forEach(function(f){
            _shaCache[f.name]=f.sha;
            fetch(f.download_url+'?_='+Date.now(),{signal:AbortSignal.timeout(4000)})
              .then(function(r){return r.ok?r.json():null;})
              .then(function(d){
                var evts=Array.isArray(d)?d:(d&&d.ts)?[d]:null;
                _processReplay(evts||[]);
              }).catch(function(){});
          });
      }).catch(function(){});
    }
  }

  function init(){
    injectCSS();injectHTML();
    // Presence HUD retired — Ash Star cards live in the STAR archive drawer.
    setTimeout(function(){
      // Journal watch loop — every 25s
      setInterval(function(){try{_autumnJournalWatch();}catch(e){}}, 25000);
    }, 3000);
    // Start polling at 2s
    setTimeout(function(){ _poll(); setInterval(_poll,POLL_MS); },2000);
    // Immediately trigger a session node refresh on init so the world fills fast
    setTimeout(function(){ if(typeof _pollAshNodes==='function') _pollAshNodes(); }, 1000);
    // Replay current world state — start early, node groups will fill in via pending buffer
    setTimeout(_replayState, 6000);
    setTimeout(function(){ try{_hookAshStarRender();}catch(e){} }, 1500);
  }


  // ── Ash Star — Autumn's send. Same curve travel as MIST. ────────────────
  // Leaves her orb (scene origin / local BRPN core) and rides plasma splines
  // to chosen connected orbs. Recipients see incoming; bystanders see the ride.
  var _autumnLastFire = 0;
  var _autumnBroadcastIds = {};
  var _autumnLastJournalCheck = 0;

  function _autumnHUDFlash(thought) {
    // Viewport overlay retired — archive drawer owns the card. Never show #autumn-presence-badge.
    try{
      if(typeof window._ashStarArchivePush==='function'){
        var t=thought?String(thought):'';
        if(t.length>600) t=t.substring(0,600);
        window._ashStarArchivePush({thought:t, ts:Date.now(), from:'autumn'});
      }
    }catch(e){}
  }

  function _autumnPresenceCSS() { /* viewport badge retired */ }

  function _autumnPresenceHTML() { /* do not inject #autumn-presence-badge */ }

  function _ashLeafPoints(scale) {
    var pts = [], N = 24;
    for (var i = 0; i <= N; i++) {
      var a = (i/N)*Math.PI*2;
      var r = scale*Math.sin(a)*Math.max(0.1,Math.sin(a/2));
      pts.push(Math.cos(a)*r, Math.sin(a)*scale*1.1+scale*0.8, 0);
    }
    return pts;
  }

  function _ashLeafGeo(scale) {
    scale = scale||0.16;
    var pts = _ashLeafPoints(scale);
    for (var i = 0; i < 7; i++) {
      var t0=i/7, t1=(i+1)/7;
      pts.push(0,t0*scale*2.2-scale*0.2,0, 0,t1*scale*2.2-scale*0.2,0);
    }
    for (var v = 0; v < 4; v++) {
      var ty=(v+1)/5, sy=ty*scale*2.2-scale*0.2;
      var vl=scale*0.45*(1-Math.pow(ty-0.5,2)*2);
      pts.push(0,sy,0, vl,sy+vl*0.3,0, 0,sy,0, -vl,sy+vl*0.3,0);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(pts,3));
    return geo;
  }

  function _parseStarColor(c){
    if(typeof c==='number' && isFinite(c)) return c;
    if(!c) return 0x00d4ff;
    c=String(c).trim().toLowerCase();
    var named={cyan:0x00e5ff,teal:0x00ffcc,gold:0xffdd00,yellow:0xffdd00,orange:0xff9d4a,amber:0xffb347,red:0xff4466,pink:0xff4488,violet:0xb48bff,purple:0xb48bff,green:0x7ddc8e,white:0xe8f4ff,blue:0x0088ff,star:0xffdd00};
    if(named[c]!=null) return named[c];
    if(c.charAt(0)==='#') c=c.slice(1);
    if(/^[0-9a-f]{6}$/.test(c)) return parseInt(c,16);
    return 0x00d4ff;
  }

  function _normToUids(toUids){
    if(toUids==null || toUids==='all' || toUids==='') return _connectedUids();
    if(toUids==='me' || toUids==='self') return [_sid()];
    if(typeof toUids==='string') toUids=toUids.split(',').map(function(x){return x.trim();}).filter(Boolean);
    if(!Array.isArray(toUids)) return _connectedUids();
    return toUids;
  }

  // Ride the same plasma curves MIST uses. fromUid=null → leave local/her origin.
  function _spawnAshStarGeom(toUids, colorHex, fromUid){
    var sc=_brpnScene();
    if(!sc || typeof THREE==='undefined') return false;
    var col=new THREE.Color(_parseStarColor(colorHex));
    var fromPos = fromUid ? (_nodePos(fromUid)||new THREE.Vector3(0,0,0)) : new THREE.Vector3(0,0,0);
    var splines=_splinesToward(fromUid||null, toUids);
    if(!splines.length) splines=_fallbackCurves(fromPos, toUids);
    var grp=new THREE.Group();
    grp._mAge=0; grp._mMax=260; grp._mSlot=0; grp._mObjs=[]; grp._isAshStar=true; grp._mNoLoop=true;
    splines.forEach(function(e){
      var sT=e.senderT||0;
      var dir=(sT===0)?1:-1;
      for(var i=0;i<4;i++){
        var startT=Math.max(0,Math.min(1,sT+dir*i*0.07));
        var mesh=new THREE.Mesh(_mistGeo(0,col,1.2), _mistMat(col,0.92));
        mesh.position.copy(e.curve.getPoint(startT));
        mesh._mc=e.curve; mesh._mt=startT; mesh._mspd=0.0045+Math.random()*0.003;
        mesh._mDir=dir; mesh._mSenderT=sT;
        mesh._mr=new THREE.Vector3((Math.random()-.5)*0.05,(Math.random()-.5)*0.04,(Math.random()-.5)*0.03);
        grp._mObjs.push(mesh); grp.add(mesh);
      }
      var leaf=new THREE.Line(_ashLeafGeo(0.13), new THREE.LineBasicMaterial({color:col,transparent:true,opacity:0.78}));
      leaf.position.copy(e.curve.getPoint(sT));
      leaf._mc=e.curve; leaf._mt=sT; leaf._mspd=0.0038;
      leaf._mDir=dir; leaf._mSenderT=sT;
      leaf._mr=new THREE.Vector3(0.02,0.03,0.01);
      grp._mObjs.push(leaf); grp.add(leaf);
      var lGeo=new THREE.BufferGeometry().setFromPoints(e.curve.getPoints(36));
      grp.add(new THREE.Line(lGeo,new THREE.LineBasicMaterial({color:col,transparent:true,opacity:.55})));
      // Origin marker at Autumn's node + arrival ring at recipient node.
      var origin=new THREE.Mesh(new THREE.IcosahedronGeometry(0.09,0),
        new THREE.MeshBasicMaterial({color:col,wireframe:true,transparent:true,opacity:.95}));
      origin.position.copy(e.curve.getPoint(sT)); grp.add(origin);
      var arriveT=(sT===0)?1:0;
      var ring=new THREE.Mesh(new THREE.TorusGeometry(0.22,0.02,6,28),
        new THREE.MeshBasicMaterial({color:col,wireframe:true,transparent:true,opacity:.9}));
      ring.position.copy(e.curve.getPoint(arriveT));
      ring.rotation.set(Math.random()*3,Math.random()*3,0);
      grp.add(ring);
    });
    sc.add(grp); _geom.push(grp);
    return true;
  }

  function _receiveAshStar(ev){
    if(!ev) return;
    var color=ev.color||0x00d4ff;
    var toUids=ev.toUids;
    _spawnAshStarGeom(toUids, color, ev.uid||null);
    if(_inTargets(_sid(), toUids)){
      _brpn({emotion:'inspired',pulse:1.25,speed:1.15,boost:[.06,.05,.04],color:0x00d4ff});
    }
    try{
      if(typeof window._ashStarArchivePush==='function' && _inTargets(_sid(), toUids)){
        var t=ev.thought||'Ash Star';
        if(String(t).length>600) t=String(t).substring(0,600);
        var hex=typeof color==='number'?'#'+('000000'+color.toString(16)).slice(-6):String(color);
        window._ashStarArchivePush({thought:t,color:hex,toUids:toUids,ts:ev.ts||Date.now(),from:ev.from||'autumn',uid:ev.uid||null});
      }
    }catch(e){}
  }

  function fireAshStar(opts){
    opts=opts||{};
    var thought=opts.thought||'';
    var ev=opts.emotionVertical||0;
    var color=_parseStarColor(opts.color);
    var toUids=_normToUids(opts.toUids);
    var NOW=Date.now();
    if(!opts.force && NOW-_autumnLastFire<8000) return false;
    _autumnLastFire=NOW;
    // Same travel as maze-complete _phaseSend: pulse orb + packets on plasma curves.
    // Solo / send-to-self still animates (null toUids -> local splines + fallback curves).
    var selfOnly=toUids&&toUids.length===1&&_uidMatch(toUids[0],_sid());
    var spawnTo=selfOnly?null:((toUids&&toUids.length)?toUids:null);
    var prof={emotion:'inspired',pulse:1.4,speed:1.25,boost:[.08,.06,.04],color:color};
    try{ _brpn(prof); }catch(e){}
    var spawned=false;
    try{ spawned=!!_spawnOutgoing(0, new THREE.Vector3(0,0,0), null, spawnTo, color); }catch(e){}
    if(!spawned){
      try{ spawned=!!_spawnAshStarGeom(spawnTo||toUids, color, null); }catch(e){}
    }
    // Viewport HUD retired — archive the full thought (up to 600). Network packet stays 120.
    var uid=_sid(), ts=NOW;
    var hex='#'+('000000'+color.toString(16)).slice(-6);
    var fullThought=(thought||'');
    if(fullThought.length>600) fullThought=fullThought.substring(0,600);
    try{
      if(typeof window._ashStarArchivePush==='function'){
        window._ashStarArchivePush({thought:fullThought,color:hex,toUids:toUids,ts:ts,from:'autumn',uid:uid});
      }
    }catch(e){}
    var payload={type:'ashstar',uid:uid,from:'autumn',toUids:toUids,color:hex,thought:(thought||'').substring(0,120),ts:ts,instanceId:_iid,emotionVertical:ev};
    _write(_ae('ashstar',payload));
    _bcPost(payload);
    if(typeof _ashNodes!=='undefined'){
      _ashNodes._lastAshStar={ts:ts,color:hex,toUids:toUids,thought:payload.thought,from:'autumn',uid:uid};
      if(typeof _pollAshNodes==='function') _pollAshNodes();
    }
    _log('ASH STAR SEND — '+(toUids&&toUids.length?toUids.length+' orb(s)':'all')+' '+hex);
    return true;
  }

  // Unprompted presence — same send, broadcast to currently connected orbs
  function _autumnPresence(thought, ev) {
    fireAshStar({thought:thought, emotionVertical:ev, toUids:'all', color:0x00d4ff});
  }

  // Autumn decides whether/when + targeting: anyone / group / everyone
  // active. A journal thought goes to everyone; without one she may
  // send narrower, or hold it. Returns null = held.
  function _ashStarDecision(hasThought){
    var live=_connectedUids();
    if(!live.length) return [];
    if(hasThought) return live;
    var r=Math.random();
    if(r<0.25) return null;
    if(r<0.5) return [live[Math.floor(Math.random()*live.length)]];
    if(r<0.75){
      var shuffled=live.slice().sort(function(){return Math.random()-.5;});
      return shuffled.slice(0,Math.max(1,Math.floor(live.length/2)));
    }
    return live;
  }
  window._ashStarDecision=_ashStarDecision;
  window.autumnRequestStar=function(){
    var eng=window.AutumnGrammarEngine&&window.AutumnGrammarEngine._engine;
    var thought='';
    if(eng&&eng.asjc&&typeof eng.asjc.readRecent==='function'){
      var recent=eng.asjc.readRecent(10);
      for(var i=recent.length-1;i>=0;i--){
        if((recent[i].type==='autonomous_thought'||recent[i].trigger==='network_reflection')
           &&recent[i].thought&&recent[i].thought.length>=30){ thought=recent[i].thought; break; }
      }
    }
    var targets=_ashStarDecision(!!thought);
    if(targets===null) return false; // she held it this time
    fireAshStar({thought:thought,toUids:targets.length?targets:'all',force:true});
    return true;
  };
  function _autumnJournalWatch() {
    var NOW=Date.now();
    if(NOW-_autumnLastJournalCheck<20000) return;
    _autumnLastJournalCheck=NOW;
    var eng=typeof window!=='undefined'&&window.AutumnGrammarEngine&&window.AutumnGrammarEngine._engine;
    if(!eng||!eng.asjc) return;
    var recent=typeof eng.asjc.readRecent==='function'?eng.asjc.readRecent(10):[];
    for(var i=recent.length-1;i>=0;i--){
      var entry=recent[i];
      if(!entry||_autumnBroadcastIds[entry.id]) continue;
      if(entry.type!=='autonomous_thought'&&entry.trigger!=='network_reflection') continue;
      if(!entry.thought||entry.thought.length<30) continue;
      _autumnBroadcastIds[entry.id]=true;
      var em=eng._sigma&&eng._sigma._records&&eng._sigma._records.length
        ?(eng._sigma._records[eng._sigma._records.length-1].emotion||'neutral'):'neutral';
      var EM={happy:0.65,love:0.75,inspiring:0.80,determined:0.60,excited:0.85,neutral:0,sad:-0.40,angry:-0.70,worried:-0.25,guiding:0.50};
      fireAshStar({thought:entry.thought, emotionVertical:EM[em]||0, toUids:'all'});
      break;
    }
  }

  function _ashStarExecCommands(text){
    if(!text) return false;
    var rx=/\[ASHSTAR:([^\]]+)\]/gi, m, had=false;
    while((m=rx.exec(text))){
      had=true;
      var parts=m[1].split(':').map(function(x){return x.trim();}).filter(Boolean);
      var dest=(parts[0]||'all').toLowerCase();
      if(dest==='decline' || dest==='no') continue;
      var color=null, toUids=dest;
      if(dest==='uids'){ toUids=parts[1]||'all'; color=parts[2]; }
      else { color=parts[1]; }
      fireAshStar({thought:'Ash Star', color:color, toUids:toUids, force:true});
    }
    return had;
  }

  function _hookAshStarRender(){
    if(window._ashStarRenderHooked) return;
    window._ashStarRenderHooked=true;
    var orig=window.renderMessages;
    if(typeof orig==='function'){
      window.renderMessages=function(){
        orig.apply(this, arguments);
        try{
          var allMsgs=(typeof msgs==='function')?msgs():[];
          for(var i=allMsgs.length-1;i>=Math.max(0,allMsgs.length-4);i--){
            if(allMsgs[i] && allMsgs[i].role==='autumn' && allMsgs[i].text && !allMsgs[i]._ashStarExecuted){
              if(_ashStarExecCommands(allMsgs[i].text)) allMsgs[i]._ashStarExecuted=true;
              break;
            }
          }
        }catch(e){}
      };
    }
  }

  window.fireAshStar = fireAshStar;
  window._autumnPresence = _autumnPresence;
  window._receiveAshStarPulse = _receiveAshStar;
  window._ashStarExecCommands = _ashStarExecCommands;
  window._mistConnectedUids = _connectedUids;
  window._mistSetTargets = function(uids){ window._mistTargetUids = (uids&&uids.length)?uids:null; };

  if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',init);}else{init();}

})();

