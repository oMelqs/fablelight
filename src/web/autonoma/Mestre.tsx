import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getJson, postJson, putJson, useWs } from '../api'
import type { AutonomaRegistro, MesaConfig } from '../../shared/types'
import { Turno, useEstado } from './Jogar'
import './autonoma.css'

const TEXTOS: [keyof MesaConfig, string][] = [['tom', 'Tom'], ['ambientacao', 'Ambientação'], ['premissa', 'Premissa'], ['ganchos', 'Ganchos de história'], ['regras_casa', 'Regras da casa'], ['limites', 'Limites de conteúdo']]
const fmt = (n = 0) => n.toLocaleString('pt-BR')

export default function Mestre() {
  const cid = Number(useParams().id)
  const { s, err, load } = useEstado(cid)
  const [cfg, setCfg] = useState<MesaConfig | null>(null)
  const [reg, setReg] = useState<AutonomaRegistro | null>(null)
  const [msg, setMsg] = useState(''), [bad, setBad] = useState('')
  const [nome, setNome] = useState('')
  const loadReg = () => getJson<AutonomaRegistro>(`/api/autonoma/${cid}/registro`).then(setReg, () => {})
  useEffect(() => { loadReg(); getJson<{ name: string }>(`/api/campaigns/${cid}`).then((c) => setNome(c.name), () => {}) }, [cid])
  useWs((m) => { if (m.type === 'autonoma' && m.campaign_id === cid) loadReg() })
  useEffect(() => { if (s && !cfg) setCfg(s.config) }, [s, cfg])
  if (err) return <main className="mesa-page mesa-wide"><p className="mesa-bad">{err}</p></main>
  if (!s || !cfg) return <main className="mesa-page mesa-wide"><p className="mesa-dim">Carregando…</p></main>
  const ordem = cfg.ordem ?? []
  const set = (patch: Partial<MesaConfig>) => { setCfg({ ...cfg, ...patch }); setMsg('') }
  const move = (id: number, d: -1 | 1) => { const o = [...ordem], i = o.indexOf(id), j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; set({ ordem: o }) }
  const run = async (f: () => Promise<unknown>, ok = '') => { setBad(''); setMsg(''); try { await f(); setMsg(ok); load(); loadReg() } catch (e) { setBad((e as Error).message) } }
  const salvar = () => run(() => putJson(`/api/autonoma/${cid}/config`, cfg), 'Salvo.')
  const status = s.paused ? 'Pausada' : s.ocupado ? 'Narrando…' : !s.started ? 'Não começou' : `Vez de ${s.vez?.name}`
  return (
    <main className="mesa-page mesa-wide">
      <header className="mesa-top">
        <div><h1>Mesa autônoma · {nome}</h1><Link to={`/c/${cid}`}>Voltar à campanha</Link></div>
        <span className="mesa-tag on">{status}</span>
      </header>
      <section className="mesa-box mesa-form">
        <h2>Campanha</h2>
        {TEXTOS.map(([k, l]) => <label key={k}><span>{l}</span><textarea rows={2} value={(cfg[k] as string) ?? ''} onChange={(e) => set({ [k]: e.target.value })} /></label>)}
        <div className="mesa-row2">
          <label><span>Prazo por turno (horas)</span><input type="number" min={1} value={cfg.prazo_horas ?? 24} onChange={(e) => set({ prazo_horas: Number(e.target.value) })} /></label>
          <label><span>Turnos recentes no contexto</span><input type="number" min={1} max={20} value={cfg.recentes ?? 6} onChange={(e) => set({ recentes: Number(e.target.value) })} /></label>
        </div>
        <label><span>Cena inicial: título</span><input value={cfg.cena_inicial?.title ?? ''} onChange={(e) => set({ cena_inicial: { ...cfg.cena_inicial, title: e.target.value } })} /></label>
        <label><span>Cena inicial: texto</span><textarea rows={3} value={cfg.cena_inicial?.text ?? ''} onChange={(e) => set({ cena_inicial: { ...cfg.cena_inicial, text: e.target.value } })} /></label>
        <h2>Ordem dos jogadores</h2>
        <ul className="mesa-order">{s.pcs.map((p) => {
          const i = ordem.indexOf(p.id)
          return (
            <li key={p.id}>
              <label className="mesa-check"><input type="checkbox" checked={i >= 0} onChange={(e) => set({ ordem: e.target.checked ? [...ordem, p.id] : ordem.filter((x) => x !== p.id) })} />{i >= 0 ? `${i + 1}. ` : ''}{p.name}</label>
              {i >= 0 && <span><button className="mesa-btn sm" aria-label={`Subir ${p.name}`} onClick={() => move(p.id, -1)}>↑</button><button className="mesa-btn sm" aria-label={`Descer ${p.name}`} onClick={() => move(p.id, 1)}>↓</button><a href={`/jogar/${cid}/${p.id}`} target="_blank" rel="noreferrer">Abrir a aba de {p.name}</a></span>}
            </li>)
        })}</ul>
        {!s.pcs.length && <p className="mesa-dim">A campanha não tem personagens de jogador.</p>}
        <div className="mesa-row"><button className="mesa-btn pri" onClick={salvar}>Salvar</button></div>
      </section>
      <section className="mesa-box mesa-ctl">
        <button className="mesa-btn pri" onClick={() => (!s.started || confirm('Recomeçar abre uma cena nova e dá a vez ao primeiro da ordem. Continuar?')) && run(async () => { await putJson(`/api/autonoma/${cid}/config`, cfg); await postJson(`/api/autonoma/${cid}/iniciar`) })}>{s.started ? 'Recomeçar' : 'Começar'}</button>
        <button className="mesa-btn" disabled={!s.started} onClick={() => run(() => postJson(`/api/autonoma/${cid}/pausar`, { paused: !s.paused }))}>{s.paused ? 'Retomar' : 'Pausar'}</button>
        <button className="mesa-btn" disabled={!s.started || s.ocupado} onClick={() => run(() => postJson(`/api/autonoma/${cid}/desfazer`), 'Turno desfeito.')}>Desfazer último turno</button>
      </section>
      {msg && <p className="mesa-dim">{msg}</p>}{bad && <p className="mesa-bad">{bad}</p>}
      {reg && (
        <section>
          <h2>Registro</h2>
          <p className="mesa-mono">Tokens: {fmt(reg.total.input)} entrada · {fmt(reg.total.output)} saída · {fmt(reg.total.cache_read)} cache lido · {fmt(reg.total.cache_write)} cache escrito · {fmt(reg.total.calls)} chamadas</p>
          {reg.erros.length > 0 && <div className="mesa-box"><h2>Erros do narrador</h2>{reg.erros.map((e) => <p key={e.id} className="mesa-bad mesa-small">{new Date(e.created_at).toLocaleString('pt-BR')} · {e.text}</p>)}</div>}
          {reg.turnos.map((t) => (
            <div key={t.id} className={t.status === 'undone' ? 'mesa-undone' : ''}>
              <Turno t={t} />
              <p className="mesa-mono">{{ done: '', running: 'narrando', error: 'erro', skipped: 'pulado', undone: 'desfeito' }[t.status]} {t.usage.calls ? `· ${fmt(t.usage.input)} in · ${fmt(t.usage.output)} out · ${fmt(t.usage.cache_read)} cache` : ''}</p>
            </div>))}
        </section>
      )}
    </main>
  )
}
