// SisCautela EsFO — turmas e pelotões.
// O ano pertence à TURMA, não ao militar: ao passar a turma de ano, todos os dela mudam juntos.
// O militar guarda só a turma (turmaId) e o pelotão. Nada muda sozinho: a gestão confirma.
import {
  collection, doc, onSnapshot, addDoc, updateDoc, writeBatch, serverTimestamp, deleteField
} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js';
import {
  auth, db, estado, avisar, $, mensagem, traduzirErro, abrirModal, fecharModal, ehGestao, esc, dataCurta,
  VINCULOS, ORGAOS, vinculoDe, dadosVinculo, POSTOS, PELOTOES, nomeTurma, turmaTexto, turmaDe, nomeMilitar
} from './nucleo.js';

// Situação da EsFO em dezembro de 2026 (botão "Criar as turmas atuais")
const TURMAS_ATUAIS = [
  { curso: 'CFO', ano: 1, sufixo: '1', anos: 2, proxima: '2027-01' },
  { curso: 'CFO', ano: 1, sufixo: '2', anos: 2, proxima: '2027-07' },
  { curso: 'CFO', ano: 3, sufixo: '', anos: 3, proxima: '2027-07' },
];

let parar = null, tentativas = 0, espera = null;
// Logo depois de confirmar o e-mail, o login pode ainda trazer a credencial antiga ("e-mail não confirmado")
// e o banco recusa a lista. Nesse caso renova a credencial e tenta de novo, em vez de mostrar a lista vazia.
export function iniciarTurmas() {
  if (parar) return;
  estado.turmasCarregadas = false;
  parar = onSnapshot(collection(db, 'turmas'), (s) => {
    tentativas = 0; estado.turmasCarregadas = true; estado.turmasErro = false;
    estado.turmas = s.docs.map((d) => ({ id: d.id, ...d.data() }));
    avisar('turmas', estado.turmas);
  }, async (err) => {
    console.error(err); parar = null;
    if (tentativas++ < 4) {
      try { await auth.currentUser?.getIdToken(true); } catch { /* sem rede: tenta de novo mesmo assim */ }
      espera = setTimeout(iniciarTurmas, 1500 * tentativas);
    } else { estado.turmasErro = true; avisar('turmas', estado.turmas); }
  });
}
export function pararTurmas() { parar?.(); parar = null; clearTimeout(espera); tentativas = 0; estado.turmas = []; estado.turmasCarregadas = false; estado.turmasErro = false; }
export function tentarTurmasDeNovo() { pararTurmas(); iniciarTurmas(); }

/* ---------- apoio ---------- */
const ordem = (a, b) => a.curso.localeCompare(b.curso) || (a.ano || 0) - (b.ano || 0) || a.sufixo.localeCompare(b.sufixo);
export const turmasAtivas = (curso) => estado.turmas.filter((t) => t.situacao === 'ativa' && (!curso || t.curso === curso)).sort(ordem);
const mesHoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const mesBR = (m) => (m ? m.split('-').reverse().join('/') : '');
const MES = /^20\d\d-(0[1-9]|1[0-2])$/;
export const turmaVencida = (t) => t.situacao === 'ativa' && !!t.proxima && t.proxima <= mesHoje();
const ultimoAno = (t) => t.curso !== 'CFO' || t.ano >= t.anos;
const marca = () => ({ atualizadoPor: estado.eu.uid, atualizadoEm: serverTimestamp() });
const repetida = (t, menosId) => turmasAtivas().some((x) => x.id !== menosId && nomeTurma(x) === nomeTurma(t));

const opcoes = (lista, atual, vazio = 'Selecione') => `<option value="">${vazio}</option>` +
  lista.map(([v, n]) => `<option value="${esc(v)}" ${v === atual ? 'selected' : ''}>${esc(n)}</option>`).join('');
export const opcoesTurma = (curso, atual) => opcoes(turmasAtivas(curso).map((t) => [t.id, nomeTurma(t)]), atual);
export const opcoesPelotao = (atual) => opcoes(PELOTOES.map((p) => [p, p]), atual);

function falhar(m, texto) {
  const p = m.querySelector('[data-erro]');
  p.textContent = texto; p.hidden = !texto;
}
const rodape = (id, texto, perigo) => `<p class="pequeno" data-erro style="color:var(--erro)" hidden></p>
  <div class="linha separa"><button type="button" class="btn" data-fechar-modal>Voltar</button><button type="button" class="btn ${perigo ? 'perigo' : 'prim'}" id="${id}">${texto}</button></div>`;

// Grava com o botão travado e mostra o erro sem fechar a janela
async function gravar(m, botao, fn, ok) {
  botao.disabled = true;
  try { await fn(); fecharModal(); mensagem(ok); } catch (err) {
    console.error(err); botao.disabled = false; falhar(m, traduzirErro(err));
  }
}

/* ---------- aba Turmas (gestão) ---------- */
export function renderizarTurmas(caixa, usuarios) {
  const daTurma = (t) => usuarios.filter((u) => u.turmaId === t.id && u.situacao === 'ativo').length;
  const ativas = turmasAtivas();
  const fechadas = estado.turmas.filter((t) => t.situacao === 'encerrada').sort(ordem);
  const semTurma = usuarios.filter((u) => u.situacao === 'ativo' && u.curso !== 'OFICIAL' && !turmaDe(u)).length;
  caixa.innerHTML = `<button type="button" class="primario" data-t="nova">Nova turma</button>
    ${estado.turmas.length ? '' : `<div class="ficha"><p>Nenhuma turma cadastrada. Sem turma, cadete e aluno não conseguem enviar o cadastro.</p>
      <button type="button" class="primario" data-t="atuais">Criar as turmas atuais (${TURMAS_ATUAIS.map(nomeTurma).join(', ')})</button></div>`}
    ${semTurma ? `<p class="pequeno">${semTurma} militar${semTurma > 1 ? 'es ativos' : ' ativo'} sem turma definida. Cada um pode informar em "Meus dados".</p>` : ''}
    ${ativas.map((t) => {
      const n = daTurma(t);
      return `<article class="item"><div class="item-topo"><span class="item-nome">${esc(nomeTurma(t))}</span><span class="item-num">${n} ativo${n === 1 ? '' : 's'}</span></div>
        <div class="item-det">${ultimoAno(t) ? 'Término' : `Passa para o ${t.ano + 1}º ano`}: ${t.proxima ? `previsto para ${mesBR(t.proxima)}` : 'sem data prevista'}</div>
        ${turmaVencida(t) ? '<span class="selo s-atrasada">Chegou a data prevista</span>' : ''}
        <div class="item-acoes"><button type="button" class="btn-acao ${turmaVencida(t) ? 'aprovar' : ''}" data-t="${ultimoAno(t) ? 'encerrar' : 'avancar'}" data-id="${t.id}">${ultimoAno(t) ? 'Encerrar turma' : `Passar para o ${t.ano + 1}º ano`}</button>
        <button type="button" class="btn-acao" data-t="editar" data-id="${t.id}">Editar</button></div></article>`;
    }).join('')}
    ${fechadas.length ? `<h3>Encerradas</h3>${fechadas.map((t) => `<article class="item"><div class="item-topo"><span class="item-nome">${esc(nomeTurma(t))}</span><span class="item-num">encerrada em ${dataCurta(t.atualizadoEm)}</span></div></article>`).join('')}` : ''}`;
  caixa.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => {
    const t = estado.turmas.find((x) => x.id === b.dataset.id);
    ({ nova: () => formTurma(null), editar: () => formTurma(t), avancar: () => avancar(t, daTurma(t)), encerrar: () => encerrar(t, usuarios), atuais: () => criarAtuais(b) })[b.dataset.t]();
  }));
}

async function criarAtuais(botao) {
  if (!ehGestao() || estado.turmas.length) return;
  botao.disabled = true;
  try {
    const lote = writeBatch(db);
    TURMAS_ATUAIS.forEach((t) => lote.set(doc(collection(db, 'turmas')), { ...t, situacao: 'ativa', ...marca() }));
    await lote.commit();
    mensagem('Turmas criadas. Confira as datas previstas em "Editar".');
  } catch (err) { console.error(err); botao.disabled = false; mensagem(traduzirErro(err), true); }
}

function formTurma(t) {
  const m = abrirModal(`<h2>${t ? `Editar ${esc(nomeTurma(t))}` : 'Nova turma'}</h2>
    <label>Curso<select id="t-curso">${['CFO', 'CHOE'].map((c) => `<option ${t?.curso === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    <label data-cfo>Ano atual<select id="t-ano">${[1, 2, 3].map((a) => `<option value="${a}" ${t?.ano === a ? 'selected' : ''}>${a}º ano</option>`).join('')}</select></label>
    <label data-cfo>Duração do curso<select id="t-anos">${[2, 3].map((a) => `<option value="${a}" ${(t?.anos || 2) === a ? 'selected' : ''}>${a} anos</option>`).join('')}</select></label>
    <label>Divisão da turma<select id="t-suf">${[['', 'Sem divisão'], ['1', '/1'], ['2', '/2']].map(([v, n]) => `<option value="${v}" ${(t?.sufixo || '') === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    <label>Mês previsto da próxima mudança<input type="month" id="t-prox" placeholder="AAAA-MM" value="${esc(t?.proxima || '')}"><span class="dica">Passagem de ano ou término. Serve só de lembrete.</span></label>
    ${rodape('t-ok', 'Salvar')}`);
  const v = (id) => m.querySelector(id).value;
  const ajustar = () => m.querySelectorAll('[data-cfo]').forEach((el) => { el.hidden = v('#t-curso') !== 'CFO'; });
  m.querySelector('#t-curso').disabled = !!t;
  m.querySelector('#t-curso').addEventListener('change', ajustar); ajustar();
  m.querySelector('#t-ok').addEventListener('click', (e) => {
    const cfo = v('#t-curso') === 'CFO';
    const d = { curso: v('#t-curso'), ano: cfo ? Number(v('#t-ano')) : null, anos: cfo ? Number(v('#t-anos')) : null, sufixo: v('#t-suf'), proxima: v('#t-prox').trim() || null };
    if (cfo && d.ano > d.anos) return falhar(m, 'O ano atual não pode passar da duração do curso.');
    if (d.proxima && !MES.test(d.proxima)) return falhar(m, 'Informe o mês no formato AAAA-MM. Ex.: 2027-07.');
    if (repetida(d, t?.id)) return falhar(m, `Já existe uma turma ativa chamada ${nomeTurma(d)}.`);
    gravar(m, e.currentTarget, () => (t ? updateDoc(doc(db, 'turmas', t.id), { ...d, ...marca() })
      : addDoc(collection(db, 'turmas'), { ...d, situacao: 'ativa', ...marca() })), 'Turma salva.');
  });
}

function avancar(t, n) {
  const nova = { ...t, ano: t.ano + 1 };
  if (repetida(nova, t.id)) return mensagem(`Já existe uma turma ativa chamada ${nomeTurma(nova)}. Avance ou encerre essa primeiro.`, true);
  const m = abrirModal(`<h2>${esc(nomeTurma(t))} → ${esc(nomeTurma(nova))}</h2>
    <p>${n} militar${n === 1 ? ' ativo passa' : 'es ativos passam'} para o ${nova.ano}º ano de uma vez. Pelotões e cautelas antigas não mudam.</p>
    <label>Mês previsto ${ultimoAno(nova) ? 'do término' : 'da próxima mudança'} (opcional)<input type="month" id="t-prox" placeholder="AAAA-MM"></label>
    ${rodape('t-ok', `Passar para o ${nova.ano}º ano`)}`);
  m.querySelector('#t-ok').addEventListener('click', (e) => {
    const proxima = m.querySelector('#t-prox').value.trim() || null;
    if (proxima && !MES.test(proxima)) return falhar(m, 'Informe o mês no formato AAAA-MM. Ex.: 2027-07.');
    gravar(m, e.currentTarget, () => updateDoc(doc(db, 'turmas', t.id), { ano: nova.ano, proxima, ...marca() }), `Turma agora é ${nomeTurma(nova)}.`);
  });
}

function encerrar(t, usuarios) {
  const gente = usuarios.filter((u) => u.turmaId === t.id);
  const ativos = gente.filter((u) => u.situacao === 'ativo');
  const nomes = (l) => l.map((u) => esc(nomeMilitar(u))).join(', ');
  const comCautela = ativos.filter((u) => u.cautelaAtual);
  const pendentes = gente.filter((u) => u.situacao === 'pendente');
  if (comCautela.length || pendentes.length) {
    abrirModal(`<h2>Ainda não dá para encerrar ${esc(nomeTurma(t))}</h2>
      ${comCautela.length ? `<p><strong>Com cautela aberta:</strong> ${nomes(comCautela)}. Aguarde a devolução ou encerre a cautela.</p>` : ''}
      ${pendentes.length ? `<p><strong>Cadastro pendente:</strong> ${nomes(pendentes)}. Aprove ou recuse antes.</p>` : ''}
      <button type="button" class="btn" data-fechar-modal>Entendi</button>`);
    return;
  }
  // Gestores e administradores ficam de fora do lote: o acesso deles se decide um a um
  const sair = ativos.filter((u) => ['usuario', 'conferente'].includes(u.perfil) && u.uid !== estado.eu.uid);
  const ficam = ativos.filter((u) => !sair.includes(u));
  const m = abrirModal(`<h2>Encerrar ${esc(nomeTurma(t))}</h2>
    <p>${sair.length} acesso${sair.length === 1 ? ' será desativado' : 's serão desativados'}. As cautelas antigas continuam guardadas, e cada acesso pode ser reativado depois.</p>
    ${ficam.length ? `<p><strong>Continuam ativos:</strong> ${nomes(ficam)}, por serem da gestão. Decida cada um na aba Ativos.</p>` : ''}
    <label class="opcao"><input type="checkbox" id="t-conf"> Confirmo o término desta turma</label>
    ${rodape('t-ok', 'Encerrar turma', true)}`);
  m.querySelector('#t-ok').addEventListener('click', (e) => {
    if (!m.querySelector('#t-conf').checked) return falhar(m, 'Marque a confirmação.');
    gravar(m, e.currentTarget, async () => {
      const lote = writeBatch(db);
      sair.forEach((u) => lote.update(doc(db, 'usuarios', u.uid), { situacao: 'desativado', perfil: u.perfil, decididoPor: estado.eu.uid, decididoEm: serverTimestamp() }));
      lote.update(doc(db, 'turmas', t.id), { situacao: 'encerrada', proxima: null, ...marca() });
      await lote.commit();
    }, `${nomeTurma(t)} encerrada.`);
  });
}

/* ---------- meus dados ---------- */
export function abrirMeusDados() {
  const u = estado.eu, oficial = u.curso === 'OFICIAL', semTurma = !oficial && !u.turmaId, semOrgao = oficial && !u.orgao;
  const m = abrirModal(`<h2>Meus dados</h2>
    <dl class="kv"><dt>Nome</dt><dd>${esc(nomeMilitar(u))}</dd><dt>Número</dt><dd>${esc(u.numero)}</dd><dt>E-mail</dt><dd>${esc(u.email)}</dd>
    ${semTurma ? '' : `<dt>${oficial ? 'Função' : 'Turma'}</dt><dd>${esc(oficial ? u.turma : nomeTurma(turmaDe(u)))}</dd>`}</dl>
    ${oficial && !semOrgao ? `<p class="pequeno">Vínculo: ${esc(VINCULOS[u.orgao])}</p>` : ''}
    ${semOrgao ? `<label>Você é do efetivo de onde?<select id="d-orgao">${opcoes(Object.entries(ORGAOS))}</select></label>` : ''}
    ${semTurma ? `<label>Turma<select id="d-turma">${opcoesTurma(u.curso)}</select></label>` : ''}
    ${oficial ? '' : `<label>Pelotão<select id="d-pel">${opcoesPelotao(u.pelotao)}</select></label>`}
    <p class="pequeno">Para corrigir nome, número${semTurma ? '' : oficial ? ', posto, vínculo ou função' : ', curso ou turma'}, procure o gestor da frota.</p>
    ${oficial && !semOrgao ? '<button type="button" class="btn" data-fechar-modal>Fechar</button>' : rodape('d-ok', 'Salvar')}`);
  m.querySelector('#d-ok')?.addEventListener('click', (e) => {
    if (semOrgao) {
      const orgao = m.querySelector('#d-orgao').value;
      if (!orgao) return falhar(m, 'Selecione EsFO ou APMG.');
      return gravar(m, e.currentTarget, () => updateDoc(doc(db, 'usuarios', u.uid), { orgao }), 'Dados atualizados.');
    }
    const pelotao = m.querySelector('#d-pel').value, turmaId = m.querySelector('#d-turma')?.value;
    if (semTurma && !turmaId) return falhar(m, 'Selecione a turma.');
    if (!pelotao) return falhar(m, 'Selecione o pelotão.');
    if (!semTurma && pelotao === u.pelotao) return fecharModal();
    gravar(m, e.currentTarget, () => updateDoc(doc(db, 'usuarios', u.uid), semTurma
      ? { turmaId, pelotao, turma: deleteField(), pelotaoEm: serverTimestamp() }
      : { pelotao, pelotaoAnterior: u.pelotao, pelotaoEm: serverTimestamp() }), 'Dados atualizados.');
  });
}

/* ---------- correção pela gestão ---------- */
export function corrigirDados(u) {
  const m = abrirModal(`<h2>Corrigir dados</h2>
    <label>Número<input id="c-num" inputmode="numeric" maxlength="10" value="${esc(u.numero)}"></label>
    <label>Nome de guerra<input id="c-nome" maxlength="40" value="${esc(u.nomeGuerra)}"></label>
    <label>Vínculo<select id="c-vinculo">${opcoes(Object.entries(VINCULOS), vinculoDe(u))}</select></label>
    <div id="c-resto" class="pilha"></div>${rodape('c-ok', 'Salvar')}`);
  const v = (id) => m.querySelector(id).value.trim().replace(/\s+/g, ' ');
  const resto = () => {
    const c = dadosVinculo(v('#c-vinculo')).curso;
    m.querySelector('#c-resto').innerHTML = !c ? '' : c === 'OFICIAL'
      ? `<label>Posto ou graduação<select id="c-posto">${opcoes(POSTOS.map((p) => [p, p]), u.posto)}</select></label>
         <label>Função ou seção<input id="c-func" maxlength="40" value="${esc(u.curso === 'OFICIAL' ? u.turma : '')}"></label>`
      : `<label>Turma<select id="c-turma">${opcoesTurma(c, u.turmaId)}</select></label>
         <label>Pelotão<select id="c-pel">${opcoesPelotao(u.pelotao)}</select></label>`;
  };
  m.querySelector('#c-vinculo').addEventListener('change', resto); resto();
  m.querySelector('#c-ok').addEventListener('click', (e) => {
    const d = { numero: v('#c-num'), nomeGuerra: v('#c-nome'), ...dadosVinculo(v('#c-vinculo')) };
    if (!/^\d{1,10}$/.test(d.numero)) return falhar(m, 'Informe o número (somente dígitos).');
    if (d.nomeGuerra.length < 2) return falhar(m, 'Informe o nome de guerra.');
    if (!d.curso) return falhar(m, 'Selecione o vínculo.');
    if (d.curso === 'OFICIAL') {
      Object.assign(d, { posto: v('#c-posto'), turma: v('#c-func'), turmaId: deleteField(), pelotao: deleteField() });
      if (!d.posto || !d.turma) return falhar(m, 'Informe o posto ou a graduação e a função.');
    } else {
      Object.assign(d, { turmaId: v('#c-turma'), pelotao: v('#c-pel'), posto: deleteField(), orgao: deleteField(), turma: deleteField() });
      if (!d.turmaId || !d.pelotao) return falhar(m, 'Selecione a turma e o pelotão.');
    }
    gravar(m, e.currentTarget, () => updateDoc(doc(db, 'usuarios', u.uid), { ...d, corrigidoPor: estado.eu.uid, corrigidoEm: serverTimestamp() }), 'Dados corrigidos.');
  });
}

export const trocaPelotao = (u) => (u.pelotaoAnterior && u.pelotaoEm ? `Trocou de pelotão em ${dataCurta(u.pelotaoEm)} (antes: ${u.pelotaoAnterior})` : '');
export { turmaTexto };
