import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getJson, postJson, useWs } from '../api'
import type { AutonomaEstado, AutonomaTurno } from '../../shared/types'
import './autonoma.css'

const hora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })

export function useEstado(cid: number, pid?: number) {
  const [s, setS] = useState<AutonomaEstado | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(() => getJson<AutonomaEstado>(`/api/autonoma/${cid}${pid ? `?personagem=${pid}` : ''}`).then((x) => { setS(x); setErr('') }, (e) => setErr(e.message)), [cid, pid])
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t) }, [load])
  useWs((m) => { if (m.type === 'autonoma' && m.campaign_id === cid) load() })
  return { s, err, load }
}

export function Turno({ t }: { t: AutonomaTurno }) {
  if (t.status === 'skipped') return <p className="mesa-skip">Vez de {t.who} pulada (prazo).</p>
  return (
    <article className="mesa-turn">
      <header><b>{t.who}</b>{t.status === 'running' && <span className="mesa-dim"> · narrando…</span>}</header>
      {t.action && <p className="mesa-act">{t.action}</p>}
      {t.narration && <p className="mesa-nar">{t.narration}</p>}
    </article>
  )
}

export default function Jogar() {
  const cid = Number(useParams().id), pid = Number(useParams().pid) || undefined
  const { s, err, load } = useEstado(cid, pid)
  const [text, setText] = useState(''), [sending, setSending] = useState(false), [sendErr, setSendErr] = useState('')
  const [tab, setTab] = useState<'ficha' | 'inv' | 'hist'>('ficha')
  const turnos = useMemo(() => (s?.turnos ?? []).filter((t) => t.status !== 'undone'), [s])
  const [rot, setRot] = useState<Record<string, string>>({})
  useEffect(() => {
    getJson(`/api/campaigns/${cid}`).then((c) => getJson(`/api/systems/${c.system_id}`)).then((sys) => {
      const m: Record<string, string> = {}
      for (const l of [...(sys.config?.attributes ?? []), ...(sys.config?.skills ?? []), ...(sys.config?.resources ?? [])]) m[l.key] = l.label
      setRot(m)
    }, () => {})
  }, [cid])
  const desde = useMemo(() => {
    const last = turnos.map((t) => t.character_id === pid && t.status === 'done').lastIndexOf(true)
    return last < 0 ? turnos : turnos.slice(last)
  }, [turnos, pid])
  if (err) return <main className="mesa-page"><p className="mesa-bad">{err}</p></main>
  if (!s) return <main className="mesa-page"><p className="mesa-dim">Carregando…</p></main>
  if (!pid) return (
    <main className="mesa-page">
      <h1>Quem é você?</h1>
      <div className="mesa-pick">{s.personagens.map((p) => <Link key={p.id} className="mesa-btn" to={`/jogar/${cid}/${p.id}`}>{p.name}</Link>)}</div>
      {!s.personagens.length && <p className="mesa-dim">O mestre ainda não escolheu a ordem dos jogadores.</p>}
    </main>
  )
  const mine = s.vez?.character_id === pid
  const can = mine && !s.paused && !s.ocupado && !sending
  const status = s.paused ? 'Pausada' : s.ocupado ? 'O narrador está escrevendo…' : !s.started ? 'A mesa não começou' : mine ? 'Sua vez' : `Vez de ${s.vez?.name}`
  const send = async () => {
    if (!can || !text.trim()) return
    setSending(true); setSendErr('')
    try { await postJson(`/api/autonoma/${cid}/acao`, { character_id: pid, text }); setText('') } catch (e) { setSendErr((e as Error).message) }
    setSending(false); load()
  }
  const d = s.personagem?.data
  return (
    <main className="mesa-page">
      <header className="mesa-top">
        <div><h1>{s.personagem?.name ?? '?'}</h1>{s.cena && <p className="mesa-dim">{s.cena.title}</p>}</div>
        <span className={'mesa-tag' + (mine && !s.paused ? ' on' : '')}>{status}</span>
      </header>
      {mine && s.vez && !s.paused && <p className="mesa-dim mesa-small">Prazo: {hora(s.vez.prazo)}</p>}
      {s.cena?.text && !desde.length && <p className="mesa-nar">{s.cena.text}</p>}
      {desde.length > 0 && <section><h2>Desde a sua última vez</h2>{desde.map((t) => <Turno key={t.id} t={t} />)}</section>}
      {s.combate && (
        <section className="mesa-box">
          <h2>Combate · rodada {s.combate.round}</h2>
          <ul className="mesa-comb">{s.combate.combatentes.map((c) => (
            <li key={c.name} className={c.name === s.combate!.ativo ? 'on' : ''}>
              <span>{c.name}</span>
              <span className="mesa-dim">{c.pc ? `${c.hp_cur}/${c.hp_max} PV` : c.estado}{c.conditions.map((x) => <i key={x} className="mesa-cond">{x}</i>)}</span>
            </li>))}</ul>
        </section>
      )}
      <section className="mesa-box">
        <label htmlFor="acao"><h2>Sua ação</h2></label>
        <textarea id="acao" rows={4} value={text} disabled={!can} placeholder={can ? 'O que você faz?' : ''} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send() }} />
        <div className="mesa-row"><button className="mesa-btn pri" disabled={!can || !text.trim()} onClick={send}>{sending ? 'Narrando…' : 'Agir'}</button></div>
        {sendErr && <p className="mesa-bad">{sendErr}</p>}
      </section>
      <nav className="mesa-tabs" role="tablist">
        {([['ficha', 'Ficha'], ['inv', 'Inventário'], ['hist', 'Histórico']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>))}
      </nav>
      {tab === 'ficha' && d && (
        <section className="mesa-box mesa-sheet">
          {Object.entries(d.resources ?? {}).map(([k, r]) => <p key={k}><b>{rot[k] ?? k.toUpperCase()}</b> {r.cur}/{r.max}</p>)}
          {Object.entries({ ...d.attributes, ...d.skills }).map(([k, v]) => <p key={k}><b>{rot[k] ?? k}</b> d{v}</p>)}
          <p><b>XP</b> {d.xp ?? 0}</p>
        </section>
      )}
      {tab === 'inv' && <section className="mesa-box">{d?.inventory?.length ? <ul>{d.inventory.map((i) => <li key={i.name}>{i.qty}× {i.name}{i.notes ? ` — ${i.notes}` : ''}</li>)}</ul> : <p className="mesa-dim">Vazio</p>}</section>}
      {tab === 'hist' && (
        <section>
          {s.historia && <article className="mesa-box"><h2>A história até aqui</h2><p className="mesa-nar">{s.historia}</p></article>}
          {turnos.map((t) => <Turno key={t.id} t={t} />)}
        </section>
      )}
    </main>
  )
}
