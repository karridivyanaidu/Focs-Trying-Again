/* ═══════════════════════════════════════════════════
   Orbital Pipeline Deck · script.js
   CS2011 · Plaksha University
═══════════════════════════════════════════════════ */
(function () {
  'use strict';

  /* ── STATE ── */
  const S = {
    instrs: [], pMode: 5, fwd: false, splitReg: true,
    sim: null, simNF: null, simFW: null,
    curCyc: 0, maxCyc: 0,
    autoTmr: null, editIdx: -1
  };

  /* ── INSTRUCTION MODEL ── */
  class Instr {
    constructor(op, rd, rs, rt, off = 0) {
      this.op = op; this.rd = rd || null; this.rs = rs || null;
      this.rt = rt || null; this.off = off;
    }
    str() {
      switch (this.op) {
        case 'LW': return `LW ${this.rd}, ${this.off}(${this.rs})`;
        case 'SW': return `SW ${this.rt}, ${this.off}(${this.rs})`;
        default:   return `${this.op} ${this.rd}, ${this.rs}, ${this.rt}`;
      }
    }
    reads() {
      switch (this.op) {
        case 'LW': return [this.rs].filter(Boolean);
        case 'SW': return [this.rs, this.rt].filter(Boolean);
        default:   return [this.rs, this.rt].filter(Boolean);
      }
    }
    writes()  { return this.op === 'SW' ? null : this.rd; }
    isLoad()  { return this.op === 'LW'; }
  }

  /* ── SIMULATION ENGINE ── */
  function simulate(instrs, pMode, fwd, splitReg) {
    const STAGES = pMode === 5
      ? ['IF', 'ID', 'EX', 'MEM', 'WB']
      : ['IF', 'ID', 'EX', 'MEMWB'];

    const sched = [];

    for (let i = 0; i < instrs.length; i++) {
      const instr  = instrs[i];
      const ifCyc  = i === 0 ? 1 : sched[i - 1].stages.IF + 1;
      const idBase = i === 0 ? ifCyc + 1 : sched[i - 1].stages.ID + 1;

      let stallsNeeded = 0;
      const hazards = [];

      for (const reg of instr.reads()) {
        for (let j = i - 1; j >= 0; j--) {
          const ps = sched[j];
          if (ps.instr.writes() !== reg) continue;

          let extra = 0, forwarded = false, fwdPath = '';

          if (fwd) {
            const prodEX  = ps.stages.EX;
            const prodMEM = pMode === 5 ? ps.stages.MEM : ps.stages.MEMWB;
            if (!ps.instr.isLoad()) {
              extra = Math.max(0, prodEX - idBase);
              if (extra === 0) { forwarded = true; fwdPath = `EX→EX (${reg})`; }
              else {
                extra = Math.max(0, prodMEM - (idBase + 1));
                if (extra <= 0) { extra = 0; forwarded = true; fwdPath = `MEM→EX (${reg})`; }
              }
            } else {
              extra = Math.max(1, prodMEM - idBase);
              forwarded = true; fwdPath = `Load-use fwd (${reg})`;
            }
          } else {
            const prodWB = pMode === 5 ? ps.stages.WB : ps.stages.MEMWB;
            extra = splitReg
              ? Math.max(0, prodWB - idBase)
              : Math.max(0, prodWB + 1 - idBase);
          }

          hazards.push({ producerIdx: j, reg, stallsInserted: extra, forwarded, fwdPath });
          stallsNeeded = Math.max(stallsNeeded, extra);
          break;
        }
      }

      const actualIdCyc = idBase + stallsNeeded;
      const exCyc       = actualIdCyc + 1;
      const stages      = { IF: ifCyc, ID: actualIdCyc, EX: exCyc };
      if (pMode === 5) { stages.MEM = exCyc + 1; stages.WB = exCyc + 2; }
      else             { stages.MEMWB = exCyc + 1; }

      sched.push({ idx: i, instr, stages, stallsNeeded, hazards, STAGES });
    }

    let maxCycle = 0;
    for (const s of sched)
      for (const k in s.stages)
        if (s.stages[k] > maxCycle) maxCycle = s.stages[k];

    return { rows: sched.map(s => ({ ...s })), sched, maxCycle, STAGES };
  }

  /* ── HELPERS ── */
  function totalStalls(sched) { return sched.reduce((a, s) => a + s.stallsNeeded, 0); }

  function allHazards(sched) {
    const out = [];
    for (const s of sched)
      for (const h of s.hazards)
        if (h.stallsInserted > 0 || h.forwarded)
          out.push({ ...h, consIdx: s.idx, consInstr: s.instr });
    return out;
  }

  /* ── RENDER: Pipeline Table ── */
  function renderTable(sim, upTo) {
    if (!sim || !sim.sched.length) return '';
    const { rows } = sim;
    const mc = upTo || sim.maxCycle;

    let h = '<div class="twrap"><table class="ptable"><thead><tr><th>Instruction</th>';
    for (let c = 1; c <= mc; c++)
      h += `<th class="${S.curCyc > 0 && c === S.curCyc ? 'th-act' : ''}">CC${c}</th>`;
    h += '</tr></thead><tbody>';

    for (const row of rows) {
      const hasHz = row.hazards.some(hh => hh.stallsInserted > 0 || hh.forwarded);
      h += `<tr class="${hasHz ? 'row-hz' : ''}">`;
      h += `<td><span class="ilbl" title="${row.instr.str()}">I${row.idx + 1}: ${row.instr.str()}</span></td>`;

      const cm = {};
      const stageDefs = S.pMode === 5
        ? [['IF','IF'],['ID','ID'],['EX','EX'],['MEM','MEM'],['WB','WB']]
        : [['IF','IF'],['ID','ID'],['EX','EX'],['MEMWB','M/W']];

      for (const [sk, sl] of stageDefs) {
        const cyc = row.stages[sk]; if (!cyc) continue;
        let cls = sk === 'MEMWB' ? 'MW' : sk;
        let label = sl;
        let tip = `${row.instr.str()} — ${sk === 'MEMWB' ? 'MEM/WB' : sk}`;
        if (sk === 'EX' && S.fwd) {
          const fh = row.hazards.find(hh => hh.forwarded && hh.stallsInserted === 0);
          if (fh) { cls = 'FWD'; label = 'EX↗'; tip = fh.fwdPath; }
        }
        cm[cyc] = { cls, label, tip };
      }

      const ifC = row.stages.IF, idC = row.stages.ID;
      for (let c = ifC + 1; c < idC; c++)
        cm[c] = { cls: 'STALL', label: 'stall', tip: 'Pipeline stall' };

      for (let c = 1; c <= mc; c++) {
        const act = S.curCyc > 0 && c === S.curCyc;
        const e = cm[c];
        if (e) {
          const dim = upTo < mc && c > upTo;
          const pop = c === upTo ? ' pop' : '';
          h += `<td class="${act ? 'td-act' : ''}"><span class="sc sc-${e.cls}${pop}" title="${e.tip}" style="${dim ? 'opacity:.18' : ''}">${e.label}</span></td>`;
        } else {
          h += `<td class="${act ? 'td-act' : ''}"></td>`;
        }
      }
      h += '</tr>';
    }

    return h + '</tbody></table></div>';
  }

  /* ── RENDER: Hazards ── */
  function renderHazards(sched, instrs) {
    const hz = allHazards(sched);
    if (!hz.length)
      return '<div class="nohz"><span class="nohz-i">✓</span>No RAW hazards — all instructions are independent or have sufficient separation.</div>';

    let h = '<ul class="hzlist">';
    for (const hh of hz) {
      const prod = instrs[hh.producerIdx];
      const isFwdClean = hh.forwarded && hh.stallsInserted === 0;
      const isLU       = hh.forwarded && hh.stallsInserted > 0 && prod.isLoad();
      const cls  = isFwdClean ? 'fwd' : isLU ? 'lu' : 'raw';
      const icon = isFwdClean ? '↗ Forwarded' : isLU ? '⊘ Load-Use' : '⚠ RAW Hazard';
      h += `<li class="hzitem ${cls}">`;
      h += `<div class="hztitle">${icon} — ${hh.reg}</div>`;
      h += `<div class="hzdet">I${hh.producerIdx + 1} writes ${hh.reg} · I${hh.consIdx + 1} reads ${hh.reg}</div>`;
      h += `<div class="hzdet" style="color:var(--ink-4)">${prod.str()} → ${hh.consInstr.str()}</div>`;
      if (hh.stallsInserted > 0)
        h += `<div class="hzst">⏸ ${hh.stallsInserted} stall cycle${hh.stallsInserted > 1 ? 's' : ''} inserted</div>`;
      if (hh.forwarded)
        h += `<div class="hzfw">↗ ${hh.fwdPath}</div>`;
      if (!hh.forwarded && hh.stallsInserted === 0)
        h += `<div style="color:var(--ink-4);font-size:.6rem;margin-top:.1rem">✓ Sufficient separation — no stall needed</div>`;
      h += '</li>';
    }
    return h + '</ul>';
  }

  /* ── RENDER: Forwarding Paths ── */
  function renderFwdPaths(sched, instrs) {
    const paths = [];
    for (const s of sched)
      for (const hh of s.hazards)
        if (hh.forwarded) paths.push({ ...hh, consIdx: s.idx, consInstr: s.instr });
    if (!paths.length) return null;
    return paths.map(pp =>
      `<li class="fitem"><strong>${pp.fwdPath}</strong> · ${pp.reg}: I${pp.producerIdx + 1} → I${pp.consIdx + 1}</li>`
    ).join('');
  }

  /* ── RENDER: Stats (no CPI / IPC) ── */
  function renderStats(sched, maxCycle) {
    const st = totalStalls(sched);
    const hz = allHazards(sched).length;
    $('stcyc').textContent = maxCycle;
    $('stin' ).textContent = sched.length;
    $('stst' ).textContent = st;
    $('sthz' ).textContent = hz;
  }

  /* ── RENDER: Comparison (no CPI / IPC / Speedup) ── */
  function renderCmp() {
    if (!S.simNF || !S.simFW) return;
    const nfc = S.simNF.maxCycle, fwc = S.simFW.maxCycle;
    const nfs = totalStalls(S.simNF.sched), fws = totalStalls(S.simFW.sched);
    $('cmpp').style.display = '';
    $('cmpgrid').innerHTML = `
      <div class="ccol cno">
        <div class="chead">Without Forwarding</div>
        <div class="crow"><span class="ck">Total Cycles</span><span class="cv">${nfc}</span></div>
        <div class="crow"><span class="ck">Stall Cycles</span><span class="cv">${nfs}</span></div>
      </div>
      <div class="ccol cfw">
        <div class="chead">With Forwarding</div>
        <div class="crow"><span class="ck">Total Cycles</span><span class="cv">${fwc}</span></div>
        <div class="crow"><span class="ck">Stall Cycles</span><span class="cv">${fws}</span></div>
      </div>`;
  }

  /* ── SIMULATION CONTROL ── */
  function initSim() {
    S.sim   = simulate(S.instrs, S.pMode, S.fwd,   S.splitReg);
    S.simNF = simulate(S.instrs, S.pMode, false,   S.splitReg);
    S.simFW = simulate(S.instrs, S.pMode, true,    S.splitReg);
    S.maxCyc = S.sim.maxCycle;
  }

  function runAll() {
    if (!S.instrs.length) { setMsg('Add at least one instruction first'); return; }
    stopAuto(); initSim();
    S.curCyc = S.maxCyc;
    refresh(S.maxCyc);
    $('prog').style.width = '100%';
    const st = totalStalls(S.sim.sched);
    setMsg(`Done — ${S.maxCyc} cycles · ${st} stall${st !== 1 ? 's' : ''}`);
  }

  function step() {
    if (!S.instrs.length) { setMsg('Add at least one instruction first'); return; }
    if (!S.sim) { initSim(); S.curCyc = 0; $('statsp').style.display = ''; }
    if (S.curCyc >= S.maxCyc) { setMsg('Complete — press Reset to restart'); return; }
    S.curCyc++;
    refresh(S.curCyc);
    $('prog').style.width = `${(S.curCyc / S.maxCyc) * 100}%`;
    setMsg(`Cycle ${S.curCyc} of ${S.maxCyc}`);
  }

  function startAuto() {
    if (S.autoTmr) { stopAuto(); return; }
    if (!S.instrs.length) { setMsg('Add at least one instruction first'); return; }
    if (!S.sim) { initSim(); S.curCyc = 0; $('statsp').style.display = ''; }
    if (S.curCyc >= S.maxCyc) { S.curCyc = 0; refresh(0); $('prog').style.width = '0%'; }
    $('btnauto').textContent = '⏹ Stop';
    S.autoTmr = setInterval(() => { step(); if (S.curCyc >= S.maxCyc) stopAuto(); },
      parseInt($('spd').value));
  }

  function stopAuto() {
    if (S.autoTmr) { clearInterval(S.autoTmr); S.autoTmr = null; }
    $('btnauto').textContent = '⏩ Auto';
  }

  function reset() {
    stopAuto();
    S.sim = S.simNF = S.simFW = null;
    S.curCyc = S.maxCyc = 0;
    $('tcontent').innerHTML   = idleHTML('⊡', 'Pipeline idle — add instructions,<br>then press <strong>Run</strong> or <strong>Step</strong>');
    $('hzcontent').innerHTML  = '<div class="nohz"><span class="nohz-i">◎</span>No simulation running</div>';
    $('statsp').style.display = 'none';
    $('fwdp'  ).style.display = 'none';
    $('cmpp'  ).style.display = 'none';
    $('tmodebadge').textContent = '';
    $('cdisp').textContent = '0';
    $('prog').style.width  = '0%';
    setMsg('Ready — add instructions and press Run');
  }

  function idleHTML(icon, text) {
    return `<div class="idle-state"><div class="idle-icon">${icon}</div><div class="idle-text">${text}</div></div>`;
  }

  function refresh(upTo) {
    $('tcontent').innerHTML  = renderTable(S.sim, upTo);
    $('hzcontent').innerHTML = renderHazards(S.sim.sched, S.instrs);
    $('statsp').style.display = '';
    renderStats(S.sim.sched, S.sim.maxCycle);
    renderCmp();
    $('tmodebadge').textContent = `${S.pMode}-Stage · ${S.fwd ? 'Fwd ON' : 'No Fwd'} · Split ${S.splitReg ? 'ON' : 'OFF'}`;
    $('cdisp').textContent = upTo;
    $('leg-fwd').style.display = S.fwd ? '' : 'none';
    const fp = S.fwd ? renderFwdPaths(S.sim.sched, S.instrs) : null;
    if (fp) { $('fwdp').style.display = ''; $('fwdlist').innerHTML = fp; }
    else      $('fwdp').style.display = 'none';
  }

  /* ── INSTRUCTION EDITOR ── */
  function buildRegOptions(sel, chosen) {
    sel.innerHTML = '';
    for (let r = 0; r <= 9; r++) {
      const o = document.createElement('option');
      o.value = o.textContent = `R${r}`;
      if (`R${r}` === chosen) o.selected = true;
      sel.appendChild(o);
    }
  }

  ['selrd','selrs','selrt'].forEach(id => buildRegOptions($(id), 'R0'));

  function updateForm() {
    const op = $('selop').value;
    const sh = (id, v) => $(id).style.display = v ? '' : 'none';
    if (['ADD','SUB','MUL','AND','OR'].includes(op)) {
      sh('grd',1); sh('grs',1); sh('grt',1); sh('goff',0);
      $('lrd').textContent = 'Rd'; $('lrs').textContent = 'Rs'; $('lrt').textContent = 'Rt';
    } else if (op === 'LW') {
      sh('grd',1); sh('grs',1); sh('grt',0); sh('goff',1);
      $('lrd').textContent = 'Rd'; $('lrs').textContent = 'Base';
    } else if (op === 'SW') {
      sh('grd',0); sh('grs',1); sh('grt',1); sh('goff',1);
      $('lrs').textContent = 'Base'; $('lrt').textContent = 'Data';
    }
  }

  function mkInstr() {
    const op  = $('selop').value;
    const off = parseInt($('seloff').value) || 0;
    return new Instr(op, op === 'SW' ? null : $('selrd').value,
      $('selrs').value, op === 'LW' ? null : $('selrt').value, off);
  }

  function addInstr() {
    if (S.instrs.length >= 10) { setMsg('Maximum 10 instructions'); return; }
    S.instrs.push(mkInstr()); renderIList(); reset();
  }

  function updInstr() {
    if (S.editIdx < 0) return;
    S.instrs[S.editIdx] = mkInstr();
    cancelEdit(); renderIList(); reset();
  }

  function delInstr(idx) {
    S.instrs.splice(idx, 1);
    if (S.editIdx === idx) cancelEdit();
    else if (S.editIdx > idx) S.editIdx--;
    renderIList(); reset();
  }

  function startEdit(idx) {
    S.editIdx = idx;
    const instr = S.instrs[idx];
    $('selop').value = instr.op; updateForm();
    buildRegOptions($('selrd'), instr.rd || 'R0');
    buildRegOptions($('selrs'), instr.rs || 'R0');
    buildRegOptions($('selrt'), instr.rt || 'R0');
    $('seloff').value = instr.off;
    $('ebanner').style.display = '';
    $('eidx').textContent = idx + 1;
    $('btnadd').style.display = 'none';
    $('btnupd').style.display = '';
    $('btncan').style.display = '';
    renderIList();
  }

  function cancelEdit() {
    S.editIdx = -1;
    $('ebanner').style.display = 'none';
    $('btnadd').style.display = '';
    $('btnupd').style.display = 'none';
    $('btncan').style.display = 'none';
    renderIList();
  }

  function renderIList() {
    const l = $('ilist');
    if (!S.instrs.length) {
      l.innerHTML = `<li style="color:var(--ink-4);font-size:.65rem;text-align:center;padding:.65rem;font-family:'IBM Plex Mono',monospace">No instructions yet</li>`;
      $('icnt').textContent = '0 / 10'; return;
    }
    l.innerHTML = S.instrs.map((ins, i) => `
      <li class="iitem ${S.editIdx === i ? 'editing' : ''}">
        <span class="inum">I${i + 1}</span>
        <span class="itxt">${ins.str()}</span>
        <div class="iact">
          <button class="icon-btn"     onclick="startEdit(${i})" title="Edit">✏</button>
          <button class="icon-btn del" onclick="delInstr(${i})"  title="Delete">✕</button>
        </div>
      </li>`).join('');
    $('icnt').textContent = `${S.instrs.length} / 10`;
  }

  window.startEdit = startEdit;
  window.delInstr  = delInstr;

  /* ── CONFIG INFO ── */
  function updateCfgInfo() {
    const el = $('cfg-info');
    if (S.fwd) {
      el.textContent = 'EX→EX: 0 stalls · Load-use (LW): 1 stall';
      el.className = 'cfg-note blue';
    } else {
      const n = S.pMode === 5 ? (S.splitReg ? 2 : 3) : (S.splitReg ? 1 : 2);
      el.textContent = `No-fwd${S.splitReg ? '+split' : ''}: ${n} stall${n !== 1 ? 's' : ''} per ALU-RAW pair`;
      el.className = 'cfg-note amber';
    }
  }

  /* ── LEGEND + HEADER STAGES ── */
  function updateLegend() {
    const is5 = S.pMode === 5;
    const d = $('leg-mem-dot'), l = $('leg-mem-lbl'), wb = $('leg-wb');
    if (is5) { d.textContent = 'MEM'; d.className = 'chip chip-MEM'; l.textContent = 'Memory';  wb.style.display = ''; }
    else     { d.textContent = 'M/W'; d.className = 'chip chip-MW';  l.textContent = 'MEM/WB'; wb.style.display = 'none'; }
  }

  function updateHdrStages() {
    const stages = S.pMode === 5
      ? [['IF','IF'],['ID','ID'],['EX','EX'],['MEM','MEM'],['WB','WB']]
      : [['IF','IF'],['ID','ID'],['EX','EX'],['MW','M/W']];
    $('hdr-stages').innerHTML = stages.map(([s, l]) =>
      `<div class="hstage" data-s="${s}">${l}</div>`).join('');
  }

  /* ── WIRING ── */
  function $(id) { return document.getElementById(id); }
  function setMsg(m) { $('smsg').textContent = m; }

  $('btnadd' ).addEventListener('click', addInstr);
  $('btnupd' ).addEventListener('click', updInstr);
  $('btncan' ).addEventListener('click', cancelEdit);
  $('btnrun' ).addEventListener('click', runAll);
  $('btnstep').addEventListener('click', () => { stopAuto(); step(); });
  $('btnrst' ).addEventListener('click', reset);
  $('btnauto').addEventListener('click', startAuto);
  $('selop'  ).addEventListener('change', updateForm);

  document.querySelectorAll('input[name="pm"]').forEach(r => {
    r.addEventListener('change', () => {
      S.pMode = parseInt(r.value);
      updateLegend(); updateHdrStages(); updateCfgInfo(); reset();
    });
  });

  $('fwdt'  ).addEventListener('change', e => { S.fwd      = e.target.checked; updateCfgInfo(); reset(); });
  $('splitt').addEventListener('change', e => { S.splitReg = e.target.checked; updateCfgInfo(); reset(); });

  $('spd').addEventListener('input', e => {
    $('spdv').textContent = e.target.value + 'ms';
    if (S.autoTmr) { stopAuto(); startAuto(); }
  });

  ['selop','selrd','selrs','selrt','seloff'].forEach(id => {
    $(id).addEventListener('keydown', e => {
      if (e.key === 'Enter') { if (S.editIdx >= 0) updInstr(); else addInstr(); }
    });
  });

  /* ── INIT ── */
  updateForm();
  updateHdrStages();
  updateLegend();
  updateCfgInfo();
  renderIList();
  setMsg('Ready — add instructions and press Run or Step');

})();