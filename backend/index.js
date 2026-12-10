import { http } from '@google-cloud/functions-framework';
import crypto from 'node:crypto';

const B = process.env.FEEGOW_BASE || 'https://api.feegow.com/v1/api';
const ORIGIN = process.env.ALLOW_ORIGIN || 'https://glacortejf.github.io';
const CODES = String(process.env.SAMIA_CODES || '').split(',').map(x => x.trim()).filter(Boolean).map(x => { const i = x.indexOf(':'); return [x.slice(0, i), x.slice(i + 1)]; });
const KEY = crypto.createHash('sha256').update(String(process.env.SAMIA_CODES || '') + String(process.env.FEEGOW_TOKEN || '')).digest();
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const b64 = b => Buffer.from(b).toString('base64url');
const sign = o => { const p = b64(JSON.stringify(o)); return p + '.' + b64(crypto.createHmac('sha256', KEY).update(p).digest()); };
const verify = t => { try { const [p, m] = String(t).split('.'); const ok = crypto.timingSafeEqual(Buffer.from(m, 'base64url'), crypto.createHmac('sha256', KEY).update(p).digest()); if (!ok) return null; const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.e > Date.now() ? o : null; } catch (e) { return null; } };
const tries = new Map();
const z = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
const strip = (h, n) => String(h == null ? '' : h).replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\n{2,}/g, '\n').trim().slice(0, n || 6000);
const kind = t => { t = String(t || '').toLowerCase(); return t.startsWith('evolu') ? 'evolucao' : t.startsWith('procedimento') ? 'procedimento' : t.startsWith('enfermagem') ? 'enfermagem' : t.startsWith('prescri') ? 'prescricao' : t.startsWith('importado') ? 'importado' : t.startsWith('pedido') ? 'exame' : 'outro'; };
const iso = d => d.toISOString().slice(0, 10);
const br = s => s.slice(8, 10) + '-' + s.slice(5, 7) + '-' + s.slice(0, 4);
async function g(path) {
  try {
    const r = await fetch(B + path, { headers: { 'x-access-token': process.env.FEEGOW_TOKEN }, signal: AbortSignal.timeout(25000) });
    const t = await r.text();
    try { return { s: r.status, j: JSON.parse(t) }; } catch (e) { return { s: r.status, j: null }; }
  } catch (e) { return { s: 0, j: null }; }
}
const flat = o => { const r = {}; Object.keys(o || {}).forEach(k => { const v = o[k]; if (v == null || typeof v === 'object') return; r[k] = strip(v, 400); }); return r; };

http('helloHttp', async (req, res) => {
  const origin = req.headers.origin;
  res.set({ 'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Headers': 'Content-Type, X-Samia-Token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Cache-Control': 'no-store', 'Vary': 'Origin', 'X-Content-Type-Options': 'nosniff' });
  if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
  if (origin && origin !== ORIGIN) { res.status(403).json({ erro: 'origem' }); return; }
  const path = req.path.replace(/\/+$/, '') || '/';
  try {
    if (path === '/login' && req.method === 'POST') {
      const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
      const w = tries.get(ip) || { n: 0, t: Date.now() };
      if (Date.now() - w.t > 600000) { w.n = 0; w.t = Date.now(); }
      if (w.n >= 8) { res.status(429).json({ erro: 'tentativas' }); return; }
      let b = {};
      try { b = typeof req.body === 'object' && req.body ? req.body : JSON.parse(String(req.rawBody || '{}')); } catch (e) { }
      const hit = CODES.find(c => crypto.timingSafeEqual(sha(c[0]), sha(b.code || '')));
      if (!hit) { w.n++; tries.set(ip, w); console.log(JSON.stringify({ ev: 'login_falhou' })); res.status(401).json({ erro: 'codigo' }); return; }
      const exp = Date.now() + 8 * 3600000;
      console.log(JSON.stringify({ ev: 'login', quem: hit[1] }));
      res.json({ token: sign({ n: hit[1], e: exp }), nome: hit[1], exp });
      return;
    }
    const me = verify(req.headers['x-samia-token']);
    if (!me) { res.status(401).json({ erro: 'sessao' }); return; }

    if (path === '/patients') {
      const q = String(req.query.q || '').trim();
      const ws = z(q);
      if (q.length < 3 || !ws.length) { res.json({ itens: [], aviso: 'curto' }); return; }
      const itens = [];
      for (let off = 0; off < 300 && itens.length < 15; off += 100) {
        const r = await g('/patient/list?nome=' + encodeURIComponent(q) + '&offset=' + off + '&limit=100');
        const c = (r.j && r.j.content) || [];
        c.forEach(p => { const f = z(p.nome); if (ws.every(w => f.some(x => x.startsWith(w)))) itens.push({ id: p.patient_id, nome: p.nome, nasc: p.nascimento || null }); });
        if (c.length < 100) break;
      }
      console.log(JSON.stringify({ ev: 'busca', quem: me.n, achados: itens.length }));
      res.json({ itens: itens.slice(0, 15) });
      return;
    }

    if (path === '/agenda') {
      const hoje = new Date(Date.now() - 3 * 3600000);
      let d = String(req.query.d || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) d = iso(hoje);
      let r = null, usado = '';
      for (const [nome, f] of [['iso', x => x], ['br', br]]) {
        r = await g('/appoints/search?data_start=' + f(d) + '&data_end=' + f(d));
        usado = nome;
        if (r.j && r.j.success) break;
      }
      const ok = r && r.j && r.j.success && Array.isArray(r.j.content);
      if (req.query.keys) { res.json({ st: r && r.s, ok, formato: usado, n: ok ? r.j.content.length : null, keys: ok && r.j.content[0] ? Object.keys(r.j.content[0]) : [], top: r && r.j ? Object.keys(r.j) : [] }); return; }
      if (!ok) { res.json({ itens: null, st: r && r.s }); return; }
      const pick = (o, re) => { const k = Object.keys(o).find(x => re.test(x) && o[x] != null && typeof o[x] !== 'object' && String(o[x]).trim() !== '' && !/^\d+$/.test(String(o[x]).trim())); return k ? strip(o[k], 120) : ''; };
      const pid = (o, re) => { const k = Object.keys(o).find(x => re.test(x) && o[x] != null && /^\d+$/.test(String(o[x]))); return k ? String(o[k]) : ''; };
      const yes = v => v === true || v === 1 || v === '1' || v === 'true' || v === 'S' || v === 'sim';
      let itens = r.j.content.slice(0, 120).map(o => ({
        pid: pid(o, /^paciente_?id$|^id_?paciente$|^patient_?id$/i),
        nome: pick(o, /^(nome_?paciente|paciente_?nome|paciente|nome)$/i),
        hora: (pick(o, /^(hora|horario|hora_?inicio|hora_?inicial|time)$/i) || '').slice(0, 5),
        proc: pick(o, /procedimento/i),
        status: pick(o, /status/i),
        prof: pick(o, /profissional/i),
        tags: [yes(o.primeiro_agendamento) ? 'primeira vez' : '', yes(o.telemedicina) ? 'telemedicina' : '', yes(o.encaixe) ? 'encaixe' : '', o.duracao ? o.duracao + ' min' : ''].filter(Boolean),
        nota: strip(o.notas, 140)
      }));
      const falta = itens.filter(i => i.pid && !i.nome);
      await Promise.all(falta.slice(0, 40).map(async i => { const c = await g('/patient/search?paciente_id=' + i.pid); i.nome = strip(((c.j && c.j.content) || {}).nome, 120); }));
      itens = itens.filter(i => i.pid).sort((a, b) => a.hora < b.hora ? -1 : a.hora > b.hora ? 1 : 0);
      console.log(JSON.stringify({ ev: 'agenda', quem: me.n, data: d, n: itens.length }));
      res.json({ itens, data: d });
      return;
    }

    if (path === '/laudos') {
      const id = String(req.query.id || '').replace(/\D/g, '');
      if (!id) { res.status(400).json({ erro: 'id' }); return; }
      const hoje = iso(new Date());
      const r = await g('/medical-reports/get-laudos-list?patient_id=' + id + '&start_date=2000-01-01&end_date=' + hoje);
      const ok = r.j && r.j.success && Array.isArray(r.j.content);
      if (req.query.probe) {
        const cands = ['/patient/files', '/patient/list-files', '/patient/documents', '/patient/arquivos', '/medical-record/files', '/medical-record/attachments', '/patient/exam-requests'];
        const out = {};
        for (const c of cands) { const x = await g(c + '?paciente_id=' + id + '&patient_id=' + id); out[c] = { s: x.s, ok: !!(x.j && x.j.success), n: x.j && Array.isArray(x.j.content) ? x.j.content.length : null, msg: x.j && typeof x.j.content === 'string' ? x.j.content.slice(0, 80) : (x.j && x.j.message ? String(x.j.message).slice(0, 80) : '') }; }
        res.json({ laudos: { s: r.s, ok, n: ok ? r.j.content.length : null, msg: r.j && typeof r.j.content === 'string' ? r.j.content.slice(0, 120) : '', keys: ok && r.j.content[0] ? Object.keys(r.j.content[0]) : [] }, out });
        return;
      }
      res.json({ itens: ok ? r.j.content.slice(0, 100).map(x => ({ id: x.lab_report_id, data: x.lab_report_date || x.request_date, status: x.status && x.status.message })) : null, st: r.s });
      return;
    }

    if (path === '/patient') {
      const id = String(req.query.id || '').replace(/\D/g, '');
      if (!id) { res.status(400).json({ erro: 'id' }); return; }
      const hoje = new Date(), d170 = n => iso(new Date(hoje.getTime() + n * 86400000));
      const ag = async (a, b) => { let r; for (const f of [x => x, br]) { r = await g('/appoints/search?paciente_id=' + id + '&data_start=' + f(a) + '&data_end=' + f(b)); if (r.j && r.j.success) return r; } return r; };
      const [cad, tl, pr, ap, af] = await Promise.all([
        g('/patient/search?paciente_id=' + id),
        g('/medical-record/timeline?paciente_id=' + id),
        g('/medical-record/prescription?paciente_id=' + id + '&data_inicio=' + d170(-170) + '&data_fim=' + d170(0)),
        ag(d170(-170), d170(0)),
        ag(d170(0), d170(170))
      ]);
      const cc = (cad.j && cad.j.content) || {};
      const cell = x => Array.isArray(x) ? x.filter(Boolean).join(' / ') : strip(x, 60);
      const out = {
        cad: { nome: cc.nome || null, nasc: cc.nascimento || null, sexo: cc.sexo || null, email: cc.email || null, cel: cell(cc.celulares), cidade: cc.cidade || null },
        tl: ((tl.j && tl.j.content) || []).slice(0, 800).map(x => ({
          id: x.id, t: x.title, k: kind(x.title), d: String(x.date_time || '').slice(0, 10), h: String(x.date_time || '').slice(11, 16), u: x.user,
          f: Array.isArray(x.content) ? x.content.map(c => [strip((c.metadata || {}).label, 80) || 'Campo', strip(c.data)]).filter(c => c[1]) : (strip(x.content) ? [['Texto', strip(x.content)]] : [])
        })),
        pres: (pr.j && pr.j.success && pr.j.content) ? pr.j.content : null,
        agp: (ap.j && ap.j.success && Array.isArray(ap.j.content)) ? ap.j.content.slice(0, 60).map(flat) : (ap.j && ap.j.success ? [] : null),
        agf: (af.j && af.j.success && Array.isArray(af.j.content)) ? af.j.content.slice(0, 60).map(flat) : (af.j && af.j.success ? [] : null),
        st: { cad: cad.s, tl: tl.s, pres: pr.s, agp: ap.s, agf: af.s }
      };
      if (out.pres && typeof out.pres === 'object') out.pres = JSON.parse(JSON.stringify(out.pres, (k, v) => typeof v === 'string' ? strip(v, 1500) : v));
      console.log(JSON.stringify({ ev: 'ficha', quem: me.n, paciente_id: id, registros: out.tl.length }));
      res.json(out);
      return;
    }
    res.status(404).json({ erro: 'rota' });
  } catch (e) {
    console.log(JSON.stringify({ ev: 'erro', msg: String(e && e.message).slice(0, 120) }));
    res.status(500).json({ erro: 'interno' });
  }
});
