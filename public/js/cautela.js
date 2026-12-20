// SisCautela · página do militar: início, cautela (retirada), devolução, abastecimento e minhas cautelas.
import {
  doc, collection, query, where, getDocs, onSnapshot, runTransaction, writeBatch, serverTimestamp, Timestamp
} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js';
import {
  db, estado, ouvir, $, mostrar, telaAtual, mensagem, traduzirErro, abrirModal, fecharModal,
  esc, ms, km, hora, dataHora, duracao, nomeMilitar, lotacao, COMB, FOTOS, MOTIVOS, ATRASO_MIN, KM_ALERTA,
  numeroCautela, estaAtrasada, disponiveis, porPrioridade, statusViatura, chaveiro, placa, figura, selo, combMini, ICONE, SITUACOES, situacaoCautela
} from './nucleo.js';
import { assinar } from './assinatura.js';
import * as ponte from './ponte.js';
import { abrirDetalheCautela } from './relatorios.js';
import { acompanharAbertura, podeReabrir, instalado, ouvirStatus } from './claviculario.js';
import { bloqueadaParaMim, limiteDevolucao, minhaReservaAgora, htmlMinhasReservas, marcarCumprida, quando } from './reservas.js';
import { htmlAvisoInicio, htmlEmergenciaDispensada, responderEmergencia, pedirJustificativa, registrar, registroDe } from './emergencia.js';

export const telasCautela = ['tela-retirada', 'tela-devolucao', 'tela-concluida', 'tela-minhas'];

let minha = null;            // minha cautela aberta (documento ao vivo)
let pararMinha = null;
let idMinha = null;
let rascunho = null;         // cautela ou devolução sendo preenchida
let ultima = null;           // última cautela/devolução registrada (tela de concluída)
let iniciado = false;
const pararOutros = [];
let pararClav = null;

/* ---------- ciclo de vida ---------- */
export function iniciarCautelas() {
  ponte.configurar();
  acompanharMinha();
  pararClav?.(); pararClav = ouvirStatus(() => { if (telaAtual() === 'tela-inicio') renderInicio(); });
  if (iniciado) return renderInicio();
  iniciado = true;
  pararOutros.push(ouvir('viaturas', () => {
    renderInicio();
    if (telaAtual() === 'tela-retirada' && rascunho?.passo === 1) renderRetirada();
  }));
  pararOutros.push(ouvir('eu', acompanharMinha));
  pararOutros.push(ouvir('reservas', () => {
    if (telaAtual() === 'tela-inicio' && !rascunho) renderInicio();
    if (telaAtual() === 'tela-retirada' && rascunho?.passo === 1) renderRetirada();
  }));
  pararOutros.push(ouvir('emergencias', () => { if (telaAtual() === 'tela-inicio' && !rascunho) renderInicio(); }));
  pararOutros.push(ponte.ouvirFila(mostrarFila));
  pararOutros.push(ponte.ouvirEnvios(aoEnviarFoto));
  setInterval(() => { if (telaAtual() === 'tela-inicio' && !rascunho) renderInicio(); }, 30000);
  renderInicio();
}

export function pararCautelas() {
  pararMinha?.(); pararMinha = null; idMinha = null; minha = null; rascunho = null;
}

function acompanharMinha() {
  const id = estado.eu?.cautelaAtual || null;
  if (id === idMinha) return;
  pararMinha?.(); pararMinha = null; minha = null; idMinha = id;
  if (id) {
    pararMinha = onSnapshot(doc(db, 'cautelas', id), (s) => {
      minha = s.exists() ? { id: s.id, ...s.data() } : null;
      renderInicio();
    }, (err) => console.error(err));
  }
  renderInicio();
}

function mostrarFila(estadoFila) {
  const el = $('#fila-fotos');
  if (!el) return;
  const n = estadoFila.pendentes, f = estadoFila.falhas.length;
  el.hidden = !n && !f;
  el.classList.toggle('pendente', n > 0);
  el.textContent = f ? `${f} foto(s) recusada(s) pelo servidor` :
    !ponte.ponteLigada() ? `${n} foto(s) guardada(s) no celular` :
    estadoFila.offline ? `${n} foto(s) aguardando internet` : `Enviando ${n} foto(s)…`;
}

// Quando as fotos da devolução terminam de subir, pede o termo em PDF ao Drive
const termosPedidos = new Set();
async function aoEnviarFoto(item) {
  if (item.momento !== 'devolucao' || termosPedidos.has(item.ref)) return;
  const fila = await new Promise((r) => { const parar = ponte.ouvirFila((e) => { parar(); r(e); }); });
  if (fila.pendentes) return;
  termosPedidos.add(item.ref);
  ponte.pedirTermo(item.ref).catch(() => termosPedidos.delete(item.ref));
}

// Disponíveis para mim: sem as viaturas reservadas por outra pessoa a partir de 1 h antes do início
const dispParaMim = () => disponiveis().filter((v) => !bloqueadaParaMim(v.id));

// Aviso de reserva na lista de viaturas
function notaReserva(v) {
  const b = bloqueadaParaMim(v.id);
  if (b) return { bloqueio: b, texto: `Reservada para ${esc(b.userNome)} ${esc(quando(b.inicio))}` };
  const lim = limiteDevolucao(v.id);
  if (lim && ms(lim.reserva.inicio) - Date.now() < 24 * 3600e3) {
    return { texto: `<span class="reserva-aviso">Reservada ${esc(quando(lim.reserva.inicio))}: devolver até ${hora(lim.ate)}</span>` };
  }
  return null;
}

// Minha reserva que já pode ser retirada
function htmlMinhaReservaAgora() {
  const res = minhaReservaAgora();
  if (!res) return '';
  const v = estado.viaturas.find((x) => x.id === res.vtrId) || { prefixo: res.vtrPrefixo, modelo: '' };
  const comigo = estado.eu.cautelaAtual;
  const livre = v.situacao === 'ativa' && !v.cautelaAtual;
  const comeca = ms(res.inicio) > Date.now() ? `começa ${esc(quando(res.inicio))}` : `começou ${esc(quando(res.inicio))}; espera até ${hora(ms(res.inicio) + 30 * 60e3)}`;
  return `<section class="caixa destaque pilha">
    <div class="linha separa"><span class="rotulo">Sua reserva · ${comeca}</span>${selo('disponivel', 'Reservada para você')}</div>
    <div class="linha">${chaveiro(v)}${placa(v.placa)}<span class="suave">${esc(v.modelo)}</span></div>
    <p class="pequeno" style="margin:0">${esc(res.missao)} · até ${hora(res.fim)}</p>
    ${comigo ? '<div class="alerta-caixa atencao">Devolva a viatura que está com você para retirar a da reserva.</div>'
      : livre ? `<button type="button" class="primario" data-c="retirar-reserva" data-id="${res.vtrId}">Retirar agora</button>`
      : '<div class="alerta-caixa atencao">A viatura ainda não foi devolvida por quem está com ela. A gestão foi avisada; assim que ela voltar, fica guardada para você.</div>'}
  </section>`;
}

/* ---------- início ---------- */
function renderInicio() {
  const caixa = $('#inicio-cautela');
  if (!caixa || !estado.eu) return;
  let h = htmlAvisoInicio(!!estado.eu.cautelaAtual) + htmlMinhaReservaAgora();
  if (estado.eu.cautelaAtual) {
    if (!minha) { caixa.innerHTML = '<div class="caixa">Carregando a sua cautela…</div>'; return; }
    const v = estado.viaturas.find((x) => x.id === minha.vtrId) || { prefixo: minha.vtrPrefixo, modelo: '' };
    const atraso = estaAtrasada(minha), falta = ms(minha.previsao) - Date.now();
    if (emChave(minha)) {
      const tarde = vistoriaAtrasada(minha);
      h += `<section class="caixa ${tarde ? 'critica' : 'destaque'} pilha">
        <div class="linha separa"><span class="rotulo">Sua cautela · ${esc(minha.numero)}</span>${selo(tarde ? 'atrasada' : 'cautelada', 'Chave retirada')}</div>
        <div class="linha">${chaveiro(v)}${placa(v.placa)}<span class="suave">${esc(v.modelo)}</span></div>
        <p style="margin:0">Chave retirada ${dataHora(minha.saida)}. Falta a <b>vistoria na viatura</b>: KM, combustível e fotos.</p>
        ${tarde ? `<div class="alerta-caixa erro">Passou de ${VISTORIA_MIN} min sem vistoria e a gestão foi avisada. Faça a vistoria ou devolva a chave.</div>` : ''}
        <button type="button" class="primario" data-c="vistoria">Fazer vistoria</button>
        <div class="linha"><button type="button" class="btn leve" data-c="desistir">Desistir e devolver a chave</button>
        ${podeReabrir(minha.saida) && instalado() && !minha.emergencia ? `<button type="button" class="btn leve" data-c="abrir-clav">${ICONE.chave}Abrir claviculário</button>` : ''}</div>
      </section>`;
    } else h += `<section class="caixa ${atraso ? 'critica' : 'destaque'} pilha">
      <div class="linha separa"><span class="rotulo">Sua cautela aberta · ${esc(minha.numero)}</span>${atraso ? selo('atrasada') : selo('cautelada', 'Em andamento')}</div>
      <div class="linha">${chaveiro(v)}${placa(v.placa)}<span class="suave">${esc(v.modelo)}</span></div>
      <div class="cartoes" style="margin:0">
        <div><div class="rotulo">${falta >= 0 ? 'Volta prevista em' : 'Passou da previsão há'}</div><div class="grande">${duracao(falta)}</div><div class="pequeno suave">prevista para ${dataHora(minha.previsao)}</div></div>
        <dl class="kv"><dt>Missão</dt><dd>${esc(minha.missao)}</dd><dt>Saída</dt><dd>${dataHora(minha.saida)}</dd><dt>KM de saída</dt><dd>${km(minha.kmSaida)}</dd></dl>
      </div>
      ${atraso ? '<div class="alerta-caixa erro">A cautela está em atraso e o gestor é avisado. Devolva a viatura ou fale com o gestor.</div>' : ''}
      <button type="button" class="primario" data-c="devolver">Devolver viatura</button>
      <div class="linha"><button type="button" class="btn" data-c="abastecer">Registrar abastecimento</button>
      <button type="button" class="btn leve" data-c="ver-minha">Ver cautela</button>
      ${podeReabrir(minha.saida) && instalado() && !minha.emergencia ? `<button type="button" class="btn leve" data-c="abrir-clav">${ICONE.chave}Abrir claviculário</button>` : ''}</div>
    </section>`;
  } else {
    const disp = dispParaMim();
    if (['encerrada', 'cancelada'].includes(ultima?.situacao) && podeReabrir(ultima.devolucao || ultima.canceladaEm) && instalado()) {
      h += `<div class="caixa linha separa"><span>Ainda não guardou a chave da ${chaveiro({ prefixo: ultima.vtrPrefixo })}?</span>
        <button type="button" class="btn" data-c="abrir-clav-dev">${ICONE.chave}Abrir claviculário</button></div>`;
    }
    h += `<section class="pilha"><div><h2>Disponíveis para cautela (${disp.length})</h2>
      <p class="pequeno">Na ordem de prioridade: as mais antigas primeiro. Toque na viatura para cautelar; outra que não a primeira pede o motivo.</p></div>
      ${disp.length ? `<div class="vlista">${disp.map((v, i) => itemViatura(v, {
        prio: i + 1, acao: `data-c="cautelar" data-id="${v.id}"`,
        direita: `<span class="btn peq ${i === 0 ? 'prim' : ''}">Cautelar</span>`,
      })).join('')}</div>` : '<div class="alerta-caixa atencao">Nenhuma viatura disponível no momento.</div>'}</section>`;
  }
  h += htmlMinhasReservas();
  const fora = porPrioridade().filter((v) => (!(v.situacao === 'ativa' && !v.cautelaAtual) || bloqueadaParaMim(v.id)) && v.id !== minha?.vtrId);
  if (fora.length) {
    h += `<section class="secao"><h3>Indisponíveis agora (${fora.length})</h3>
      <div class="vlista">${fora.map((v) => itemViatura(v)).join('')}</div></section>`;
  }
  h += htmlEmergenciaDispensada();
  caixa.innerHTML = h;
}

function itemViatura(v, o = {}) {
  const st = statusViatura(v);
  let sub = `${esc(v.modelo)} · ${km(v.kmAtual)} km`;
  if (st === 'bloqueada') sub = `${SITUACOES[v.situacao] || v.situacao}${v.motivoSituacao ? ': ' + esc(v.motivoSituacao) : ''}`;
  if (st === 'cautelada') sub = `${esc(v.modelo)} · cautelada`;
  const nota = notaReserva(v);
  if (nota?.bloqueio && st === 'disponivel') sub = nota.texto;
  else if (nota) sub += ' · ' + nota.texto;
  const dentro = `${figura(v)}<div><div class="meta">${chaveiro(v)}${placa(v.placa)}${o.prio ? `<span class="prio ${o.prio === 1 ? 'primeira' : ''}">${o.prio === 1 ? 'PRIORIDADE' : o.prio + 'ª NA FILA'}</span>` : ''}</div><div class="sub">${sub}</div></div><div>${o.direita ?? selo(st)}</div>`;
  const dentroFinal = nota?.bloqueio && st === 'disponivel' && !o.direita ? dentro.replace(selo(st), selo('bloqueada', 'Reservada')) : dentro;
  return o.acao ? `<button type="button" class="vitem ${o.sel ? 'sel' : ''}" ${o.acao}>${dentroFinal}</button>` : `<div class="vitem">${dentroFinal}</div>`;
}

/* ---------- ações (um só ouvinte para as telas deste módulo) ---------- */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-c]');
  if (!b || b.disabled) return;
  const acao = b.dataset.c;
  const fn = ACOES[acao];
  if (fn) fn(b.dataset, b);
});

const ACOES = {
  cautelar: (d) => { const res = minhaReservaAgora(); iniciarRetirada(d.id, res?.vtrId === d.id ? res : null); },
  'retirar-reserva': (d) => iniciarRetirada(d.id, minhaReservaAgora()),
  vistoria: () => iniciarVistoria(),
  'emerg-viatura': (d) => iniciarRetirada(null, null, d.id),
  'emerg-sem-chave': (d) => pedirJustificativa(d.id),
  'emerg-nao': (d) => responderEmergencia(d.id, 'nao'),
  'emerg-sim': (d) => { responderEmergencia(d.id, 'sim'); window.scrollTo(0, 0); },
  'emerg-voltar': (d) => responderEmergencia(d.id, ''),
  'concluir-vistoria': () => concluirVistoria(),
  desistir: () => pedirDesistencia(),
  devolver: () => iniciarDevolucao(),
  abastecer: () => abrirAbastecimento(),
  'ver-minha': () => minha && abrirDetalheCautela(minha),
  cancelar: () => { rascunho = null; mostrar('tela-inicio'); renderInicio(); },
  'escolher-vtr': (d) => { rascunho.vtrId = d.id; rascunho.km = null; rascunho.erro = ''; renderRetirada(); },
  motivo: (d) => { rascunho.motivo = d.m; renderRetirada(); },
  comb: (d) => { rascunho.comb = Number(d.n); rascunho.erro = ''; rerender(); },
  grav: (d) => { rascunho.avGrav = d.g; rerender(); },
  voltar: () => { rascunho.passo--; rascunho.erro = ''; renderRetirada(); window.scrollTo(0, 0); },
  avancar: () => avancar(),
  'assinar-retirada': () => assinarRetirada(),
  'assinar-devolucao': () => assinarDevolucao(),
  inicio: () => { mostrar('tela-inicio'); renderInicio(); },
  'ver-ultima': () => ultima && abrirDetalheCautela(ultima),
  'abrir-clav': () => minha && abrirClaviculario(minha.id, 'retirada', minha.vtrPrefixo),
  'abrir-clav-dev': () => ultima && abrirClaviculario(ultima.id, 'devolucao', ultima.vtrPrefixo),
  'abrir-cautela': (d) => { const c = listaMinhas.find((x) => x.id === d.id); if (c) abrirDetalheCautela(c); },
};
function rerender() {
  if (rascunho?.tipo === 'retirada') return renderRetirada();
  if (rascunho?.tipo === 'vistoria') return renderVistoria();
  if (rascunho?.tipo === 'devolucao') return renderDevolucao();
  if (rascunho?.tipo === 'abastecimento') {
    const caixa = $('#cupom-foto');
    if (caixa) caixa.innerHTML = blocoFoto('cupom', 'Cupom fiscal', rascunho.fotos.cupom, 'fotos');
  }
}

// Campos de texto e caixas de marcar dos formulários
document.addEventListener('input', (e) => {
  const f = e.target.dataset?.f;
  if (!f || !rascunho || e.target.type === 'checkbox' || e.target.type === 'file') return;
  rascunho[f] = e.target.value;
  if (f === 'km') avisoKm(e.target.value);
});
document.addEventListener('change', async (e) => {
  const el = e.target;
  if (!rascunho) return;
  if (el.dataset?.f && el.type === 'checkbox') { rascunho[el.dataset.f] = el.checked; rerender(); return; }
  if (el.dataset?.foto && el.files?.[0]) {
    try {
      const blob = await comprimir(el.files[0]);
      const grupo = rascunho[el.dataset.grupo];
      if (grupo[el.dataset.foto]?.url) URL.revokeObjectURL(grupo[el.dataset.foto].url);
      grupo[el.dataset.foto] = { blob, url: URL.createObjectURL(blob) };
      rascunho.erro = '';
      rerender();
    } catch {
      mensagem('Não foi possível ler a foto. Tente de novo.', true);
    }
  }
});

function avisoKm(valor) {
  if (rascunho.tipo === 'retirada' || rascunho.tipo === 'vistoria') {
    const v = estado.viaturas.find((x) => x.id === (rascunho.vtrId || minha?.vtrId));
    const box = $('#aviso-km'); if (box) box.hidden = Number(valor) === v?.kmAtual;
  } else {
    const r = Number(valor) - minha.kmSaida;
    const dica = $('#km-rodado');
    if (dica) dica.innerHTML = valor !== '' && r >= 0 ? `Rodou <b>${km(r)} km</b> nesta cautela.` : 'Não pode ser menor que o KM de saída.';
    const conf = $('#km-confirma'); if (conf) conf.hidden = !(valor !== '' && r > KM_ALERTA);
  }
}

/* ---------- fotos ---------- */
function comprimir(arquivo) {
  return new Promise((ok, falha) => {
    const img = new Image();
    const url = URL.createObjectURL(arquivo);
    img.onload = () => {
      const max = 1280, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? ok(b) : falha(new Error('foto'))), 'image/jpeg', 0.72);
    };
    img.onerror = () => { URL.revokeObjectURL(url); falha(new Error('foto')); };
    img.src = url;
  });
}
function blocoFoto(chave, rotulo, foto, grupo) {
  const input = `<input type="file" accept="image/*" capture="environment" data-foto="${chave}" data-grupo="${grupo}" aria-label="Fotografar: ${esc(rotulo)}">`;
  if (foto?.url) return `<div class="foto tem"><img src="${foto.url}" alt="${esc(rotulo)}"><span class="leg">${esc(rotulo)}</span>${input}</div>`;
  return `<label class="foto">${ICONE.camera}${esc(rotulo)}${input}</label>`;
}
function seletorComb(valor) {
  return `<div class="comb" role="group" aria-label="Nível de combustível">${COMB.map((t, i) =>
    `<button type="button" data-c="comb" data-n="${i}" class="${valor === i ? 'marcado' : ''} ${valor != null && i <= valor ? 'aceso' : ''} ${valor === 0 ? 'baixo' : ''}" aria-pressed="${valor === i}"><i></i>${t}</button>`).join('')}</div>`;
}
function blocoAvaria(titulo, dica) {
  const r = rascunho;
  return `<label class="opcao"><input type="checkbox" data-f="avaria" ${r.avaria ? 'checked' : ''}> ${esc(titulo)}</label>
    <span class="dica">${esc(dica)}</span>
    ${r.avaria ? `<div class="recuo">
      <label>O que encontrou<textarea data-f="avDesc" maxlength="500" placeholder="Ex.: amassado na porta traseira esquerda">${esc(r.avDesc)}</textarea></label>
      <div><span class="rotulo">Gravidade</span><div class="chips">${[['leve', 'Leve: pode rodar'], ['grave', 'Grave: não pode rodar']].map(([k, t]) =>
        `<button type="button" class="chip" data-c="grav" data-g="${k}" aria-pressed="${r.avGrav === k}">${t}</button>`).join('')}</div></div>
      <div><span class="rotulo">Fotos da avaria</span><div class="fotos">${blocoFoto('f1', 'Avaria 1', r.avFotos.f1, 'avFotos')}${blocoFoto('f2', 'Avaria 2', r.avFotos.f2, 'avFotos')}</div></div>
    </div>` : ''}`;
}
const fotosFaltando = (fotos) => FOTOS.filter(([k]) => !fotos[k]).map(([, r]) => r);
const paraLocal = (d) => { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const erroUsuario = (msg) => Object.assign(new Error(msg), { mensagemUsuario: msg });

/* ---------- cautela (retirada) ---------- */
// Na regularização de uma abertura de emergência (`emergenciaId`), a chave já está com o militar:
// vale qualquer viatura livre, sem motivo de prioridade, e o claviculário não abre de novo.
const listaRetirada = (r) => (r?.emergenciaId ? disponiveis() : dispParaMim());

function iniciarRetirada(vtrId, reserva = null, emergenciaId = null) {
  if (estado.eu.cautelaAtual) return mensagem('Você já tem uma cautela aberta. Devolva antes de cautelar outra.', true);
  const disp = emergenciaId ? disponiveis() : dispParaMim();
  if (!disp.length) return mensagem('Nenhuma viatura disponível no momento.', true);
  // A previsão de devolução começa vazia e o militar informa. Pela reserva, já vem com o fim da reserva.
  const id = vtrId || disp[0].id;
  let prev = null;
  if (reserva) {
    prev = new Date(Math.min(ms(reserva.fim), Date.now() + 24 * 3600e3 - 60e3));
    const lim = limiteDevolucao(id);
    if (lim && prev.getTime() > lim.ate) prev = new Date(lim.ate);
  }
  rascunho = {
    tipo: 'retirada', passo: 1, vtrId: id, sugerida: reserva ? reserva.vtrId : disp[0].id, motivo: '', motivoTxt: '',
    missao: reserva ? reserva.missao : '', previsao: prev ? paraLocal(prev) : '', km: null, comb: null, fotos: {}, avaria: false, avDesc: '', avGrav: 'leve', avFotos: {}, erro: '',
    reservaId: reserva?.id || null, emergenciaId,
  };
  renderRetirada();
  mostrar('tela-retirada');
}

function renderRetirada() {
  const r = rascunho;
  if (!r || r.tipo !== 'retirada') return;
  const v = estado.viaturas.find((x) => x.id === r.vtrId);
  const nomes = ['Viatura', 'Missão', 'Assinatura'];
  const emerg = r.emergenciaId ? registroDe(r.emergenciaId) : null;
  let h = `<div class="linha separa"><div><span class="rotulo">${emerg ? 'Abertura de emergência · registrar a cautela' : 'Nova cautela · 1ª etapa: chave'}</span><h1 style="margin:0">Cautelar viatura</h1></div><button type="button" class="btn leve" data-c="cancelar">Cancelar</button></div>
    <ol class="passos">${nomes.map((n, i) => `<li class="${i + 1 === r.passo ? 'atual' : i + 1 < r.passo ? 'feito' : ''}">${n}</li>`).join('')}</ol>`;
  if (r.passo === 1) {
    const disp = listaRetirada(r);
    if (!disp.some((x) => x.id === r.vtrId)) { r.vtrId = disp[0]?.id; }
    r.sugerida = r.reservaId || r.emergenciaId ? r.vtrId : disp[0]?.id;   // pela reserva, a viatura reservada é a certa
    if (r.reservaId) h += '<div class="alerta-caixa info">Retirada pela sua reserva: a missão e a volta já vêm preenchidas.</div>';
    if (emerg) h += `<div class="alerta-caixa atencao">Porta aberta pelo botão de emergência ${esc(dataHora(emerg.em))}. Escolha a viatura cuja chave você pegou; a cautela fica registrada como de emergência e o claviculário não abre de novo.</div>`;
    h += `<div><h2>${emerg ? 'De qual viatura você pegou a chave?' : 'Qual viatura você vai cautelar?'}</h2><p class="pequeno">Na ordem de prioridade, das mais antigas para as mais novas.</p></div>
      <div class="vlista">${disp.map((x, i) => itemViatura(x, { prio: i + 1, acao: `data-c="escolher-vtr" data-id="${x.id}"`, sel: x.id === r.vtrId,
        direita: x.id === r.vtrId ? '<span class="selo s-disponivel">Esta</span>' : '' })).join('') || '<div class="alerta-caixa atencao">Nenhuma viatura disponível.</div>'}</div>`;
    if (r.vtrId && r.vtrId !== r.sugerida) {
      const sug = estado.viaturas.find((x) => x.id === r.sugerida);
      h += `<div class="caixa pilha"><div class="alerta-caixa atencao">Esta não é a viatura prioritária (${esc(sug?.prefixo)}). Informe o motivo; ele fica no histórico e no relatório do gestor.</div>
        <div class="chips">${MOTIVOS.map((m) => `<button type="button" class="chip" data-c="motivo" data-m="${esc(m)}" aria-pressed="${r.motivo === m}">${esc(m)}</button>`).join('')}</div>
        ${r.motivo === 'Outro motivo' ? `<label>Descreva o motivo<input data-f="motivoTxt" maxlength="150" value="${esc(r.motivoTxt)}"></label>` : ''}</div>`;
    }
  }
  if (r.passo === 2) {
    h += `<div class="caixa pilha">
      <div class="linha">${chaveiro(v)}${placa(v.placa)}<span class="suave">${esc(v.modelo)}</span></div>
      <label>Missão ou destino<input data-f="missao" maxlength="150" value="${esc(r.missao)}" placeholder="Ex.: condução de cadetes ao HPM"></label>
      <label>Data e hora previstas para a devolução<input type="datetime-local" data-f="previsao" required value="${esc(r.previsao)}" min="${paraLocal(new Date())}" max="${paraLocal(new Date(Math.min(Date.now() + 24 * 3600e3, (!r.emergenciaId && limiteDevolucao(r.vtrId)?.ate) || Infinity)))}"></label>
      <span class="dica">Obrigatório. Até 24 horas a partir de agora.</span>
      ${limiteDevolucao(r.vtrId) && !r.emergenciaId ? `<div class="alerta-caixa atencao">A VTR ${esc(v.prefixo)} está reservada ${esc(quando(limiteDevolucao(r.vtrId).reserva.inicio))}. A volta tem que ser até <b>${esc(quando(limiteDevolucao(r.vtrId).ate))}</b>.</div>` : ''}
      <span class="dica">Passados ${ATRASO_MIN} min da previsão, a cautela fica em atraso e o gestor é avisado.</span></div>`;
  }
  if (r.passo === 3) {
    h += `<div class="caixa pilha"><h2>Confira e assine</h2>
      <dl class="kv"><dt>Viatura</dt><dd>${chaveiro(v)} ${placa(v.placa)}</dd>
      ${r.vtrId !== r.sugerida ? `<dt>Fora da ordem</dt><dd>${esc(r.motivo === 'Outro motivo' ? r.motivoTxt : r.motivo)}</dd>` : ''}
      <dt>Missão</dt><dd>${esc(r.missao)}</dd><dt>Volta prevista</dt><dd>${dataHora(new Date(r.previsao).getTime())}</dd></dl>
      ${r.emergenciaId ? `<p class="pequeno">Ao assinar, a chave e a viatura ficam em seu nome e a abertura de emergência fica registrada com esta cautela. Depois, faça a <b>vistoria</b> da viatura (KM, combustível e fotos) assim que puder.</p></div>`
        : `<p class="pequeno">Ao assinar, a chave e a viatura ficam em seu nome e o claviculário abre. Depois, na viatura, você faz a <b>vistoria</b> (KM, combustível e fotos) em até ${VISTORIA_MIN} min.</p></div>`}`;
  }
  if (r.erro) h += `<div class="alerta-caixa erro" role="alert">${esc(r.erro)}</div>`;
  h += `<div class="linha separa">${r.passo > 1 ? '<button type="button" class="btn" data-c="voltar">Voltar</button>' : '<span></span>'}
    ${r.passo < 3 ? '<button type="button" class="btn prim" data-c="avancar">Continuar</button>' : `<button type="button" class="btn prim" data-c="assinar-retirada" id="btn-assinar">${ICONE.digital}${r.emergenciaId ? 'Assinar e registrar' : 'Assinar e retirar a chave'}</button>`}</div>`;
  $('#retirada-conteudo').innerHTML = h;
}

function validarPasso() {
  const r = rascunho, v = estado.viaturas.find((x) => x.id === r.vtrId);
  if (r.passo === 1) {
    if (!v) return 'Escolha a viatura.';
    if (r.vtrId !== r.sugerida && (!r.motivo || (r.motivo === 'Outro motivo' && r.motivoTxt.trim().length < 5))) return 'Informe o motivo de não usar a viatura prioritária.';
  }
  if (r.passo === 2) {
    if (r.missao.trim().length < 3) return 'Informe a missão ou o destino.';
    if (!r.previsao) return 'Informe a data e a hora previstas para a devolução.';
    const t = new Date(r.previsao).getTime();
    if (!t || t <= Date.now() + 60000) return 'A data e a hora previstas para a devolução precisam ser depois de agora.';
    if (t > Date.now() + 24 * 3600e3) return 'A devolução prevista pode ser de até 24 horas a partir de agora.';
    const lim = r.emergenciaId ? null : limiteDevolucao(r.vtrId);
    if (lim && t > lim.ate) return `A viatura está reservada ${quando(lim.reserva.inicio)}: a volta tem que ser até ${quando(lim.ate)}.`;
  }
  return '';
}

async function avancar() {
  const r = rascunho;
  r.erro = validarPasso();
  if (!r.erro) r.passo++;
  renderRetirada();
  window.scrollTo(0, r.erro ? document.body.scrollHeight : 0);
}

async function assinarRetirada() {
  const r = rascunho, v = estado.viaturas.find((x) => x.id === r.vtrId);
  if (!r.emergenciaId) {
    const reservaOutro = bloqueadaParaMim(v.id);
    if (reservaOutro) { r.erro = `A VTR ${v.prefixo} está reservada para ${reservaOutro.userNome} ${quando(reservaOutro.inicio)}. Escolha outra viatura.`; return renderRetirada(); }
    const lim = limiteDevolucao(v.id);
    if (lim && new Date(r.previsao).getTime() > lim.ate) { r.passo = 2; r.erro = `A volta tem que ser até ${quando(lim.ate)} por causa de uma reserva.`; return renderRetirada(); }
  }
  const assinatura = await assinar(r.emergenciaId ? 'Assinar cautela de emergência' : 'Assinar cautela', `Viatura ${v.prefixo} · ${r.missao.trim()}`);
  if (!assinatura) return;
  const botao = $('#btn-assinar'); if (botao) { botao.disabled = true; botao.textContent = 'Registrando…'; }
  try {
    let res;
    if (r.emergenciaId) {
      res = await registrar(r.emergenciaId, { situacao: 'regularizada', userId: estado.eu.uid, userNome: nomeMilitar(estado.eu) }, async (tx) => {
        const c = await montarCautela(tx, r, v, assinatura);
        return { ...c, campos: { cautelaId: c.id, cautelaNumero: c.cautela.numero } };
      });
    } else {
      res = await runTransaction(db, (tx) => montarCautela(tx, r, v, assinatura));
    }
    if (r.reservaId) marcarCumprida(r.reservaId, res.id);
    ultima = { id: res.id, ...res.cautela, saida: Timestamp.now(), assinaturaSaida: { metodo: assinatura.metodo, em: Timestamp.now() } };
    rascunho = null;
    telaConcluida('chave', v);
  } catch (err) {
    console.error(err);
    r.erro = traduzirErro(err);
    renderRetirada();
    window.scrollTo(0, document.body.scrollHeight);
  }
}

// Dentro da transação: lê o contador, a viatura e o militar e grava a cautela (1ª etapa) presa a eles
async function montarCautela(tx, r, v, assinatura) {
  const refCont = doc(db, 'contadores', 'cautelas');
  const refV = doc(db, 'viaturas', v.id);
  const refU = doc(db, 'usuarios', estado.eu.uid);
  const [sCont, sV, sU] = [await tx.get(refCont), await tx.get(refV), await tx.get(refU)];
  const vv = sV.data();
  if (vv.situacao !== 'ativa' || vv.cautelaAtual) throw erroUsuario('Esta viatura acabou de ser cautelada ou saiu de uso. Escolha outra.');
  if (sU.data().cautelaAtual) throw erroUsuario('Você já tem uma cautela aberta.');
  const seq = (sCont.exists() ? sCont.data().ultimo : 0) + 1;
  const id = 'c' + seq;
  const foraDaOrdem = r.vtrId !== r.sugerida ? (r.motivo === 'Outro motivo' ? r.motivoTxt.trim() : r.motivo) : null;
  const cautela = {
    seq, numero: numeroCautela(seq), vtrId: v.id, vtrPrefixo: v.prefixo, userId: estado.eu.uid, userNome: nomeMilitar(estado.eu),
    userTurma: lotacao(estado.eu).slice(0, 80),   // turma, ano e pelotão da época
    missao: r.missao.trim(), justificativa: foraDaOrdem,
    saida: serverTimestamp(), previsao: Timestamp.fromDate(new Date(r.previsao)),
    assinaturaSaida: { metodo: assinatura.metodo, em: serverTimestamp() }, situacao: 'aberta', etapa: 'chave',
  };
  if (r.emergenciaId) cautela.emergencia = r.emergenciaId;
  tx.set(refCont, { ultimo: seq });
  tx.set(doc(db, 'cautelas', id), cautela);
  tx.update(refV, { cautelaAtual: id, atualizadoEm: serverTimestamp() });
  tx.update(refU, { cautelaAtual: id });
  return { id, cautela };
}

/* ---------- vistoria (2ª etapa, na viatura) ---------- */
export const VISTORIA_MIN = 30;   // depois disso a gestão é avisada pela ponte
const emChave = (c) => c?.situacao === 'aberta' && c.etapa === 'chave';
export const vistoriaAtrasada = (c, agora = Date.now()) => emChave(c) && agora > ms(c.saida) + VISTORIA_MIN * 60e3;

function iniciarVistoria() {
  if (!emChave(minha)) return;
  rascunho = { tipo: 'vistoria', km: null, comb: null, fotos: {}, avaria: false, avDesc: '', avGrav: 'leve', avFotos: {}, erro: '' };
  renderVistoria();
  mostrar('tela-retirada');
}

function renderVistoria() {
  const r = rascunho, c = minha;
  if (!r || r.tipo !== 'vistoria' || !c) return;
  const v = estado.viaturas.find((x) => x.id === c.vtrId) || { prefixo: c.vtrPrefixo, kmAtual: 0 };
  const kmVal = r.km ?? v.kmAtual;
  $('#retirada-conteudo').innerHTML = `
    <div class="linha separa"><div><span class="rotulo">Cautela ${esc(c.numero)} · 2ª etapa</span><h1 style="margin:0">Vistoria da viatura</h1></div><button type="button" class="btn leve" data-c="cancelar">Voltar</button></div>
    <div class="caixa pilha">
      <div class="linha">${chaveiro(v)}${placa(v.placa)}<span class="suave">chave retirada ${dataHora(c.saida)}</span></div>
      <label>KM no painel<input type="number" inputmode="numeric" data-f="km" value="${esc(kmVal)}"></label>
      <span class="dica">A última devolução registrou <b>${km(v.kmAtual)} km</b>. Confira com o painel.</span>
      <div id="aviso-km" class="alerta-caixa atencao" ${Number(kmVal) === v.kmAtual ? 'hidden' : ''}>KM diferente do último registro. A diferença vai para o gestor.</div>
      <div><span class="rotulo">Combustível</span>${seletorComb(r.comb)}</div>
      <div><span class="rotulo">Fotos da viatura (5)</span><div class="fotos">${FOTOS.map(([k, t]) => blocoFoto(k, t, r.fotos[k], 'fotos')).join('')}</div></div>
      ${blocoAvaria('Encontrou avaria?', 'A avaria fica registrada com fotos e ligada à cautela anterior, para apuração. Avaria grave tira a viatura de uso e cancela esta cautela.')}
      <span class="dica">Sem internet aqui? Pode concluir: o app guarda e envia quando o sinal voltar. Só não feche o app antes.</span>
    </div>
    ${r.erro ? `<div class="alerta-caixa erro" role="alert">${esc(r.erro)}</div>` : ''}
    <div class="linha separa"><button type="button" class="btn leve" data-c="desistir">Desistir e devolver a chave</button>
      <button type="button" class="btn prim" data-c="concluir-vistoria" id="btn-vistoria">Concluir cautela</button></div>`;
}

function validarVistoria() {
  const r = rascunho, v = estado.viaturas.find((x) => x.id === minha.vtrId);
  const k = Number(r.km ?? v?.kmAtual);
  if (!Number.isInteger(k) || k < 0) return 'Informe o KM do painel (só números).';
  if (r.comb == null) return 'Marque o nível de combustível.';
  const falta = fotosFaltando(r.fotos);
  if (falta.length) return 'Faltam fotos: ' + falta.join(', ') + '.';
  if (r.avaria && r.avDesc.trim().length < 5) return 'Descreva a avaria encontrada.';
  if (r.avaria && !r.avFotos.f1) return 'Fotografe a avaria.';
  return '';
}

async function concluirVistoria() {
  const r = rascunho, c = minha;
  r.erro = validarVistoria();
  if (r.erro) { renderVistoria(); return window.scrollTo(0, document.body.scrollHeight); }
  const v = estado.viaturas.find((x) => x.id === c.vtrId);
  if (r.avaria && r.avGrav === 'grave') return cancelarPorAvaria();
  const botao = $('#btn-vistoria'); if (botao) { botao.disabled = true; botao.textContent = 'Registrando…'; }
  const kmSaida = Number(r.km ?? v.kmAtual);
  const dados = { etapa: 'em_uso', kmSaida, combSaida: r.comb, divergenciaKm: kmSaida !== v.kmAtual ? v.kmAtual : null, vistoriaEm: serverTimestamp() };
  try {
    const lote = writeBatch(db);
    lote.update(doc(db, 'cautelas', c.id), dados);
    lote.update(doc(db, 'viaturas', v.id), { kmAtual: kmSaida, combNivel: r.comb, atualizadoEm: serverTimestamp() });
    let avariaId = null;
    if (r.avaria) {
      const avRef = doc(collection(db, 'avarias'));
      avariaId = avRef.id;
      lote.set(avRef, {
        vtrId: v.id, vtrPrefixo: v.prefixo, cautelaId: c.id, origemProvavel: v.ultimaCautela || null,
        descricao: r.avDesc.trim(), gravidade: 'leve', situacao: 'aberta', registradaPor: estado.eu.uid,
        registradaNome: nomeMilitar(estado.eu), em: serverTimestamp(),
      });
    }
    await gravarLote(lote);
    await enfileirar('retirada', c.id, r.fotos);
    if (avariaId) await enfileirar('avaria', avariaId, r.avFotos);
    ultima = { ...c, ...dados, vistoriaEm: Timestamp.now() };
    rascunho = null;
    telaConcluida('vistoria', v);
  } catch (err) {
    console.error(err);
    r.erro = traduzirErro(err);
    renderVistoria();
    window.scrollTo(0, document.body.scrollHeight);
  }
}

// Sem sinal na garagem: o Firestore guarda a gravação e envia quando voltar; não espera a confirmação
// por mais de 8 s para o militar não ficar preso na tela.
async function gravarLote(lote) {
  const envio = lote.commit();
  const r = await Promise.race([envio.then(() => 'ok'), new Promise((ok) => setTimeout(() => ok('espera'), 8000))]);
  if (r === 'espera') {
    if (navigator.onLine) await envio;   // com internet, é só lentidão: espera de verdade (e mostra erro, se houver)
    else envio.catch((e) => console.error('gravação pendente:', e));
  }
}

// Cancela antes do uso: desistência ou avaria grave na vistoria. A chave volta ao claviculário.
async function cancelarAntesDoUso(motivo, avaria = null) {
  const c = minha, v = estado.viaturas.find((x) => x.id === c.vtrId);
  const lote = writeBatch(db);
  let avariaId = null;
  const dadosV = { cautelaAtual: null, atualizadoEm: serverTimestamp() };
  if (avaria) {
    const avRef = doc(collection(db, 'avarias'));
    avariaId = avRef.id;
    lote.set(avRef, {
      vtrId: v.id, vtrPrefixo: v.prefixo, cautelaId: c.id, origemProvavel: v.ultimaCautela || null,
      descricao: avaria.desc, gravidade: 'grave', situacao: 'aberta', registradaPor: estado.eu.uid,
      registradaNome: nomeMilitar(estado.eu), em: serverTimestamp(),
    });
    Object.assign(dadosV, { situacao: 'manutencao', motivoSituacao: ('Avaria grave: ' + avaria.desc).slice(0, 200), avariaBloqueio: avRef.id });
  }
  lote.update(doc(db, 'cautelas', c.id), { situacao: 'cancelada', canceladaEm: serverTimestamp(), motivoCancelamento: motivo.slice(0, 200), encerradaPor: estado.eu.uid });
  lote.update(doc(db, 'viaturas', v.id), dadosV);
  lote.update(doc(db, 'usuarios', estado.eu.uid), { cautelaAtual: null });
  await lote.commit();
  if (avariaId && avaria.fotos) await enfileirar('avaria', avariaId, avaria.fotos);
  ultima = { ...c, situacao: 'cancelada', canceladaEm: Timestamp.now(), motivoCancelamento: motivo };
  rascunho = null;
  telaConcluida('cancelada', v, !!avaria);
}

async function cancelarPorAvaria() {
  const r = rascunho;
  const botao = $('#btn-vistoria'); if (botao) { botao.disabled = true; botao.textContent = 'Registrando…'; }
  try {
    await cancelarAntesDoUso('Avaria grave na vistoria: ' + r.avDesc.trim(), { desc: r.avDesc.trim(), fotos: r.avFotos });
  } catch (err) {
    console.error(err);
    r.erro = traduzirErro(err);
    renderVistoria();
  }
}

function pedirDesistencia() {
  if (!emChave(minha)) return;
  const v = estado.viaturas.find((x) => x.id === minha.vtrId) || { prefixo: minha.vtrPrefixo };
  const m = abrirModal(`<h2>Desistir da cautela</h2>
    <p>A cautela ${esc(minha.numero)} da ${chaveiro(v)} fica registrada como <b>cancelada antes do uso</b> e o claviculário abre para você pendurar a chave.</p>
    <div class="linha separa"><button type="button" class="btn" data-fechar-modal>Voltar</button><button type="button" class="btn perigo" id="desistir-ok">Desistir e devolver a chave</button></div>`);
  m.querySelector('#desistir-ok').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { fecharModal(); await cancelarAntesDoUso('Desistiu antes do uso'); } catch (err) { console.error(err); mensagem(traduzirErro(err), true); }
  });
}

async function enfileirar(momento, ref, fotos) {
  for (const [slot, f] of Object.entries(fotos || {})) {
    if (!f?.blob) continue;
    await ponte.enfileirarFoto({ momento, ref, slot, foto: f.blob });
  }
}

/* ---------- devolução ---------- */
function iniciarDevolucao() {
  if (!minha) return;
  rascunho = { tipo: 'devolucao', km: '', kmOk: false, comb: null, fotos: {}, obs: '', avaria: false, avDesc: '', avGrav: 'leve', avFotos: {}, abast: false, litros: '', valor: '', posto: '', justComb: '', erro: '' };
  renderDevolucao();
  mostrar('tela-devolucao');
}

function renderDevolucao() {
  const r = rascunho, c = minha;
  if (!r || r.tipo !== 'devolucao' || !c) return;
  const v = estado.viaturas.find((x) => x.id === c.vtrId) || { prefixo: c.vtrPrefixo };
  const rodou = r.km !== '' ? Number(r.km) - c.kmSaida : null;
  $('#devolucao-conteudo').innerHTML = `
    <div class="linha separa"><div><span class="rotulo">Devolução · ${esc(c.numero)}</span><h1 style="margin:0">Devolver viatura</h1></div><button type="button" class="btn leve" data-c="cancelar">Cancelar</button></div>
    <div class="caixa pilha">
      <div class="linha">${chaveiro(v)}${placa(v.placa)}<span class="suave">saiu ${dataHora(c.saida)} com ${km(c.kmSaida)} km</span></div>
      <label>KM no painel agora<input type="number" inputmode="numeric" data-f="km" value="${esc(r.km)}" placeholder="${c.kmSaida}"></label>
      <span class="dica" id="km-rodado">${rodou != null && rodou >= 0 ? `Rodou <b>${km(rodou)} km</b> nesta cautela.` : 'Não pode ser menor que o KM de saída.'}</span>
      <label class="opcao" id="km-confirma" ${rodou != null && rodou > KM_ALERTA ? '' : 'hidden'}><input type="checkbox" data-f="kmOk" ${r.kmOk ? 'checked' : ''}> Confirmo o KM: mais de ${KM_ALERTA} km rodados</label>
      <div><span class="rotulo">Combustível</span>${seletorComb(r.comb)}</div>
      ${r.comb === 0 ? `<div class="recuo erro"><div class="alerta-caixa erro">Abaixo de 1/4: registre o abastecimento ou justifique.</div>
        <label class="opcao"><input type="checkbox" data-f="abast" ${r.abast ? 'checked' : ''}> Abasteci durante a cautela</label>
        ${r.abast ? `<div class="filtros"><label>Litros<input type="number" inputmode="decimal" data-f="litros" value="${esc(r.litros)}"></label>
          <label>Valor (R$)<input type="number" inputmode="decimal" data-f="valor" value="${esc(r.valor)}"></label>
          <label>Posto<input data-f="posto" maxlength="80" value="${esc(r.posto)}"></label></div>`
        : `<label>Justificativa<input data-f="justComb" maxlength="200" value="${esc(r.justComb)}" placeholder="Ex.: posto credenciado fechado"></label>`}</div>` : ''}
      <div><span class="rotulo">Fotos da viatura (5)</span><div class="fotos">${FOTOS.map(([k, t]) => blocoFoto(k, t, r.fotos[k], 'fotos')).join('')}</div></div>
      ${blocoAvaria('Houve avaria durante a cautela?', 'Registre com fotos. Avaria grave tira a viatura de uso até o gestor liberar.')}
      <label>Observações (opcional)<textarea data-f="obs" maxlength="500">${esc(r.obs)}</textarea></label>
    </div>
    ${r.erro ? `<div class="alerta-caixa erro" role="alert">${esc(r.erro)}</div>` : ''}
    <button type="button" class="primario" data-c="assinar-devolucao" id="btn-assinar">${ICONE.digital}Assinar devolução</button>`;
}

function validarDevolucao() {
  const r = rascunho, c = minha;
  const k = Number(r.km);
  if (r.km === '' || !Number.isInteger(k)) return 'Informe o KM do painel (só números).';
  if (k < c.kmSaida) return `O KM não pode ser menor que o de saída (${km(c.kmSaida)}).`;
  if (k - c.kmSaida > 5000) return 'KM muito acima do de saída. Confira o painel.';
  if (k - c.kmSaida > KM_ALERTA && !r.kmOk) return 'Confirme o KM: a quilometragem rodada está acima do normal.';
  if (r.comb == null) return 'Marque o nível de combustível.';
  if (r.comb === 0 && r.abast && (!(Number(r.litros) > 0) || !(Number(r.valor) >= 0) || r.valor === '')) return 'Informe litros e valor do abastecimento.';
  if (r.comb === 0 && !r.abast && r.justComb.trim().length < 5) return 'Justifique a devolução com combustível na reserva.';
  const falta = fotosFaltando(r.fotos);
  if (falta.length) return 'Faltam fotos: ' + falta.join(', ') + '.';
  if (r.avaria && r.avDesc.trim().length < 5) return 'Descreva a avaria.';
  if (r.avaria && !r.avFotos.f1) return 'Fotografe a avaria.';
  return '';
}

async function assinarDevolucao() {
  const r = rascunho, c = minha;
  r.erro = validarDevolucao();
  if (r.erro) { renderDevolucao(); window.scrollTo(0, document.body.scrollHeight); return; }
  const assinatura = await assinar('Assinar devolução', `Viatura ${c.vtrPrefixo} · ${km(Number(r.km))} km`);
  if (!assinatura) return;
  const botao = $('#btn-assinar'); if (botao) { botao.disabled = true; botao.textContent = 'Registrando…'; }
  try {
    const res = await gravarDevolucao(c, {
      km: Number(r.km), comb: r.comb, obs: r.obs.trim() || null,
      justComb: r.comb === 0 && !r.abast ? r.justComb.trim() : null,
      abastecimento: r.comb === 0 && r.abast ? { litros: Number(r.litros), valor: Number(r.valor), posto: r.posto.trim() || null } : null,
      avaria: r.avaria ? { descricao: r.avDesc.trim(), gravidade: r.avGrav } : null,
    }, assinatura);
    await enfileirar('devolucao', c.id, r.fotos);
    if (res.avariaId) await enfileirar('avaria', res.avariaId, r.avFotos);
    const v = estado.viaturas.find((x) => x.id === c.vtrId) || { prefixo: c.vtrPrefixo };
    ultima = { ...c, situacao: 'encerrada', devolucao: Timestamp.now(), kmRetorno: Number(r.km), combRetorno: r.comb, assinaturaRetorno: { metodo: assinatura.metodo, em: Timestamp.now() } };
    rascunho = null;
    telaConcluida('devolucao', v);
  } catch (err) {
    console.error(err);
    r.erro = traduzirErro(err);
    renderDevolucao();
    window.scrollTo(0, document.body.scrollHeight);
  }
}

/**
 * Grava a devolução (usada pelo próprio militar e pela gestão, que pode encerrar em último caso).
 * dados: { km, comb, obs, justComb, abastecimento?, avaria? }
 */
export async function gravarDevolucao(c, dados, assinatura) {
  const uid = estado.eu.uid;
  const lote = writeBatch(db);
  lote.update(doc(db, 'cautelas', c.id), {
    situacao: 'encerrada', devolucao: serverTimestamp(), kmRetorno: dados.km, combRetorno: dados.comb,
    assinaturaRetorno: { metodo: assinatura.metodo, em: serverTimestamp() },
    obs: dados.obs || null, justComb: dados.justComb || null, encerradaPor: uid,
  });
  lote.update(doc(db, 'viaturas', c.vtrId), { cautelaAtual: null, ultimaCautela: c.id, kmAtual: dados.km, combNivel: dados.comb, atualizadoEm: serverTimestamp() });
  lote.update(doc(db, 'usuarios', c.userId), { cautelaAtual: null });
  if (dados.abastecimento && c.userId === uid) {
    lote.set(doc(collection(db, 'abastecimentos')), {
      cautelaId: c.id, vtrId: c.vtrId, vtrPrefixo: c.vtrPrefixo, userId: uid, userNome: nomeMilitar(estado.eu),
      em: serverTimestamp(), km: dados.km, ...dados.abastecimento,
    });
  }
  let avariaId = null;
  const avLeve = dados.avaria && dados.avaria.gravidade === 'leve' && c.userId === uid;
  if (avLeve) {
    const avRef = doc(collection(db, 'avarias'));
    avariaId = avRef.id;
    lote.set(avRef, {
      vtrId: c.vtrId, vtrPrefixo: c.vtrPrefixo, cautelaId: c.id, origemProvavel: c.id, descricao: dados.avaria.descricao,
      gravidade: 'leve', situacao: 'aberta', registradaPor: uid, registradaNome: nomeMilitar(estado.eu), em: serverTimestamp(),
    });
  }
  await lote.commit();
  // Avaria grave: depois da devolução, registra e tira a viatura de uso (gravação separada)
  if (dados.avaria && !avLeve) {
    const lote2 = writeBatch(db);
    const avRef = doc(collection(db, 'avarias'));
    avariaId = avRef.id;
    lote2.set(avRef, {
      vtrId: c.vtrId, vtrPrefixo: c.vtrPrefixo, cautelaId: null, origemProvavel: c.id, descricao: dados.avaria.descricao,
      gravidade: dados.avaria.gravidade, situacao: 'aberta', registradaPor: uid, registradaNome: nomeMilitar(estado.eu), em: serverTimestamp(),
    });
    if (dados.avaria.gravidade === 'grave') {
      lote2.update(doc(db, 'viaturas', c.vtrId), {
        situacao: 'manutencao', motivoSituacao: ('Avaria grave: ' + dados.avaria.descricao).slice(0, 200), avariaBloqueio: avRef.id, atualizadoEm: serverTimestamp(),
      });
    }
    await lote2.commit();
  }
  return { avariaId };
}

/* ---------- concluída ---------- */
// tipo: 'chave' (1ª etapa), 'vistoria' (2ª etapa), 'cancelada' (antes do uso) ou 'devolucao'
function telaConcluida(tipo, v, porAvaria = false) {
  const c = ultima;
  const fotosTxt = !ponte.ponteLigada() ? '<p class="pequeno">As fotos ficaram guardadas no celular e sobem para o Drive assim que o envio for ligado.</p>'
    : '<p class="pequeno">As fotos estão subindo para o Drive em segundo plano; pode guardar o celular.</p>';
  const TELAS = {
    chave: `<section class="caixa concluido">
      <div class="digital ok">${ICONE.ok}</div>
      <span class="rotulo">Cautela ${esc(c.numero)}${c.emergencia ? ' de emergência' : ''} assinada às ${hora(Date.now())}</span>
      <h1 style="margin:0">${c.emergencia ? 'Cautela registrada' : 'Retire a chave'}</h1>
      ${chaveiro(v, 'xl')}
      <div class="linha" style="justify-content:center">${placa(v.placa)}<span class="suave">${esc(v.modelo || '')}</span></div>
      <div id="clav-abertura" class="clav-lugar"></div>
      <p>${c.emergencia ? 'A abertura de emergência ficou registrada com esta cautela. Faça a <b>vistoria</b> da viatura (KM, combustível e fotos) assim que puder.' : `Agora vá até a viatura e faça a <b>vistoria</b> (KM, combustível e fotos) em até ${VISTORIA_MIN} min.`} Volta prevista para ${dataHora(c.previsao)}.</p>
      <div class="linha" style="justify-content:center"><button type="button" class="btn" data-c="inicio">Ir para o início</button><button type="button" class="btn prim" data-c="vistoria">Fazer vistoria</button></div>
    </section>`,
    vistoria: `<section class="caixa concluido">
      <div class="digital ok">${ICONE.ok}</div>
      <span class="rotulo">Cautela ${esc(c.numero)} · vistoria às ${hora(Date.now())}</span>
      <h1 style="margin:0">Cautela concluída</h1>
      ${chaveiro(v, 'xl')}
      <p>A viatura está em seu nome até a devolução. Volta prevista para ${dataHora(c.previsao)}.</p>
      ${fotosTxt}
      <div class="linha" style="justify-content:center"><button type="button" class="btn" data-c="ver-ultima">Ver cautela</button><button type="button" class="btn prim" data-c="inicio">Ir para o início</button></div>
    </section>`,
    cancelada: `<section class="caixa concluido">
      <div class="digital ok">${ICONE.ok}</div>
      <span class="rotulo">Cautela ${esc(c.numero)} cancelada antes do uso</span>
      <h1 style="margin:0">Devolva a chave</h1>
      <p>Pendure a chave da ${chaveiro(v)} no claviculário.</p>
      ${porAvaria ? '<div class="alerta-caixa atencao">A viatura saiu de uso pela avaria grave e o gestor foi avisado. Depois de guardar a chave, cautele outra viatura.</div>' : ''}
      <div id="clav-abertura" class="clav-lugar"></div>
      <div class="linha" style="justify-content:center"><button type="button" class="btn prim" data-c="inicio">Ir para o início</button></div>
    </section>`,
    devolucao: `<section class="caixa concluido">
      <div class="digital ok">${ICONE.ok}</div>
      <h1 style="margin:0">Devolução registrada</h1>
      <p>Agora guarde a chave da ${chaveiro(v)} no claviculário.</p>
      <div id="clav-abertura" class="clav-lugar"></div>
      <dl class="kv" style="text-align:left"><dt>Rodou</dt><dd>${km(c.kmRetorno - c.kmSaida)} km</dd><dt>Duração</dt><dd>${duracao(ms(c.devolucao) - ms(c.saida))}</dd><dt>Combustível</dt><dd>${combMini(c.combRetorno)}</dd></dl>
      <div class="linha" style="justify-content:center"><button type="button" class="btn" data-c="ver-ultima">Ver cautela e termo</button><button type="button" class="btn prim" data-c="inicio">Ir para o início</button></div>
    </section>`,
  };
  $('#concluida-conteudo').innerHTML = TELAS[tipo];
  mostrar('tela-concluida');
  const tipoClav = { chave: c.emergencia ? null : 'retirada', cancelada: 'devolucao', devolucao: 'devolucao' }[tipo];
  if (tipoClav) acompanharAbertura($('#clav-abertura'), { cautelaId: c.id, tipo: tipoClav, prefixo: v.prefixo, tela: 'tela-concluida' });
}

// Pedir a abertura de novo (porta que não abriu a tempo, app fechado antes de pegar a chave)
function abrirClaviculario(cautelaId, tipo, prefixo) {
  let acomp = null;
  const m = abrirModal(`<div id="clav-modal"></div>
    <div class="linha separa"><span></span><button type="button" class="btn" data-fechar-modal>Fechar</button></div>`, () => acomp?.parar());
  acomp = acompanharAbertura(m.querySelector('#clav-modal'), { cautelaId, tipo, prefixo });
}

/* ---------- abastecimento durante a cautela ---------- */
function abrirAbastecimento() {
  if (!minha) return;
  rascunho = { tipo: 'abastecimento', fotos: {} };
  const m = abrirModal(`
    <h2>Registrar abastecimento</h2>
    <form id="form-abast" class="filtros" style="margin:0">
      <label>Litros<input name="litros" type="number" inputmode="decimal" step="0.01" required></label>
      <label>Valor (R$)<input name="valor" type="number" inputmode="decimal" step="0.01" required></label>
      <label>KM no painel<input name="km" type="number" inputmode="numeric" required></label>
      <label>Posto<input name="posto" maxlength="80"></label>
    </form>
    <div><span class="rotulo">Foto do cupom</span><div class="fotos" id="cupom-foto">${blocoFoto('cupom', 'Cupom fiscal', null, 'fotos')}</div></div>
    <p class="pequeno" id="erro-abast" style="color:var(--erro)" hidden></p>
    <div class="linha separa"><button type="button" class="btn" data-fechar-modal>Cancelar</button><button type="button" class="btn prim" id="salvar-abast">Salvar</button></div>`,
  () => { if (rascunho?.tipo === 'abastecimento') rascunho = null; });
  m.querySelector('#salvar-abast').addEventListener('click', async (e) => {
    const f = m.querySelector('#form-abast');
    const litros = Number(f.litros.value), valor = Number(f.valor.value), kmP = Number(f.km.value);
    const erro = m.querySelector('#erro-abast');
    const falha = (t) => { erro.textContent = t; erro.hidden = false; };
    if (!(litros > 0) || !(valor >= 0) || f.valor.value === '' || !Number.isInteger(kmP)) return falha('Informe litros, valor e KM.');
    if (kmP < minha.kmSaida) return falha(`O KM não pode ser menor que o de saída (${km(minha.kmSaida)}).`);
    e.target.disabled = true;
    try {
      const ref = doc(collection(db, 'abastecimentos'));
      const lote = writeBatch(db);
      lote.set(ref, {
        cautelaId: minha.id, vtrId: minha.vtrId, vtrPrefixo: minha.vtrPrefixo, userId: estado.eu.uid, userNome: nomeMilitar(estado.eu),
        em: serverTimestamp(), km: kmP, litros, valor, posto: f.posto.value.trim() || null,
      });
      await lote.commit();
      if (rascunho?.fotos?.cupom) await enfileirar('cupom', ref.id, { cupom: rascunho.fotos.cupom });
      rascunho = null;
      fecharModal();
      mensagem('Abastecimento registrado.');
    } catch (err) {
      console.error(err);
      falha(traduzirErro(err));
      e.target.disabled = false;
    }
  });
}

/* ---------- minhas cautelas ---------- */
let listaMinhas = [];
document.getElementById('cartao-minhas')?.addEventListener('click', async () => {
  mostrar('tela-minhas');
  const caixa = $('#minhas-lista');
  caixa.innerHTML = '<p class="vazio">Carregando…</p>';
  try {
    const snap = await getDocs(query(collection(db, 'cautelas'), where('userId', '==', estado.eu.uid)));
    listaMinhas = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.seq - a.seq);
    caixa.innerHTML = listaMinhas.length ? listaMinhas.map((c) => {
      const v = estado.viaturas.find((x) => x.id === c.vtrId) || { prefixo: c.vtrPrefixo, modelo: '' };
      const [st, txt] = situacaoCautela(c);
      return `<button type="button" class="vitem" data-c="abrir-cautela" data-id="${c.id}">${figura(v)}<div><div class="meta">${chaveiro(v)}<span class="pequeno suave">${esc(c.numero)}</span></div><div class="sub">${dataHora(c.saida)} · ${esc(c.missao)}</div></div><div>${selo(st, txt)}</div></button>`;
    }).join('') : '<p class="vazio">Você ainda não fez nenhuma cautela.</p>';
  } catch (err) {
    console.error(err);
    caixa.innerHTML = `<p class="vazio">${esc(traduzirErro(err))}</p>`;
  }
});
