// ============================================================
// Émulateur pédagogique MOS 6502
// ============================================================

// ── État ──────────────────────────────────────────────────
let regs = { A: 0, X: 0, Y: 0, SP: 0xFF, PC: 0x0600 };
let fl   = { N: 0, V: 0, B: 0, D: 0, I: 0, Z: 0, C: 0 };
let mem  = new Uint8Array(65536);

let code = [], labels = {}, callStack = [];
let lineIdx = 0, halted = false, instrCount = 0;
let breakpoints = new Set();

// ── Utilitaires ───────────────────────────────────────────
function h(v, n) { return v.toString(16).toUpperCase().padStart(n, '0'); }

function setNZ(v) {
    v &= 0xFF;
    fl.Z = v === 0 ? 1 : 0;
    fl.N = (v & 0x80) ? 1 : 0;
    return v;
}

function push8(v) {
    mem[0x100 + regs.SP] = v & 0xFF;
    regs.SP = (regs.SP - 1) & 0xFF;
}

function pop8() {
    regs.SP = (regs.SP + 1) & 0xFF;
    return mem[0x100 + regs.SP];
}

// ── Affichage ─────────────────────────────────────────────
function render() {
    const R = regs, F = fl;
    const s = (id, t) => document.getElementById(id).textContent = t;

    s('regA',    '$' + h(R.A,  2)); s('regAdec',   R.A);
    s('regX',    '$' + h(R.X,  2)); s('regXdec',   R.X);
    s('regY',    '$' + h(R.Y,  2)); s('regYdec',   R.Y);
    s('regSP',   '$' + h(R.SP, 2)); s('regSPdec',  R.SP);
    s('regPC',   '$' + h(R.PC, 4)); s('regPCdec',  R.PC);
    s('instrCount', instrCount);

    for (const f of ['N','V','B','D','I','Z','C']) {
        const el = document.getElementById('flag' + f);
        el.textContent = F[f];
        el.className = 'fb' + (F[f] ? ' on' : '');
    }

    renderMem();
}

function renderMem() {
    const view = document.getElementById('memView');
    view.innerHTML = '<div class="mrow hdr"><span class="ma">Adresse</span><span class="mv">Hex</span><span class="md">Dec</span></div>';
    let shown = 0;
    for (let i = 0; i < 65536 && shown < 32; i++) {
        if (mem[i] !== 0 || i < 8) {
            const d = document.createElement('div');
            d.className = 'mrow';
            d.innerHTML = `<span class="ma">$${h(i,4)}</span><span class="mv">$${h(mem[i],2)}</span><span class="md">${mem[i]}</span>`;
            view.appendChild(d);
            shown++;
        }
    }
}

// ── Parser ────────────────────────────────────────────────
function parseVal(s) {
    s = s.trim();
    if (s.startsWith('$'))              return parseInt(s.slice(1), 16);
    if (s.startsWith('%'))              return parseInt(s.slice(1), 2);
    if (/^0[xX]/.test(s))              return parseInt(s.slice(2), 16);
    if (/^\d+$/.test(s))               return parseInt(s, 10);
    throw new Error(`Valeur invalide: "${s}"`);
}

function parseArg(s) {
    s = s.trim();
    if (!s || s.toUpperCase() === 'A') return { mode: 'acc' };
    if (s.startsWith('#'))             return { mode: 'imm', val: parseVal(s.slice(1)) & 0xFF };

    let m;
    if ((m = s.match(/^\(\s*(.+?)\s*,\s*X\s*\)$/i))) {
        const val = parseVal(m[1]);
        return { mode: 'indX', val };
    }
    if ((m = s.match(/^\(\s*(.+?)\s*\)\s*,\s*Y$/i))) {
        const val = parseVal(m[1]);
        return { mode: 'indY', val };
    }
    if ((m = s.match(/^\(\s*(.+?)\s*\)$/i))) {
        const val = parseVal(m[1]);
        return { mode: 'ind', val };
    }
    if ((m = s.match(/^(.+?)\s*,\s*X$/i))) {
        try { const val = parseVal(m[1]); return { mode: val <= 0xFF ? 'zpX' : 'absX', val }; } catch(e) {}
    }
    if ((m = s.match(/^(.+?)\s*,\s*Y$/i))) {
        try { const val = parseVal(m[1]); return { mode: val <= 0xFF ? 'zpY' : 'absY', val }; } catch(e) {}
    }

    try {
        const val = parseVal(s);
        return { mode: val <= 0xFF ? 'zp' : 'abs', val };
    } catch(e) {
        return { mode: 'lbl', lbl: s.toUpperCase() };
    }
}

function parseSource(src) {
    const lines  = src.split('\n');
    const instrs = [];
    const lblMap = {};
    let   orgPC  = 0x0600;

    for (let i = 0; i < lines.length; i++) {
        let ln = lines[i].split(';')[0].trim();
        if (!ln) continue;

        let lbl = null;
        const lm = ln.match(/^([A-Za-z_][A-Za-z0-9_]*):/);
        if (lm) {
            lbl = lm[1].toUpperCase();
            ln  = ln.slice(lm[0].length).trim();
        }

        if (/^ORG\s+/i.test(ln)) {
            try { orgPC = parseVal(ln.slice(3).trim()); } catch(e) {}
            if (lbl) lblMap[lbl] = instrs.length;
            continue;
        }

        if (lbl && !ln) { lblMap[lbl] = instrs.length; continue; }
        if (!ln) continue;

        const sp  = ln.search(/\s/);
        const op  = (sp < 0 ? ln : ln.slice(0, sp)).toUpperCase();
        const arg = sp < 0 ? '' : ln.slice(sp + 1).trim();

        if (lbl) lblMap[lbl] = instrs.length;
        instrs.push({ lineNum: i + 1, op, argStr: arg });
    }

    return { instrs, lblMap, orgPC };
}

// ── Résolution mémoire ────────────────────────────────────
function rdMem(arg) {
    const M = mem, R = regs;
    switch (arg.mode) {
        case 'imm':  return arg.val;
        case 'zp':   return M[arg.val];
        case 'abs':  return M[arg.val & 0xFFFF];
        case 'zpX':  return M[(arg.val + R.X) & 0xFF];
        case 'zpY':  return M[(arg.val + R.Y) & 0xFF];
        case 'absX': return M[(arg.val + R.X) & 0xFFFF];
        case 'absY': return M[(arg.val + R.Y) & 0xFFFF];
        case 'indX': { const a = (arg.val + R.X) & 0xFF; return M[M[a] | (M[(a+1)&0xFF] << 8)]; }
        case 'indY': { const a = M[arg.val] | (M[(arg.val+1)&0xFF] << 8); return M[(a + R.Y) & 0xFFFF]; }
        default: throw new Error(`Mode non lisible: ${arg.mode}`);
    }
}

function getAddr(arg) {
    const M = mem, R = regs;
    switch (arg.mode) {
        case 'zp':   return arg.val;
        case 'abs':  return arg.val & 0xFFFF;
        case 'zpX':  return (arg.val + R.X) & 0xFF;
        case 'zpY':  return (arg.val + R.Y) & 0xFF;
        case 'absX': return (arg.val + R.X) & 0xFFFF;
        case 'absY': return (arg.val + R.Y) & 0xFFFF;
        case 'indX': { const a = (arg.val + R.X) & 0xFF; return M[a] | (M[(a+1)&0xFF] << 8); }
        case 'indY': { const a = M[arg.val] | (M[(arg.val+1)&0xFF] << 8); return (a + R.Y) & 0xFFFF; }
        case 'ind':  return M[arg.val] | (M[(arg.val+1)&0xFFFF] << 8);
        default: throw new Error(`Mode non adressable: ${arg.mode}`);
    }
}

function wrMem(arg, val) {
    mem[getAddr(arg)] = val & 0xFF;
}

// ── Exécution d'une instruction ───────────────────────────
function exec(instr) {
    const { op, argStr, lineNum } = instr;
    const R = regs, F = fl;

    let arg;
    try {
        arg = argStr ? parseArg(argStr) : { mode: 'acc' };
    } catch(e) {
        throw new Error(`Ligne ${lineNum}: ${e.message}`);
    }

    const v   = ()  => rdMem(arg);
    const lbl = ()  => {
        if (arg.mode !== 'lbl') throw new Error('Cette instruction nécessite un label');
        const idx = labels[arg.lbl];
        if (idx === undefined) throw new Error(`Label inconnu: "${arg.lbl}"`);
        return idx;
    };
    const br  = (c) => c ? { jump: lbl() } : null;

    try {
        switch (op) {
            // ── Chargement ──
            case 'LDA': R.A = setNZ(v()); break;
            case 'LDX': R.X = setNZ(v()); break;
            case 'LDY': R.Y = setNZ(v()); break;

            // ── Écriture mémoire ──
            case 'STA': wrMem(arg, R.A); break;
            case 'STX': wrMem(arg, R.X); break;
            case 'STY': wrMem(arg, R.Y); break;

            // ── Transfert registres ──
            case 'TAX': R.X = setNZ(R.A);  break;
            case 'TAY': R.Y = setNZ(R.A);  break;
            case 'TXA': R.A = setNZ(R.X);  break;
            case 'TYA': R.A = setNZ(R.Y);  break;
            case 'TSX': R.X = setNZ(R.SP); break;
            case 'TXS': R.SP = R.X & 0xFF; break;

            // ── Arithmétique ──
            case 'ADC': {
                const x = v(), r = R.A + x + F.C;
                F.C = r > 0xFF ? 1 : 0;
                F.V = (~(R.A ^ x) & (R.A ^ r) & 0x80) ? 1 : 0;
                R.A = setNZ(r);
                break;
            }
            case 'SBC': {
                const x = v(), r = R.A - x - (1 - F.C);
                F.C = r >= 0 ? 1 : 0;
                F.V = ((R.A ^ x) & (R.A ^ r) & 0x80) ? 1 : 0;
                R.A = setNZ(r);
                break;
            }

            // ── Incrément / Décrément ──
            case 'INX': R.X = setNZ((R.X + 1) & 0xFF); break;
            case 'INY': R.Y = setNZ((R.Y + 1) & 0xFF); break;
            case 'DEX': R.X = setNZ((R.X - 1) & 0xFF); break;
            case 'DEY': R.Y = setNZ((R.Y - 1) & 0xFF); break;
            case 'INC': { const a = getAddr(arg); mem[a] = setNZ((mem[a] + 1) & 0xFF); break; }
            case 'DEC': { const a = getAddr(arg); mem[a] = setNZ((mem[a] - 1) & 0xFF); break; }

            // ── Logique ──
            case 'AND': R.A = setNZ(R.A & v()); break;
            case 'ORA': R.A = setNZ(R.A | v()); break;
            case 'EOR': R.A = setNZ(R.A ^ v()); break;
            case 'BIT': {
                const x = v();
                F.Z = (R.A & x) === 0 ? 1 : 0;
                F.N = (x & 0x80) ? 1 : 0;
                F.V = (x & 0x40) ? 1 : 0;
                break;
            }

            // ── Comparaison ──
            case 'CMP': { const x = v(), r = R.A - x; F.C = R.A >= x ? 1:0; F.Z = r===0?1:0; F.N=(r&0x80)?1:0; break; }
            case 'CPX': { const x = v(), r = R.X - x; F.C = R.X >= x ? 1:0; F.Z = r===0?1:0; F.N=(r&0x80)?1:0; break; }
            case 'CPY': { const x = v(), r = R.Y - x; F.C = R.Y >= x ? 1:0; F.Z = r===0?1:0; F.N=(r&0x80)?1:0; break; }

            // ── Décalages ──
            case 'ASL':
                if (arg.mode === 'acc') { F.C=(R.A&0x80)?1:0; R.A=setNZ((R.A<<1)&0xFF); }
                else { const a=getAddr(arg); F.C=(mem[a]&0x80)?1:0; mem[a]=setNZ((mem[a]<<1)&0xFF); }
                break;
            case 'LSR':
                if (arg.mode === 'acc') { F.C=R.A&1; R.A=setNZ(R.A>>>1); }
                else { const a=getAddr(arg); F.C=mem[a]&1; mem[a]=setNZ(mem[a]>>>1); }
                break;
            case 'ROL':
                if (arg.mode === 'acc') { const c=(R.A&0x80)?1:0; R.A=setNZ(((R.A<<1)|F.C)&0xFF); F.C=c; }
                else { const a=getAddr(arg); const c=(mem[a]&0x80)?1:0; mem[a]=setNZ(((mem[a]<<1)|F.C)&0xFF); F.C=c; }
                break;
            case 'ROR':
                if (arg.mode === 'acc') { const c=R.A&1; R.A=setNZ(((R.A>>>1)|(F.C<<7))&0xFF); F.C=c; }
                else { const a=getAddr(arg); const c=mem[a]&1; mem[a]=setNZ(((mem[a]>>>1)|(F.C<<7))&0xFF); F.C=c; }
                break;

            // ── Branchements conditionnels ──
            case 'BEQ': return br(F.Z === 1);
            case 'BNE': return br(F.Z === 0);
            case 'BCC': return br(F.C === 0);
            case 'BCS': return br(F.C === 1);
            case 'BMI': return br(F.N === 1);
            case 'BPL': return br(F.N === 0);
            case 'BVC': return br(F.V === 0);
            case 'BVS': return br(F.V === 1);

            // ── Sauts ──
            case 'JMP': return { jump: lbl() };

            case 'JSR': {
                const idx = lbl();
                callStack.push(lineIdx + 1);
                return { jump: idx };
            }
            case 'RTS':
                if (callStack.length === 0) return { halt: true };
                return { jump: callStack.pop() };

            // ── Pile ──
            case 'PHA': push8(R.A); break;
            case 'PLA': R.A = setNZ(pop8()); break;
            case 'PHX': push8(R.X); break;
            case 'PLX': R.X = setNZ(pop8()); break;
            case 'PHY': push8(R.Y); break;
            case 'PLY': R.Y = setNZ(pop8()); break;
            case 'PHP': push8((F.N<<7)|(F.V<<6)|0x20|(F.B<<4)|(F.D<<3)|(F.I<<2)|(F.Z<<1)|F.C); break;
            case 'PLP': {
                const p = pop8();
                F.N=(p>>7)&1; F.V=(p>>6)&1; F.B=(p>>4)&1;
                F.D=(p>>3)&1; F.I=(p>>2)&1; F.Z=(p>>1)&1; F.C=p&1;
                break;
            }

            // ── Flags ──
            case 'CLC': F.C=0; break; case 'SEC': F.C=1; break;
            case 'CLI': F.I=0; break; case 'SEI': F.I=1; break;
            case 'CLD': F.D=0; break; case 'SED': F.D=1; break;
            case 'CLV': F.V=0; break;

            case 'NOP': break;
            case 'BRK': return { halt: true };

            default:
                throw new Error(`Instruction inconnue: "${op}"`);
        }
    } catch(e) {
        if (e.message.startsWith('Ligne ')) throw e;
        throw new Error(`Ligne ${lineNum}: ${e.message}`);
    }

    return null;
}

// ── Fonctions principales ─────────────────────────────────
function assemble() {
    const src = document.getElementById('codeEditor').value;
    try {
        const r = parseSource(src);
        code   = r.instrs;
        labels = r.lblMap;
        regs.PC = r.orgPC;
        hideError();
        return true;
    } catch(e) {
        showError(e.message);
        return false;
    }
}

function assembleAndRun() {
    resetEmulator();
    if (!assemble() || code.length === 0) { if(code.length===0) showError('Aucune instruction trouvée !'); return; }

    setStatus('Exécution...');
    let iters = 0;

    while (lineIdx < code.length) {
        const instr = code[lineIdx];

        if (breakpoints.has(instr.lineNum)) {
            highlightLine(instr.lineNum);
            setStatus('Breakpoint — ligne ' + instr.lineNum);
            halted = true;
            render();
            return;
        }

        let result;
        try { result = exec(instr); }
        catch(e) { showError(e.message); render(); return; }

        instrCount++;
        regs.PC = (regs.PC + 1) & 0xFFFF;

        if (result && result.halt)            { halted = true; setStatus('Arrêté (BRK)'); break; }
        if (result && result.jump !== undefined) lineIdx = result.jump;
        else                                     lineIdx++;

        if (++iters > 100000) { showError('Boucle infinie détectée (> 100 000 instructions)'); render(); return; }
    }

    if (!halted) setStatus('Terminé');
    highlightLine(halted && code[lineIdx] ? code[lineIdx].lineNum : 0);
    render();
}

function stepExecution() {
    if (code.length === 0) {
        if (!assemble() || code.length === 0) return;
        lineIdx = 0; halted = false;
    }

    // Si arrêté sur BRK, passer à l'instruction suivante
    if (halted && code[lineIdx] && code[lineIdx].op === 'BRK') {
        lineIdx++; halted = false;
    } else {
        halted = false;
    }

    if (lineIdx >= code.length) { setStatus('Programme terminé'); highlightLine(0); return; }

    const instr = code[lineIdx];
    highlightLine(instr.lineNum);

    let result;
    try { result = exec(instr); }
    catch(e) { showError(e.message); render(); return; }

    instrCount++;
    regs.PC = (regs.PC + 1) & 0xFFFF;

    if (result && result.halt) {
        halted = true;
        setStatus('Arrêté (BRK) — ligne ' + instr.lineNum);
        render();
        return;
    }

    if (result && result.jump !== undefined) lineIdx = result.jump;
    else                                     lineIdx++;

    if (lineIdx < code.length) {
        highlightLine(code[lineIdx].lineNum);
        setStatus('Prochaine ligne: ' + code[lineIdx].lineNum);
    } else {
        setStatus('Programme terminé');
        highlightLine(0);
    }

    render();
}

function resetEmulator() {
    regs = { A: 0, X: 0, Y: 0, SP: 0xFF, PC: 0x0600 };
    fl   = { N: 0, V: 0, B: 0, D: 0, I: 0, Z: 0, C: 0 };
    mem  = new Uint8Array(65536);
    code = []; labels = {}; callStack = [];
    lineIdx = 0; halted = false; instrCount = 0;

    setStatus('Arrêté');
    document.getElementById('currentLine').textContent = '-';
    document.getElementById('instrCount').textContent  = '0';
    highlightLine(0);
    hideError();
    render();
}

// ── Numéros de ligne & Breakpoints ────────────────────────
function updateLineNumbers() {
    const ta = document.getElementById('codeEditor');
    const ln = document.getElementById('lineNumbers');
    ln.innerHTML = '';
    ta.value.split('\n').forEach((_, i) => {
        const n = i + 1;
        const d = document.createElement('div');
        d.className = 'line-number' + (breakpoints.has(n) ? ' breakpoint' : '');
        d.id = 'ln-' + n;
        const dot = document.createElement('span');
        dot.className = 'breakpoint-dot';
        if (breakpoints.has(n)) dot.style.display = 'inline-block';
        d.appendChild(document.createTextNode(n));
        d.appendChild(dot);
        ln.appendChild(d);
    });
}

function highlightLine(lineNum) {
    document.querySelectorAll('.line-number.current').forEach(e => e.classList.remove('current'));
    document.getElementById('currentLine').textContent = lineNum || '-';

    const marker = document.getElementById('lineMarker');
    if (!lineNum) { marker.style.display = 'none'; return; }

    const el = document.getElementById('ln-' + lineNum);
    if (el) {
        el.classList.add('current');
        const lh = 22;
        marker.style.top    = ((lineNum - 1) * lh + 10) + 'px';
        marker.style.height = lh + 'px';
        marker.style.display = 'block';

        const ta = document.getElementById('codeEditor');
        const vis = Math.floor(ta.clientHeight / lh);
        ta.scrollTop = Math.max(0, (lineNum - 1 - Math.floor(vis / 2)) * lh);
        syncScroll();
    }
}

function syncScroll() {
    const ta = document.getElementById('codeEditor');
    document.getElementById('lineNumbers').scrollTop = ta.scrollTop;
}

function setupBreakpoints() {
    document.getElementById('lineNumbers').addEventListener('click', e => {
        const el = e.target.closest('.line-number');
        if (!el) return;
        const n = parseInt(el.childNodes[0].textContent);
        if (isNaN(n)) return;
        const dot = el.querySelector('.breakpoint-dot');
        if (breakpoints.has(n)) {
            breakpoints.delete(n);
            el.classList.remove('breakpoint');
            if (dot) dot.style.display = 'none';
        } else {
            breakpoints.add(n);
            el.classList.add('breakpoint');
            if (dot) dot.style.display = 'inline-block';
        }
    });
}

// ── Helpers UI ────────────────────────────────────────────
function setStatus(t) { document.getElementById('status').textContent = t; }
function showError(m) { const e = document.getElementById('error'); e.textContent = '❌ ' + m; e.classList.add('show'); }
function hideError()  { document.getElementById('error').classList.remove('show'); }

// ── Thème ─────────────────────────────────────────────────
function setTheme(name) {
    document.documentElement.setAttribute('data-theme', name);
    localStorage.setItem('theme', name);
}

// ── Exemple pédagogique ───────────────────────────────────
const EXAMPLE = `; Leçon 1 — Registres et mémoire
; =================================
; Le 6502 a 3 registres généraux : A, X, Y
;   #  = valeur immédiate
;   $  = hexadécimal
;   BRK = pause (observe les registres !)

        ORG $0600

START:
        LDA #$05        ; A = 5
        BRK             ; ⏸ Pause — regarde A !

        LDX #$0A        ; X = 10
        LDY #$03        ; Y = 3
        BRK             ; ⏸ Pause — regarde X et Y !

        STA $00         ; Écrit A à l'adresse $0000
        STX $01         ; Écrit X à l'adresse $0001
        BRK             ; ⏸ Pause — regarde la mémoire !

        LDA $01         ; A = mémoire[$01]  →  A = $0A
        BRK             ; ⏸ A a changé !

        ; Exemple de boucle : X compte de 3 à 0
        LDX #$03
BOUCLE:
        DEX             ; X = X - 1
        BNE BOUCLE      ; si X ≠ 0, recommencer
        BRK             ; ⏸ X vaut 0, Z=1

FIN:
        BRK`;

function loadExample() {
    document.getElementById('codeEditor').value = EXAMPLE;
    updateLineNumbers();
    resetEmulator();
}

// ── Initialisation ────────────────────────────────────────
document.getElementById('codeEditor').value = EXAMPLE;
document.getElementById('codeEditor').addEventListener('input',  updateLineNumbers);
document.getElementById('codeEditor').addEventListener('scroll', syncScroll);

render();
updateLineNumbers();
setupBreakpoints();
syncScroll();
